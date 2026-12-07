# DuckDB LOD pyramid and viewport culling proposal

> Phase 0 instrumentation is implemented. The pyramid is still a proposal.
>
> Dispatch over visible tiles and level-of-detail samples while keeping whole-dataset queries in DuckDB-WASM. The original application used keyword, engagement, cluster, spatial, and time filters, plus lists, counts, statistics, and time series.

## Differences from the implementation

Commit `6e55edd` (package version `1.22.0`) differs from the proposed design in several places. Resolve these differences before implementing the pyramid. [Architecture](architecture.md)

- The overview currently uses a size cutoff with a PCG hash for ties. Zoomed-in views use PCG sampling. The original PCG-only comparisons and `1.11.0` compatibility assumptions describe an earlier baseline.
- Storage binding `8` for `lodPriority` was removed. Compute uniform slots `17`, `18`, and `19` now hold `useSizeCutoff`, `sizeCutoff`, and `tieHashThreshold`. The original proposal treated these slots as spare.
- The proposed foreground exemption for selections, hover highlights, and filter matches is unimplemented. The review chose to keep selection and hover highlighting in the normal LOD and filter path. Any new foreground proposal must revisit that decision. [ADR 0003](adr/0003-selection-independent-of-drawing.md)
- The current implementation adjusts keep ratio to `gpu.targetRenderTimeMs`, which defaults to `1000 / 60` ms (about 16.67 ms). The original point-budget and density estimates relied on the retired `visiblePointLimit` setting.
- `E:/duckscatter`, `scatterPlotConfig`, `useScatterPlot`, and the post list refer to the application that prompted this proposal.

The design below uses the assumptions and source line numbers from the original review.

---

## 0. Summary

DuckDB materializes matching row IDs, point colors and sizes, lists, and aggregates over the full dataset when conditions change. The proposed renderer uses those results and dispatches over a subset of points.

Keep `allPoints` (16 B per point), `filterColumns` (16 B per point), and the visibility, selection, and hover bitsets in `rowid` order. Add `binSortedIndices`, a list of row IDs ordered by `(level, tile, rowid)`, with compact metadata.

In the overview, dispatch a prefix containing the shallow levels. In a zoomed-in view, dispatch the visible tiles. Both use the same pyramid. The proposed foreground rule uses DuckDB's match information to preserve filter matches when sampling.

## 1. Invariants

1. Keep `rowid`, the GPU buffer index, and the Parquet row order aligned. The baseline query paths in `data-layer.ts` use `ORDER BY rowid` (lines 225, 304, and 378). The same relationship is documented at `gpu-layer.ts:1289`.
2. Require dense `rowid` values from `0` to `N - 1`. The table is created at `repository.ts:75`, and `data-layer.ts:392` uses `rowid` as a bit index.
3. Keep two filter paths. DuckDB evaluates WHERE and makes a `rowid`-indexed visibility bitset (`data-layer.ts:349-408`). The GPU evaluates ranges against `filterColumns` (`data-layer.ts:284-343`). DuckDB also materializes `colorSql` and `sizeSql` in the 16-byte `allPoints[rowid]` record `[x, y, color, size]`.
4. Preserve the compute-to-draw contract. Compute atomically appends `rowid` into `visibleIndices[counter]` (`shaders.ts:128-147`). `updateIndirectShader` sets `instanceCount` to `counter` (lines 165–185) and `drawIndexedIndirect` uses it (`gpu-layer.ts:957`). The vertex stage resolves `visibleIndices[instanceIdx]` to `allPoints[rowid]` (line 306) and reads the selection and hover bits (lines 240–251). `computeFadeAlpha` reads `filterColumns[pointIdx]` for each drawn point (line 273).
5. The baseline uses `filterResultValid` (`gpu-layer.ts:893`) to reuse compute results. A pan, zoom, or filter change invalidates the result through `updateUniforms()` (line 739). The next `render()` dispatches `ceil(totalPointCount / 256)` workgroups (lines 897–904). Measure recomputation during interaction when evaluating the pyramid.

## 2. Architecture

```text
Parquet -- ORDER BY rowid --> DuckDB-WASM materializes all points
   |                              |
   | x, y, color, size             | loadLodMetadata() at load time
   v                              v
allPointsBuffer[rowid]       binSortedIndices[slot] = rowid
filterColumns[rowid]         levelRanges[level] = [start, end)
visibility, selection,       tileRanges[tile] = { start, count, AABB }
and hover bitsets                  |
   |                              v
   |                  CPU computes L(z) and visible slot ranges
   +----------------------------> GPU resolves slot to rowid
                                  GPU tests the original buffers by rowid
                                  GPU appends rowid to visibleIndices
                                  Existing draw pipeline uses visibleIndices
```

