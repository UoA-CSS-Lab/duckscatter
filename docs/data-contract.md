# Data contract and numeric precision

## Input and point identity

Pass Parquet with `x` and `y` coordinates as a URL, `File`, or `ArrayBuffer`. Use the other columns in color and size expressions, filters, and application queries.

Use `onDatabaseReady` to prepare derived columns or coordinates before DuckScatter builds the first point buffer. From then on, keep the rows, point ID mapping, and coordinates fixed. Create a new plot to replace the rows or coordinates. [ADR 0001](adr/0001-fixed-input-exploration.md)

DuckScatter builds the CPU coordinate cache and quadtree on the first load. Changing color or size, or requesting `reloadPoints`, reuses the coordinates and IDs.

The internal `rowid` maps each point to a GPU buffer index and must remain contiguous from `0` to `N - 1`. Keep domain identifiers, such as a word or post ID, in their own columns. Reloads and changes in input order can change point IDs, so retain domain IDs when persisting a selection across loads.

Remove unwanted rows before producing the input Parquet. A `DELETE` in `onDatabaseReady` can leave gaps in `rowid` even before the plot is initialized. Preserve the row set and its contiguous index mapping while preparing the dataset.

Provide labels as positioned annotations in a separate GeoJSON file. A label can refer to any location in data space, regardless of point count or cluster membership.

## Numeric requirements

Supply numeric, non-NULL coordinates and GPU filter values that remain finite after conversion to float32. Use the column's units and origin for range thresholds. Handle missing values before creating the Parquet file or fill them before DuckScatter builds the first draw buffer.

Validate the data in your app before passing it to DuckScatter. Currently, NULL, NaN, and Infinity in coordinates can reach the renderer, and NULL values in GPU filter columns become zero. Planned validation will reject invalid input while preserving row identity. [Input validation follow-up](follow-ups.md#input-validation)

## SQL and GPU responsibilities

DuckDB evaluates `whereConditions` with the precision of the SQL column types and expressions. GPU range filtering converts both values and thresholds to float32. Use SQL when the comparison depends on finer precision.

Each point's GPU draw record stores `x`, `y`, `color`, and `size` in 16 bytes. If the query returns float32 `x`, `y`, and `size` with a 32-bit integer `color`, and those four columns are contiguous in each chunk, the library can reuse the Arrow buffer. It permutes the values into point order and compacts gaps between chunks. Other types or layouts use a separate packed buffer.

DuckScatter saves the CPU hover coordinates before packing overwrites the Arrow buffer. It reuses the cache when attributes change. GPU transfers use the view's `byteOffset` and `byteLength`, so a view can start partway through its buffer.

For overview LOD, the CPU holds counts by size from a separate query. Groups that become equal after rounding to float32 are merged. A size change or `reloadPoints` refreshes the distribution. Color changes, filters, pans, and zooms reuse it. The GPU receives a cutoff size and a hash threshold for ties, and falls back to hash sampling if the distribution has NULL or nonfinite float32 sizes.

Two Unix timestamps a second apart can round to the same float32 number. For example, `1_700_000_000_000` and `1_700_000_001_000` epoch milliseconds do. For a GPU date filter, express stored values and thresholds as offsets from the same reference time. Choose a unit that gives you the range and resolution you need.

CPU hover currently compares float32 column values with unrounded JavaScript bounds. A value of `16_777_216` with lower bound `16_777_217` passes on the GPU after rounding and fails in CPU hover. [Range comparison follow-up](follow-ups.md#cpu-and-gpu-range-comparisons)

## Queries and counts

After modifying a table used by `sizeSql` or `colorSql`, call `plot.update({ data: { reloadPoints: true } })` to reload point attributes and SQL match flags. Keep the row set, ID mapping, and coordinates fixed. Calling `runQuery()` alone leaves the draw buffers as they were.

`SELECT COUNT(*) FROM parquet_data` counts all rows. Add predicates to your `runQuery()` call to count rows that match the plot's filters, selection, or viewport.

`getSelectionCount()` counts all selected points. `getFrameStats().drawnCount` measures drawn filter-matching points. [Glossary](../CONTEXT.md) · [Frame stats](development.md#manual-checks-and-performance-measurements)
