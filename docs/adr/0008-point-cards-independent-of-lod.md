---
status: accepted
---

# Find point-card candidates before LOD and render their HTML in the app

A dense region can look sparse after GPU sampling. Decide whether to show cards by counting filter matches in the viewport before LOD. Apply the usual drawing rules to the points.

DuckScatter queries the candidates without reading back the drawn point IDs from the GPU. The application handles the HTML, placement, and interactions in its UI framework.
