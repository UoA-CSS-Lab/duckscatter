---
status: proposed
---

# Use drawn points for pointer hover and all points for hover by ID

Search for pointer hover among points drawn after LOD and viewport culling. Include nonmatching points drawn in `grayed` mode so users can inspect those points, too.

Keep `setPointHover(id)` available for every loaded point. A separate outline can mark a point excluded by LOD or filters without adding it to the point draw list.

## Difference from the implementation

Pointer hover and clicks already exclude points omitted by LOD and viewport culling. They still require a filter match, so a gray nonmatching point is not a pointer target. Hover by ID already covers all points.

The current outline path also requires visible labels. Consider removing that dependency so an outline can appear with zero labels or with labels hidden. Honor explicit settings that disable the outline.
