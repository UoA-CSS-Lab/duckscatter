---
status: accepted
---

# Keep selection independent of filtering and drawing

Selection covers all loaded points and persists through changes to filters, the viewport, and LOD.

The GPU stores one selection bit per point and reads the mask when drawing. `getSelectionCount()` reads back the count asynchronously (`8b6daa0`). It counts every selected point. Derive matching or drawn subsets in the application.

Selection and hover highlights use the normal LOD, filter, and viewport rules. This preserves the point density chosen by LOD. Use a count or list in the app to show the selection, including points outside the current view. DuckScatter draws the single-point hover outline in a separate layer.
