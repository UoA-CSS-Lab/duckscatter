# Architecture

The implementation notes were originally checked against package version `1.22.0`. [PlantUML diagram source](architecture.puml) · [Historical LOD pyramid proposal](lod-pyramid-design.md)

## Responsibilities

The public `ScatterPlot` class coordinates three layers. The calling application prepares coordinates and clusters. [ADR 0001](adr/0001-fixed-input-exploration.md)

| Layer | Responsibility | Main implementation |
| --- | --- | --- |
| Data | Load Parquet, evaluate SQL, compute drawing attributes, and query points for hover and viewport cards. | [DataLayer](../src/data/data-layer.ts), [ParquetReader](../src/data/repository.ts), [SpatialPointIndex](../src/data/spatial-index.ts) |
| Point rendering | Manage GPU buffers, apply LOD and filters, and draw selection and hover highlights. | [GpuLayer](../src/renderer/gpu-layer.ts), [WGSL](../src/renderer/shaders.ts) |
| Annotations and input | Draw Canvas 2D labels and hover outlines and handle pointer input. | [LabelLayer](../src/ui/label-layer.ts) |

```mermaid
flowchart TD
    P[Full Parquet file] --> D[DuckDB-WASM]
    D --> A[All point coordinates, colors, and sizes]
    D --> C[Cumulative counts by size on the CPU]
    D --> W[SQL match bitmap]
    D --> N[Numeric GPU filter columns]
    A --> G[GPU evaluates LOD, viewport, and filters]
    C --> B[Size cutoff and hash threshold for ties]
    B --> G
    W --> G
    N --> G
    G --> R[Draw points indirectly]
    S[Selection and hover highlight sets] --> R
    J[GeoJSON labels] --> L[Canvas 2D annotations]
```

## Loading and point IDs

DuckScatter loads the whole Parquet file into DuckDB's `parquet_data` table, even when you pass a URL. The draw buffer uses 16 bytes per point for coordinates, color, and size. Numeric filter columns, masks, draw indices, the CPU coordinate cache and quadtree, and cumulative counts by size take additional space. [ADR 0002](adr/0002-resident-data-and-filter-paths.md)

DuckDB returns point attributes and GPU filter columns in `rowid` order. The buffers and masks use those IDs as indices. Keep the IDs contiguous from `0` to `N - 1` during setup, and store application IDs in separate columns.

If both sources are provided, `dataFile` takes precedence over `dataUrl`. The library calls `onDatabaseReady` after loading the table and before preparing the draw buffer. Use it to add derived columns.

Keep the rows and coordinates fixed when issuing `runQuery()` calls. To replace them, create a new plot so DuckScatter builds fresh GPU buffers and a spatial index. [Data contract](data-contract.md)

## Update paths

| Change | Update |
| --- | --- |
| `sizeSql` or `colorSql` | Rebuild point drawing attributes and the GPU point buffer. Size changes also refresh cumulative counts. The coordinates and quadtree are reused. |
| `whereConditions` | Rebuild the SQL match bitmap indexed by `rowid`. The point buffer is reused. |
| `gpuFilterColumns` | Fetch and upload up to four numeric columns for all points. |
| `gpuWhereConditions` | Update the bounds and fade settings, reusing the resident columns. |
| Pan, zoom, or target time | Update uniforms and reevaluate draw eligibility. |
| Label settings | Update annotation drawing and interaction, and load a new GeoJSON source when supplied. |

