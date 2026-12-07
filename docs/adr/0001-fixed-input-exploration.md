---
status: accepted
---

# Explore fixed data with precomputed coordinates

DuckScatter explores points with precomputed coordinates in the browser. The application computes coordinates and prepares any clusters or labels. After setup, the rows and coordinates are fixed. Drawing and selection can then use the same point IDs throughout the plot's lifetime.

Derive columns or coordinates during setup. Pan, zoom, filter, and change point appearance on the loaded plot. If the rows or coordinates change, create a new plot. Measure performance on the intended workloads, from hundreds of thousands to millions of points.

A point ID identifies a row in one loaded plot. The internal `rowid` stays aligned with the buffer index. Applications manage domain IDs and IDs that persist across reloads.
