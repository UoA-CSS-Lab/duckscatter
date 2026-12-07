# DuckScatter

Applications supply points with precomputed coordinates, along with any annotations. DuckScatter draws the points and lets users filter or select them.

## Language

### Points and annotations

**Point**

A record with two-dimensional coordinates and attributes for the object it represents.

_Avoid_ “node,” which suggests edges or relationships.

**Point ID**

An identifier for a point within a single loaded plot. The same record can receive a different point ID after reloading.

_Avoid_ “application ID” and “persistent ID.”

**Label**

Text anchored to a position in data space. It can mark a point, a cluster, or any other location.

_Avoid_ using “cluster” for the annotation itself.

**Point card**

A detail view of one point's attributes, placed relative to that point.

_Avoid_ “label,” which describes a positioned annotation.

### Point sets

**All points**

Every point loaded into one plot. Filters and changes to the view leave this set intact.

_Avoid_ “visible points.”

**Filter-matching points**

Points that satisfy all active point filters, regardless of the viewport or drawing decisions.

_Avoid_ “visible points” and “filtered points,” which can refer to either matches or exclusions.

**Filter-nonmatching points**

Points that fail at least one active point filter.

_Avoid_ “filtered points.”

**Viewport filter-matching points**

Filter-matching points within the current viewport, considered before LOD sampling.

_Avoid_ “visible points” and “drawn points.”

**Point card candidate**

A point eligible for a card before layout resolves overlaps.

_Avoid_ “displayed card.”

**Drawn points**

Points the plot draws under the current viewport, level of detail, and filter display mode. In gray mode, this set can include nonmatching points.

_Avoid_ “visible points,” which can be mistaken for filter matches.

**Target render time**

The intended GPU processing time for filtering and drawing points. Overall responsiveness also depends on CPU work such as labels.

_Avoid_ “maximum render time” and “target FPS.”

**LOD keep ratio**

The fraction of all points kept by level-of-detail sampling. Viewport culling and filters can reduce the fraction actually drawn.

_Avoid_ “drawn fraction” and “filter match rate.”

**Selected points**

Points chosen from all points by a brush or by point ID. Filters and sampling determine how these points appear while the selection persists.

_Avoid_ “filter-matching points” and “drawn points.”

### Hover

**Point hover**

Temporary focus on a single point.

_Avoid_ “hover mask,” which applies to a group.

**Hover highlight set**

A set of points temporarily exempt from selection dimming. It is independent of both the selection and single-point hover.

_Avoid_ “selection” and “point hover.”