On frames that recompute eligibility, the intended work drops from `O(N)` to the cost of scanning points in the visible tiles up to `L(z)`.

## 3. Assign tiles and levels at load time

### 3.1. Choose a tiling scheme

| Scheme | Behavior | Decision |
| --- | --- | --- |
| Quadtree overflow, as in deepscatter or quadfeather | Keep a budget per cell, moving overflow to children. Sampling adapts to density. | Keep for a possible density-adaptive sidecar. A recursive, single-round-trip DuckDB-WASM implementation would be expensive. |
| Fixed multilevel grid with per-cell ranks | Split the world bounds into uniform cells. Give each point the shallowest level where its deterministic priority makes it a representative. | Use this scheme in the proposal. It needs one round trip and no recursion. Each point occupies one slot. Hash priority distributes representatives within each cell. |

### 3.2. Make priority deterministic

Implement the integer bit operations used by `pcgHash` in SQL (`shaders.ts:49-53`), including the `rowid * 747796405 + 2891336453` step. DuckDB's built-in `hash()` can change across versions within the allowed `^1.30` range. Sharing the PCG family gives reproducible representatives across loads and aligns with the fallback path.

### 3.3. Handle zero-width bounds

Use the same normalization as the spatial index (`spatial-index.ts:91-97`).

```text
denomX = CASE WHEN mxx = mnx THEN 1.0 ELSE mxx - mnx END
nx = (x - mnx) / denomX
```

The divisor of 1.0 for zero width matches the CPU path. Where feasible, bind the already computed `worldBounds` to the build query so both paths use the same bounds.

### 3.4. Build metadata with SQL

Add `loadLodMetadata(maxLevel, budget)` after `loadAllPoints` (`data-layer.ts:221`) and call it once during initialization (`scatter-plot.ts:104`). Compute `__lod_level__` and `__lod_tile__` at build time and keep the Parquet order and source columns available for rebuilds.

Use the ordered `rowid` result from this schematic query as the index.

```sql
WITH bounds AS (SELECT MIN(x) mnx, MAX(x) mxx, MIN(y) mny, MAX(y) mxy FROM parquet_data),
norm AS (
  SELECT rowid, x, y,
    (x-mnx)/(CASE WHEN mxx=mnx THEN 1.0 ELSE mxx-mnx END) AS nx,
    (y-mny)/(CASE WHEN mxy=mny THEN 1.0 ELSE mxy-mny END) AS ny,
    -- Deterministic priority derived from the PCG state.
    ((CAST(rowid AS UBIGINT)*747796405 + 2891336453) & 4294967295) AS pri
  FROM parquet_data, bounds),
lvl AS (
  SELECT rowid, k,
    LEAST(CAST(nx*(1<<k) AS INT), (1<<k)-1) AS tx,
    LEAST(CAST(ny*(1<<k) AS INT), (1<<k)-1) AS ty,
    ROW_NUMBER() OVER (PARTITION BY k, tx, ty ORDER BY pri) AS rank_in_cell
  FROM norm CROSS JOIN range(0, $Lmax+1) t(k)),
assigned AS (
  SELECT rowid, MIN(CASE WHEN rank_in_cell=1 THEN k ELSE $Lmax END) AS level
  FROM lvl GROUP BY rowid),
final AS (
  SELECT a.rowid, a.level,
    (l.ty*(1<<a.level) + l.tx) AS tile
  FROM assigned a JOIN lvl l ON l.rowid=a.rowid AND l.k=a.level)
SELECT rowid, level, tile FROM final
ORDER BY level, tile, rowid;
```

For exact tile bounds, aggregate the final assignments with their original `x` and `y` values.

```sql
SELECT level, tile, MIN(x) AS mnx, MIN(y) AS mny, MAX(x) AS mxx, MAX(y) AS mxy, COUNT(*) AS cnt
FROM final GROUP BY level, tile;
```

The proposed maximum level is `clamp(ceil(log2(sqrt(N))) - 2, 4, 12)`. For about 200,000 points, the review estimated levels 6–7 and up to `4^7 = 16,384` tiles at level 7. The budget is the number of representatives per cell.

### 3.5. Handle large builds

