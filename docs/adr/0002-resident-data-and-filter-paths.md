---
status: accepted
---

# Keep all points resident and split filtering between SQL and the GPU

Keep the full dataset in DuckDB-WASM and every point's drawing attributes on the GPU. SQL handles complex conditions and color and size expressions. The GPU applies numeric range conditions and draws points. SQL produces a match bitmap indexed by point ID for rendering.

With the data resident, an app can query the full dataset and change filters without fetching it again. Load time and CPU and GPU resource costs depend on the full dataset, even at a low draw budget. Tiling could limit GPU scans while keeping the input resident.

`runQuery()` executes the supplied SQL. Add conditions to obtain lists or counts that match the plot. To change the row set, create a new plot so the draw buffers reflect the new data.

GPU range filtering uses float32. Use SQL for precision-sensitive comparisons and express large numbers, such as timestamps, as offsets from a reference point when filtering them on the GPU. SQL and the GPU can have different precision. Align CPU and GPU rounding for the shared range conditions. [Data contract](../data-contract.md)
