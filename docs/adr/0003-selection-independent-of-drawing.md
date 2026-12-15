---
status: accepted
---

# Keep selection independent of filtering and drawing

Selection covers all loaded points and persists through changes to filters, the viewport, and LOD.

The GPU stores one selection bit per point. `getSelectionCount()` reads back the count asynchronously (`8b6daa0`). It counts every selected point. Derive matching or drawn subsets in the application.

Drawing selection highlights in the normal point pass made chosen points disappear when sampling changed. Draw selected points and their outlines on Canvas 2D instead. Apply filters and viewport clipping, but never sample this layer. The GPU skips those points to avoid blending them twice. This trades a mask readback after brushing and extra CPU drawing work for stable selection visibility.

The hover highlight set still uses normal LOD. The single-point hover outline is independent of selection.