The cross join generates `N × (Lmax + 1)` intermediate rows, about `8N` at level 7. At millions of rows, the historical single-threaded configuration and repeated query parsing could exceed the 500 ms build budget. The proposal considers switching by dataset size.

1. Use one `ROW_NUMBER()` window over the deepest cells and map rank to level with a base-4 logarithm. This trades some placement accuracy for faster builds.
2. Precompute assignments in Python or quadfeather and ship them as Parquet columns or a sidecar. This removes runtime assignment SQL and supports density-adaptive layouts. Use the SQL path when a sidecar is unavailable.

### 3.6. Metadata

| Name | Type | Contents |
| --- | --- | --- |
| `binSortedIndices` | `Uint32Array(N)` | Row IDs in `(level, tile, rowid)` order. The GPU uses `allPoints[binSortedIndices[slot]]`. |
| `levelRanges` | `Uint32Array((Lmax + 1) * 2)` | Half-open ranges into the index. Levels are contiguous, so the overview can use `[0, levelRanges[L * 2 + 1])`. |
| `tileRanges` | Array and `Map<tileKey, { start, count }>` | Slot ranges for each visible-tile dispatch. |
| `tileAABB` | `Float32Array(K * 4)` | Bounds `[minX, minY, maxX, maxY]` for the `K` nonempty tiles. |
| `tileLevel` | `Uint32Array(K)` | Level of each tile. |

### 3.7. Rebuild when coordinates change

Rebuild during initialization or when a data replacement changes `x` or `y`. Pan, zoom, WHERE changes, range sliders, selection, hover, and changes to color or size can reuse the level and tile assignments.

The baseline `uploadAllPoints` updates bindings on `countChanged` (`gpu-layer.ts:642`). A same-size replacement can still change coordinates. Give LOD metadata its own identity check, such as data source identity or an `x`/`y` hash, and set `enablePyramid=0` while rebuilding.

## 4. GPU buffers, bindings, and dispatch

### 4.1. Request device limits

The baseline called `adapter.requestDevice()` without `requiredLimits` (`webgpu-context.ts:65`). The review recorded a default limit of eight storage buffers per shader stage, even on an adapter offering ten. A ninth storage binding would exceed the default device limit.

```typescript
adapter.requestDevice({
  requiredLimits: {
    maxStorageBuffersPerShaderStage: Math.min(10, adapter.limits.maxStorageBuffersPerShaderStage),
  },
});
```

This caps the request at the adapter limit.

### 4.2. Fit within the binding limit

The baseline `filterBindGroup` used bindings 0–7 with seven storage buffers and one uniform (`gpu-layer.ts:514-523`). They hold `allPoints`, `visibleIndices`, `counter`, `computeUniform`, `filterColumns`, `visibilityFlags`, `filteredIndices`, and `filteredCounter`.

- Add just `binSortedIndices` to reach eight storage buffers in the minimum Phase 3 path.
- For foreground processing and extensions, use a second compute pipeline with its own bind group. This avoids exceeding the storage limit and lets each automatically inferred layout contain the bindings its shader uses.
- For a one-pipeline design, always reference `binSortedIndices` in WGSL so it is present in the automatic layout. The review proposed checking the layout entry count alongside the package check.

### 4.3. Reuse compute uniform space

The 80-byte uniform writer originally stopped at slot 16 (`gpu-layer.ts:861`). The proposal used slots 17–19 for `enablePyramid`, `lodCutoffLevel`, and either `dispatchBase` or `activeRangeCount`. Each value is a `u32`, so they fit in the original buffer.

### 4.4. Dispatch strategy

Replace the CPU dispatch logic in `render()` (`gpu-layer.ts:897-904`). Both phases keep the decision on the CPU, without GPU readback.

- **Phase 3a.** Dispatch once over the level prefix ending at `levelRanges[L * 2 + 1]`. The work is proportional to the points in those levels. Dispatching over all `N` slots with an in-shader LOD reject would still scan all points.
- **Phase 3b.** For viewport culling, intersect `worldBounds` (`gpu-layer.ts:820-833`) with each `tileAABB`. Collect `{ start, count }` for intersecting tiles at levels up to `L(z)`.
  - Strategy (ii), the preferred path, coalesces active ranges on the CPU, uploads a small directory with `writeBuffer`, and calls `dispatchWorkgroups(ceil(totalActiveSlots / 256))` once. Each thread maps its slot through the range directory and `binSortedIndices` to a row ID. Coalescing reduces partial workgroups and per-tile dispatch overhead.
  - Strategy (i), one dispatch per tile, is useful as a correctness baseline. Consider strategy (iii), a GPU culling pre-pass with `dispatchWorkgroupsIndirect`, only if the CPU tile scan becomes expensive, for example above 1 ms.
  - Prefer Morton tile keys to keep siblings adjacent. Have `collectVisibleSlotRanges` merge adjacent ranges.

