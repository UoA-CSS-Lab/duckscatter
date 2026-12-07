---
status: proposed
---

# Use drawn points for pointer hover and all points for hover by ID

Search for pointer hover among points drawn after LOD and viewport culling. Include nonmatching points drawn in `grayed` mode so users can inspect those points, too.

Keep `setPointHover(id)` available for every loaded point. A separate outline can mark a point excluded by LOD or filters without adding it to the point draw list.

## Difference from the implementation

The current pointer search requires a filter match and skips the LOD check. It can therefore find points omitted by sampling while overlooking gray nonmatching points. Hover by ID already covers all points. To implement the proposal, match hover candidates to both draw sets.

The current outline path also requires visible labels. Consider removing that dependency so an outline can appear with zero labels or with labels hidden. Honor explicit settings that disable the outline.
