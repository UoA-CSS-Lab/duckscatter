# DuckScatter API reference

The examples use `plot`, an initialized `ScatterPlot`. [Set up a plot](getting-started.md)

| Goal | API |
| --- | --- |
| Change the view or point appearance | [View and appearance](#view-and-appearance) |
| Search rows or adjust a numeric range | [SQL and GPU filters](#sql-and-gpu-filters) |
| Select points or read the selection count | [Select points](#select-points) |
| Set hover targets or place HTML cards | [Hover, labels, and point cards](#hover-labels-and-point-cards) |
| Inspect drawn point counts, update timing, or errors | [Diagnose rendering and updates](#diagnose-rendering-and-updates) |

## View and appearance

Pass a `canvas`, one Parquet source (`dataUrl` or `dataFile`), and a `data` object to the constructor. Configure drawing, labels, and callbacks with the optional `gpu`, `labels`, and `interaction` objects. [Public options in TypeScript](../src/types.ts)

| Operation | Methods |
| --- | --- |
| Draw and resize | `render()`, `resize(width, height)` |
| Zoom | `setZoom(zoom)`, `getZoom()`, `zoomIn()`, `zoomOut()`, `zoomToPoint(zoom, screenX, screenY)` |
| Move or reset the view | `setPan(x, y)`, `getPan()`, `pan(dx, dy)`, `resetView()` |
| [Animate the view](#animate-the-view) | `flyTo(options)`, `cancelFlyTo()` |
| [Convert coordinates](#convert-coordinates) | `project(x, y)`, `unproject(screenX, screenY)` |
| Horizontal scale | `plot.getScale(maxLength?)` returns `pixelsPerUnit`, a suggested `distance` in data units, and its `length` in CSS pixels. `maxLength` caps the bar in CSS pixels. Returns `null` for invalid dimensions. |
| Change point opacity or scale | `setPointAlpha(alpha)`, `getPointAlpha()`, `setPointSizeScale(scale)`, `getPointSizeScale()` |
| Change options or release resources | `await plot.update(options)`, `await plot.destroy()` |

| Option | Meaning and default |
| --- | --- |
| `data.sizeSql` | SQL expression for each point's size. Defaults to `3`. |
| `data.colorSql` | SQL expression returning a 32-bit ARGB integer. Defaults to `1296911820::INTEGER`. |
| `gpu.backgroundColor` | RGBA components from 0 to 1. Defaults to transparent black. |
| `gpu.pointAlpha`, `gpu.pointSizeScale` | Global opacity from 0 to 1 and global size multiplier. Both default to 1. |
| `gpu.targetRenderTimeMs` | Target GPU processing time for filtering and drawing points. Defaults to `1000 / 60` ms. |
| `gpu.selection` | Selection fill, size, outline, and dimming. See [Select points](#select-points). |
| `interaction.wheelZoom` | Zoom around the pointer with a mouse wheel or trackpad. Defaults to `false`. |
| `interaction.dragPan` | Pan by dragging with the primary mouse button. Defaults to `false`. |

Enable either control in the constructor or change it later. Remove any custom handler for the same gesture first.

```typescript
await plot.update({ interaction: { wheelZoom: true, dragPan: true } });
```

Small vertical wheel movements produce small changes in zoom, including over labels. Horizontal scrolling alone does not zoom. Set `wheelZoom` to `false` to restore normal scrolling. A drag starts at 4 CSS pixels and ends when the button is released, even outside the canvas. Call `setBrushActive(true)` before brushing and `setBrushActive(false)` when done to keep the gesture from panning or clicking a point.

`plot.on('interactionstart', ({ type, event }) => { ... })` receives one notification per vertical wheel input (`wheelZoom`) or at the start of a drag (`dragPan`). Both interrupt `flyTo()` before changing the view.

### Animate the view

```typescript
const arrived = await plot.flyTo({ x: 1.2, y: -0.4, zoom: 4, duration: 800, offset: { x: 80, y: 0 } });
```

This places the data point 80 drawing-buffer pixels to the right of center. Offsets use the same axes as `project()`: right and down are positive. Omit `offset` to center the point or `zoom` to pan at the current scale. Zoom stays between 0.01 and 100. The default duration is 800 ms. Use `duration: 0` for an immediate move.

`viewchange` fires as the view changes. The promise resolves to `true` on arrival or `false` if interrupted. A new flight, an immediate pan or zoom, `resetView()`, `cancelFlyTo()`, or `destroy()` stops the previous flight. Starting a brush with `setBrushActive(true)`, `brushSelect()`, or `brushSelectScreenRect()` also stops the flight at the current view.

### Convert coordinates

`plot.project(x, y)` maps data coordinates to drawing-buffer pixels. `plot.unproject(screenX, screenY)` reverses the mapping. In data space, +x points right and +y points up. With no pan, the data origin is at the canvas center. The buffer runs from `(0, 0)` at the top left to `(canvas.width, canvas.height)` at the bottom right, with +y pointing down.

Both methods return `{ x, y }` without rounding or clipping, even outside the canvas. They return `null` for a zero-sized buffer, an invalid view, or nonfinite coordinates. Neither method redraws the plot or queries DuckDB.

For a canvas without borders or padding, use its displayed size to convert between buffer pixels and CSS pixels. Recalculate after a resize or `viewchange`.

```typescript
function annotationPosition(x: number, y: number) {
  const point = plot.project(x, y);
  const rect = canvas.getBoundingClientRect();
  if (!point || !rect.width || !rect.height) return null;
  return {
    left: `${(point.x * rect.width) / canvas.width}px`,
    top: `${(point.y * rect.height) / canvas.height}px`,
  };
}

function dataAtPointer(event: PointerEvent) {
  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  return plot.unproject(
    ((event.clientX - bounds.left) * canvas.width) / bounds.width,
    ((event.clientY - bounds.top) * canvas.height) / bounds.height
  );
}
```

## SQL and GPU filters

DuckDB combines the predicates in `data.whereConditions` with `AND`. Use a `numeric` condition with `>=`, `>`, `<=`, or `<`, or a `string` condition with `contains`, `equals`, `startsWith`, or `endsWith`. A `raw` condition takes a SQL predicate in `sql`.

For a slider, register its numeric column in `data.gpuFilterColumns` once. As the slider moves, update `data.gpuWhereConditions`. The column values stay on the GPU. DuckScatter uses the first four columns and emits `CONFIG_WARNING` for extras. Register an `error` listener before initialization to catch warnings about constructor options.

For a date slider, store offsets from a fixed date, such as days since January 1, 2000. Express `min` and `max` in the same unit and relative to the same date. [Timestamp precision](data-contract.md#sql-and-gpu-responsibilities)

Search the bundled headlines for `gold`, then filter the matching points by `x`.

```typescript
await plot.update({
  data: {
    whereConditions: [
      { type: 'string', column: 'headline_text', operator: 'contains', value: 'gold' },
    ],
    gpuFilterColumns: ['x'],
  },
});

await plot.update({
  data: {
    gpuWhereConditions: [
      { column: 'x', min: -1, max: 1, fade: { width: 0.15, edges: 'both' } },
    ],
  },
});
```

Omit `min` or `max` to leave that side open. `fade.width` sets how far the fade extends from a finite bound into the matching range, in the column's units. Choose `edges: 'min'`, `'max'`, or `'both'` (the default). A width of zero or less disables fading.

Pass an empty array to clear `whereConditions` or `gpuWhereConditions`. Use SQL for comparisons that need more precision than float32. [Data contract and numeric precision](data-contract.md)

DuckScatter hides nonmatching points by default. Call `setFilteredPointDisplayMode('grayed')` to draw them behind matches when they pass the viewport and level-of-detail (LOD) checks. Read the mode with `getFilteredPointDisplayMode()`.

Set `gpu.grayedPointColor` at construction or with `update()` to replace the default gray (`{ r: 0.6, g: 0.6, b: 0.6, a: 0.35 }`). Each component ranges from 0 to 1. The alpha replaces the point's original opacity and is multiplied by `gpu.pointAlpha`. Changing only this color reuses the current filter results.

`fade` を指定すると、範囲の内側から境界に向かって、`hidden` では点が透明になり、`grayed` では塗りの色と不透明度が `gpu.grayedPointColor` に近づきます。選択点の塗りも同様に変化し、輪郭はどちらのモードでも境界で透明になります。

```typescript
await plot.update({
  data: { filteredPointDisplayMode: 'grayed' },
  gpu: { grayedPointColor: { r: 0.3, g: 0.5, b: 0.8, a: 0.15 } },
});
```

`runQuery(sql)` evaluates the predicates you supply. Include the plot's filter conditions to get matching lists or counts. After updating a table used by `sizeSql` or `colorSql`, refresh the plot's attributes with `await plot.update({ data: { reloadPoints: true } })`.

### WebGPU なしで DuckDB クエリを検証する

利用側のテストでは、構築時に `enableWebGPU: false` を指定すると、WebGPU が使えないブラウザでも Parquet の読み込みや SQL を検証できます。`onDatabaseReady`、`runQuery()`、`update()` が発行する DuckDB のクエリは通常と同じです。

```typescript
const plot = new ScatterPlot({ canvas, dataUrl: '/points.parquet', data: {}, enableWebGPU: false });
let initializationError: string | undefined;
plot.on('error', (error) => {
  if (error.severity !== 'warning') initializationError ??= error.message;
});

try {
  await plot.initialize();
  if (initializationError) throw new Error(initializationError);
  await plot.runQuery('SELECT COUNT(*) FROM parquet_data');
} finally {
  await plot.destroy();
}
```

ブラウザと `canvas` は引き続き必要です。WebGPU による点群描画、選択、計測は行われません。Canvas 2D のラベルや、ラベル層が描くホバー表示は残ります。この設定は DuckDB のメモリ使用量を制限しません。省略時は従来どおり WebGPU が必要です。

## Select points

Brush a rectangle or select point IDs directly. DuckScatter draws selected points on Canvas 2D above the WebGPU point cloud, even when LOD would skip them. This works with labels hidden or unloaded. The count includes every selected ID, including points outside the viewport or excluded by filters.

```typescript
plot.brushSelect({ minX: -1, maxX: 1, minY: -1, maxY: 1 });
const selectedCount = await plot.getSelectionCount();
```

| Operation | API |
| --- | --- |
| Brush in data coordinates | `brushSelect({ minX, maxX, minY, maxY }, options?)` |
| Brush in canvas pixels | `brushSelectScreenRect({ x0, y0, x1, y1 }, options?)`. Use physical canvas pixels. |
| Replace the selection with known points | `setSelectedPointIds(ids)`. Use the internal point IDs, which correspond to `rowid`. |
| Clear or count the selection | `clearSelection()`, `getSelectionCount()`. The count is asynchronous. |
| Dim during an active brush gesture | Call `setBrushActive(true)` at the start and `setBrushActive(false)` at the end. |

`BrushOptions.mode` can be `replace` (default), `add`, `subtract`, or `toggle`. `target: 'filtered-data'` (default) considers points matching both SQL and GPU conditions before LOD. Set `target: 'all-data'` to consider every input point.

Set the style in `gpu.selection` or call `setSelectionStyle(style)`. By default, selected points keep their original RGB colors at full opacity, gain 3 drawing-buffer pixels in radius (`selectedSizeAddition`), and have no outline. This fill ignores both the point's alpha and `gpu.pointAlpha`, even if either is zero. Filter fades still apply. Other points dim to `0.25` of their normal opacity (`unselectedAlpha`).

Set `selectedColor` to give all selected points the same RGBA color. `gpu.pointAlpha` still scales the opacity of an explicit color and of the outline. For example, to restore the yellow used in 3.0.0:

```typescript
plot.setSelectionStyle({ selectedColor: { r: 1, g: 0.85, b: 0.2, a: 1 } });
```

Partial updates preserve the override. Call `plot.setSelectionStyle({ selectedColor: null })` to return to each point's own RGB.

`selectedSizeAddition` replaces `selectedSizeScale`. Choose a pixel count, not a multiplier. DuckScatter adds it after applying `gpu.pointSizeScale` and zoom, so a 1 px radius becomes 4 px and a 10 px radius becomes 13 px by default. Use `selectedSizeAddition: 0` to change only the fill. With `highlightSelected: false`, the point keeps its original color, opacity, and radius.

To outline selected points without changing any fills, sizes, or brightness:

```typescript
plot.setSelectionStyle({
  highlightSelected: false,
  unselectedAlpha: 1,
  selectedOutlineColor: { r: 1, g: 1, b: 1, a: 1 },
  selectedOutlineWidth: 2,
});
plot.setSelectedPointIds([3, 7, 11]);
```

`selectedOutlineWidth` extends outward from the point in drawing-buffer pixels and stays constant as you zoom. Set it to `0` to hide outlines without clearing the selection. `selectedOutlineColor` defaults to white. Both colors use RGBA components from 0 to 1.

Brushing uses the same style. Clearing hover leaves the selection intact. Points that fail a filter have no selection highlight, even in gray mode.

## Hover, labels, and point cards

Register `interaction.onPointHover` or `interaction.onLabelHover` to update a tooltip or list when hover changes. To control hover from that list or another view, use the methods below.

The single-point hover marker uses the point's original RGB color at full opacity, regardless of the point's alpha or `gpu.pointAlpha`. Set the outline color and width separately in `labels.hoverOutlineOptions`.

Pointer hover and clicks use the same hit test. Labels take precedence. The nearest selected point under the pointer wins, even if LOD would skip it or an unselected point is closer. Otherwise, the nearest matching point drawn by WebGPU wins. Both searches exclude filter failures, fully transparent points, and zero-size points.

The hit radius includes `selectedSizeAddition` and the outline, with a minimum of 10 drawing-buffer pixels. At the canvas edge, the point or its outline must overlap the canvas. The extra hit area alone does not count.

```typescript
plot.on('pointclick', ({ pointId, event }) => {
  console.log(pointId, event.clientX, event.clientY);
});
```

`pointclick` uses the primary button's click position, not the last hover. It does not change the selection. Brushing and drags of 4 CSS pixels or more do not trigger it.

| Target | Set, read, or clear it |
| --- | --- |
| A point | `await plot.setPointHover(id)`, `getHoveredPoint()`, `clearPointHover()`. |
| A GeoJSON label | `setLabelHover({ text: 'Cluster A' })` or `setLabelHover({ cluster: 5 })`, `getHoveredLabel()`, `clearLabelHover()`. `getLabels()` returns all loaded labels. |
| A group of points | `setHoveredPointIds(ids)`, `clearHover()`. This mask restores those points' brightness during selection dimming. The selection and its count are independent. |
| All hover state | `clearAllHover()` clears the point, label, and group hover states. |

Use `labels.url` or `labels.file` for GeoJSON, or pass the GeoJSON object to `loadLabels()`. The `labels` options also include `fontSize` (default 12), `onClick(label, event)`, and `hoverOutlineOptions`.

Return `false` from `filterLambda` for a nonmatching label. Set `unmatchedLabelOpacity` to dim it using its original color. Pass `filterLambda: null` in an update to clear the filter. [Label and hover outline options](../src/types.ts)

Call `getPointsInViewport(limit = 10)` to find filter matches whose centers are inside the canvas. It checks points before LOD and returns `{ points, limitExceeded, ready }`. Each point has `{ id, x, y }` in data coordinates. The search stops at `limit + 1` matches and returns an empty `points` array if it exceeds the limit. Use the result when `ready` is true and `limitExceeded` is false.

Fetch the candidates' source attributes, current `__size__`, and current `__color__` with `getPointsByIds(ids)`. Use `__point_id__` to match results to point hover events. The method skips missing IDs and skips the query if the list is empty.

To place a card, [project its coordinates](#convert-coordinates). `getViewState()` returns the buffer dimensions, zoom, and pan.

| Event | What to do |
| --- | --- |
| `viewchange` | Reproject cards after a pan, zoom, or resize. |
| `pointdatachange` | Refresh candidates when `pending` becomes false. Refresh cached attributes when `attributesChanged` is true. |
| `destroy` | Clear the stored view state and point attributes when destruction begins. |

## Diagnose rendering and updates

Enable instrumentation with `setInstrumentation(true)`. Read `getFrameStats().drawnCount` for drawn filter matches once `drawnCountStatus` is `ready`. The other statuses are `pending` and `error`. Use `getSelectionCount()` to count selected points. [How to read frame stats](development.md#manual-checks-and-performance-measurements)

`getLastUpdatePlan()?.paths` で直近の `update()` が実行した処理を確認できます。登録済みの列の範囲を変更すると、WebGPU が有効な場合に `gpu-filter-uniforms` が記録されます。SQL フィルターの変更は、WebGPU の有無にかかわらず `duckdb-visibility-flags` に記録されます。

| Path | What changed |
| --- | --- |
| `duckdb-all-points` | DuckDB rebuilt point attributes after a `sizeSql` or `colorSql` change, or a `reloadPoints: true` request. |
| `duckdb-visibility-flags` | DuckDB rebuilt the SQL match flags. |
| `duckdb-filter-columns` | DuckDB に新しい数値フィルター列を問い合わせた。設定した列をすべて解除するときは問い合わせない。 |
| `gpu-filter-columns-buffer` | The library uploaded a new set of numeric filter columns. |
| `gpu-filter-uniforms` | The library updated range conditions or the display mode for nonmatching points. |
| `gpu-render-uniforms` | The library updated rendering settings such as opacity, point scale, or the time target. |
| `label-layer` | The library updated label data or settings, or synchronized the hover size scale. |
| `interaction-callbacks` | The library updated interaction callbacks or mouse controls. |

自動 LOD は既定で有効です。間引かずに描画するには、初期化時または `update()` で `gpu.lodEnabled` を `false` にします。表示範囲とフィルターは引き続き適用されます。点が多いと描画に時間がかかることがあります。

```typescript
await plot.update({ gpu: { lodEnabled: false } });
await plot.update({ gpu: { lodEnabled: true } }); // 自動調整を再開する
```

`gpu.targetRenderTimeMs` は絞り込みと点描画にかける GPU 時間の目標値です。LOD がオフの間も計測は続きますが、保持率は `1` に固定されます。再び有効にすると、設定済みの目標値を使って全点から調整を始めます。データの読み込みや CPU でのラベル描画は計測に含まれません。

If you used `data.visiblePointLimit`, `DEFAULT_VISIBLE_POINT_LIMIT`, or `pointBudget`, use the time target and read the resulting `lodKeepRatio`. Import `DEFAULT_TARGET_RENDER_TIME_MS` for the default value.

Subscribe to `error` for initialization failures and errors during rendering. Error codes distinguish shader compilation, pipeline creation, device loss, and readback failures. Shader errors can include the shader name, line number, and source. [Error codes and event types](../src/types.ts)

<details>
<summary>Check your API choice</summary>

1. Which option changes a range slider's bounds after its column has been registered?
2. Which method counts every selected ID, including points outside the view or filtered out?
3. Which result tells a point-card component that it has too many matching points to render cards?

Update `gpuWhereConditions` for the slider. Use `getSelectionCount()` for the selection, and check `limitExceeded` from `getPointsInViewport(limit)` before fetching card attributes.

</details>