### 4.5. Map zoom to a maximum level

The original design reused `visibleAreaFraction = 1 / zoom^2` from `calculateLodThreshold()` (`gpu-layer.ts:689,708`). Choose a level `L` using the estimate and former budget `visiblePointLimit` (line 170). As the viewport shrinks at higher zoom, raise the level to expose more detail. The proposal exposed `getLodLevel(): number` for diagnostics and kept `calculateLodThreshold()` for PCG fallback.

## 5. WGSL changes

- Add `@binding(8) var<storage, read> binSortedIndices: array<u32>;` in the pyramid compute pipeline or within the applicable binding limit.
- Select pyramid LOD through the dispatched slot range. Keep the baseline `pcgHash` and `passesLOD` for the fallback.
- In `main()`, treat `globalId.x` as `slot`. With `enablePyramid == 0`, use `rowid = slot`. With the pyramid enabled, resolve `binSortedIndices[dispatchBase + slot]` in strategy (i), or map the slot through the active range table in strategy (ii).
- Read WHERE flags, point data, and numeric filters by `rowid`. Append the row ID using the existing workgroup-local atomic flush (`shaders.ts:138-158`). The vertex stage consumes the same format.

## 6. Compatibility and proposed foreground handling

### 6.1. Reuse existing selection and hover bits

The proposed foreground path reused filter results and the selection and hover bitmaps. With filters active, the predicate waived the LOD check for matching points inside the bounds. Selection and hover could also admit a point directly. The later review kept selection and hover in the usual LOD path.

```text
accept = (passesWhere && passesGpuFilter && passesBounds)
         && (filterActive ? true : passesLevel)
         || isSelectedOrHovered(rowid)
```

`filterActive = whereFilterEnabled || activeFilterMask != 0`. The rule reuses the row ID and existing data. Selection and hover points in `visibleIndices` then use the existing vertex dimming, color, and size rules (`shaders.ts:240-251`). The vertex path handles the empty selection.

### 6.2. Foreground points outside active tiles

A per-tile dispatch can only examine points inside its active tiles. An extra full scan whenever WHERE is enabled would offset the culling benefit during filtering. The review proposed falling back to one level-prefix dispatch across tiles for frames with active filters, selection, or hover.

The proposed foreground cap was `L(z) + Δ`, with an offset adjustable in the UI. The proposal left the default open between an offset of 2 and an unlimited offset to keep every match.

### 6.3. Preserve fade, color, and size

`computeFadeAlpha` still reads the range column of each drawn point, so accepted foreground points also fade at finite range bounds. The original `allPoints[rowid]` values preserve point colors and sizes. Derive levels and tiles from `x` and `y`. Shallow levels contain a sample of real points with their own attributes.

## 7. Storage budget and fallback

`binSortedIndices` uses four bytes per input row. The draft estimated 0.8 MB for 200,000 points and 40 MB for 10 million. The load materializes all Parquet rows, even when the proposed application uses a draw limit of 200,000. Size the index from the input row count.

1. Give culling a defined upper limit, for example 2.5 million points at 10 MB. Above it, set `enablePyramid=0` and use PCG.
2. Consider a `lodKey`-only intermediate path with four bytes per point and a single dispatch. It still scans all points and can reduce the draw count.
3. Measure the build and choose the fallback using the actual Parquet row count.

## 8. Feature flags

| Level | Proposal |
| --- | --- |
| Public API | `ScatterPlotOptions.lod?: { mode: 'pcg' \| 'pyramid'; budget?: number; foreground?: boolean }`. Default to `pcg` for the historical `1.11.0` behavior. |
| GPU uniform | `enablePyramid: u32` allows per-frame switching for comparisons and fallback. Force it to zero when metadata is absent, the point count exceeds the cap, or a rebuild is in progress. |
| Internal strategy | Compare Phase 3a prefix and Phase 3b tile dispatches, then remove the switch when the strategy is settled. |

Enable the uniform only when the caller opts into the pyramid, metadata is ready, and the dataset fits the cap. Foreground requires both an explicit request and an enabled pyramid.

## 9. Phases and acceptance criteria

Each phase can be reviewed, released, and rolled back separately.