Use `getLastUpdatePlan()` to see which update paths ran. DuckScatter warns and skips excess GPU columns and conditions on unregistered columns. Subscribe to `error` before initialization to receive constructor warnings. [API reference](api.md#diagnose-rendering-and-updates)

## LOD and filtering

When the draw lists need recalculating, the compute pass scans every point. It checks LOD, the viewport, the SQL match bitmap, and GPU range conditions. Frames reuse valid lists. [LOD pyramid proposal](lod-pyramid-design.md)

For `zoom <= 1`, the CPU uses cumulative counts by size to choose a cutoff for the keep ratio. The GPU keeps points above the cutoff and uses a PCG hash threshold to sample ties. DuckScatter uses PCG sampling over point IDs when all points share a size, the view is zoomed in, or the size distribution is unavailable.

Size changes, explicit reloads, and new datasets rebuild the distribution. Color changes, pans, and zooms reuse it.

The CPU stores descending float32 sizes and cumulative counts at four bytes per value. When nearly every point has a distinct size, this table grows with the point count. The GPU uses cutoff parameters without per-point ranks. Zooming in switches sampling policy because a global size cutoff can erase regions with small points (`787ff37`). [ADR 0004](adr/0004-overview-size-priority.md)

`gpu.targetRenderTimeMs` sets the target GPU time for filtering and drawing. The React example uses the default, `1000 / 60` ms (about 16.67 ms).

The keep ratio starts at 100%. The controller uses fixed steps between 0.01% and 100%. It smooths the median of the latest three measurements at the same ratio and tries a lower ratio when the measured time exceeds the target by 20%. Scanning the whole dataset and waiting for the queue can take similar time at different ratios, so the controller measures again after each change.

If drawing fewer points still misses the target and saves less than 5%, restore the previous ratio. Then try increasing the ratio one step at a time, using the faster of the two measured times plus 5% as a tolerance. The controller also tests higher ratios when operating within the target.

If a higher ratio exceeds the applicable time limit, revert it and skip that ratio for the same view. Changing the data, viewport, resolution, time target, filters, or rendering options resets the tested bounds.

Wait at least 500 ms between ratio changes and use measurements from frames that ran filtering. DuckScatter allows up to 96 automatic redraws after interaction. The first frame and trials at higher ratios can take longer.

Hold the ratio during pans and zooms. Start a new measurement 200 ms after movement stops. Discard measurements started during movement and cancel pending redraw timers on new movement or disposal. Clear CPU point hover while a mouse button is held and resume searching after release.

Where supported, `timestamp-query` measures from the start of the first filtering pass to the end of the last draw pass. DuckScatter uses two measurement slots, each with a 16-byte resolve buffer and a 16-byte readback buffer. It skips busy slots so the frame can continue.

If timestamps are unavailable or readback fails, DuckScatter estimates the elapsed time until the queue completes. That estimate includes JavaScript notification delay. Loading and CPU label rendering fall outside the measured interval. [ADR 0007](adr/0007-render-time-target.md)

SQL and GPU bounds use separate update paths. GPU bounds leave database tables intact. A `runQuery()` call uses its own predicates, so include corresponding conditions when an application needs an aggregate over matching points.

With `filteredPointDisplayMode: 'grayed'`, DuckScatter also draws nonmatching points in gray if they pass the LOD and viewport checks.

## Selection and hover

The GPU holds one selection bit per point. The default brush target is points that meet both SQL and GPU conditions, considered before LOD. The draw path reads the mask directly on the GPU. Call `getSelectionCount()` for an asynchronous count across the full selection. [ADR 0003](adr/0003-selection-independent-of-drawing.md)

A separate hover highlight mask can brighten a group of points under selection dimming. Single-point hover has its own state and outline layer. Selection and hover appearance use the normal LOD and filter conditions for point drawing. The outline currently requires visible labels and can also be disabled explicitly.

Replacing the point buffer with a different row count clears the selection and hover highlight masks. For a rebuild with the same row count, DuckScatter keeps the masks, so the caller must preserve the row ID mapping.

The CPU spatial index finds the point nearest to the pointer among filter matches, regardless of LOD. `setPointHover(id)` can address any point in the loaded dataset. The proposed policy of targeting drawn points, including gray nonmatches, is recorded separately. [ADR 0005](adr/0005-hover-targets.md)

## Annotations and visual presentation

`getPointsInViewport(limit)` searches the quadtree for matching points whose centers are inside the canvas. It uses SQL match bits, float32 GPU thresholds, and the last range for each column. The search stops at `limit + 1` matches, but may still scan many nonmatching points. The search uses the canvas bounds and runs independently of LOD, alpha, and GPU culling margins. [CPU and GPU range comparison follow-up](follow-ups.md#cpu-and-gpu-range-comparisons)

The React example places the HTML cards, starting with the largest points and breaking ties by lower `rowid`. Cards follow their points while the view moves. After 150 ms of inactivity, the app checks candidates and overlaps again, including the cards' tails.

DuckScatter provides candidate and attribute queries and emits view and point-data events. `getPointsByIds()` fetches source attributes and current `sizeSql` and `colorSql` values in one query. The app runs one request at a time, queues the latest state, and discards results if the view, attributes, filters, or plot have changed. [ADR 0008](adr/0008-point-cards-independent-of-lod.md)

Labels are positional annotations. To highlight a cluster's points when its label is hovered, supply the corresponding point IDs from the application.

`gpu.recededClamp` renders dimmed points offscreen and caps their combined opacity. Dense areas can stay translucent, at the cost of an extra render pass and storage sized to the drawing area. Disabling the option switches to the standard draw path.

## Constraints and checks

- Point drawing requires WebGPU. Canvas 2D handles annotations.
- The target workloads are hundreds of thousands to millions of points. Use measured device and workload results when reporting draw time or frame rates.
- `npm test` runs `true`. Use build, lint, and package checks for static verification. Check rendering and interaction separately.
- `initialize()` converts fatal failures into events and usually resolves. Subscribe before calling it to distinguish the outcome. [ADR 0006](adr/0006-initialization-failures.md)
- GPU range filters use float32. The calling application supplies valid numeric input, and CPU hover can currently differ at rounding boundaries. [Data contract](data-contract.md) · [Open issues](follow-ups.md)