| Phase | Scope | Acceptance criteria |
| --- | --- | --- |
| 0. Instrumentation | Report GPU timestamps or CPU submit intervals, compute execution, evaluated indices, and `instanceCount` in a development overlay. | Capture comparable baseline results for the overview and zoomed-in interactions. |
| 1. Build metadata | Assign levels and tiles at load time and build CPU metadata. | Build in at most 500 ms on the target input. Tile counts sum to `N`, and sorted row IDs cover `0..N-1` exactly once. Empty and very dense cells work. |
| 2. Upload the index | Upload `binSortedIndices` with `enablePyramid=0`. | Pixels and counts for drawing, selection, filtering, and fade match baseline `1.11.0`. Storage stays within the budget. |
| 3. Cull dispatches | Opt in to a narrowed level-prefix dispatch, then tile dispatch using strategy (ii). | The overview evaluates a deterministic set no larger than PCG. A few percent of visible tiles at high zoom yields a similar fraction of evaluated points. Interaction compute improves measurably over Phase 0. Filter, selection, hover, and fade counts match Phase 2. |
| 4. Foreground | Implement the historical foreground rules. | Verify that severe WHERE filtering, selection, and hover retain the intended IDs under sampling and that fade still applies. |
| 5. Optional PCG removal or Z-order | Consider a breaking release. | Proceed only after consumers are running the pyramid stably as the default. |

Measure the Phase 3a reduction in the overview after narrowing the dispatch. Measure tile culling separately in Phase 3b.

## 10. Measurements

- Measure GPU time for filter compute, indirect count update, and render with timestamps, or estimate using `onSubmittedWorkDone`.
- Count actually evaluated indices per frame. For 3a this is the prefix width, and for 3b it is the point count across visible tiles.
- Record drawn `instanceCount` using the existing counter.
- Compare PCG and pyramid using mean and p95 FPS under constant-speed pans and zooms in both the overview and a view covering approximately 2% of the data extent.

## 11. Historical release and application rollout

For the library (`E:/duckscatter` at the time of the proposal), send a pull request to `development` and run CI, including the build, `.github/scripts/check-package-files.mjs`, lint, and test. After merge, dispatch `release.yml` to bump the version and push a `v*` tag. The tag-triggered publish job releases to npm and GitHub Packages. The opt-in phases were planned as minor releases and removing PCG as a major release.

The consuming web UI used `@uoa-css-lab/duckscatter@^1.11.0`. Its rollout plan was to receive the minor update through `npm update` and to turn it on by passing `lod: { mode: 'pyramid', foreground: true }` from `scatterPlotConfig` when creating `ScatterPlot`. The proposed integration kept `useScatterPlot` update, zoom, and selection calls. The package's `files: ["dist"]` field and the package-content check protect delivery of the built files. [Current release workflow](development.md#releases)

## 12. Review checklist

| Priority | Area | Review action |
| --- | --- | --- |
| Blocker | WebGPU limits | Request storage limits within the adapter limit. Keep the minimum path at eight storage buffers and use a separate pipeline for foreground extensions. |
| Major | Phase 3a | Set dispatch width to the level prefix to reduce the number of evaluated slots. |
| Major | Index size | Cap the pyramid by input row count, for example at 2.5 million points. Fall back to PCG or the `lodKey` path for larger inputs. |
| Major | Degenerate bounds | Match the spatial index when a coordinate range is zero and share the build bounds when possible. |
| Minor | Determinism | Use the PCG integer operations for priority across DuckDB versions. |
| Minor | Rebuilds | Rebuild on coordinate changes and use PCG during the rebuild. Color and size changes reuse the assignments. |
| Minor | Cross join | At large sizes use the single window or a precomputed sidecar. Benchmark Phase 1 on target input to select the threshold. |
| Minor | Automatic layout | Prefer a separate pipeline. With one pipeline, keep the index statically referenced and verify its layout. |
| Minor | Foreground sweep | Use the base predicate and switch to a single prefix dispatch when a frame needs foreground coverage across tiles. |

## Appendix. Alternatives for a future design

- Try quadtree overflow for datasets with highly uneven density if the fixed grid produces poor overview samples. A recursive CTE or a Python/quadfeather sidecar could supply the layout.
- Consider physical Z-order sorting if workloads in the tens of millions of points are limited by locality. It would require a row ID mapping or upstream Parquet sorting.
- Consider a GPU indirect culling pre-pass only if the CPU tile scan becomes the bottleneck.
