---
status: accepted
---

# Use a GPU time target to adjust point density

`gpu.targetRenderTimeMs` replaces `data.visiblePointLimit` with a time target for GPU filtering and drawing. The default is `1000 / 60` ms, about 16.67 ms. The React example fixes the target at that value. DuckScatter adjusts the LOD keep ratio based on measurements that depend on the device, resolution, viewport, and point sizes. CPU labels, initial loading, and brush selection fall outside the measured interval. The workload determines the actual GPU time and frame rate.

Use `timestamp-query` where available, from the first compute pass to the end of the last draw pass. With no GPU timestamp support or after a readback failure, use elapsed time until queue completion and report the source. Move between discrete keep ratios at least 500 ms apart. Use different margins for reduction and increase to avoid oscillating. Hold the ratio during pans and zooms, then resume measurements 200 ms after movement stops. Keeping the points stable during interaction takes priority over fine-grained tracking of the target.

Adjust the ratio using measurements that include filtering. Start with all points and try sampling only when measurements show the target is exceeded. This keeps the first view dense, at the cost of a potentially more expensive initial frame.

A full scan or queue wait may take the same time with fewer drawn points. Measure both densities. If the lower density still misses the target and saves less than 5%, restore the previous ratio. Measure a higher density as well and keep the extra points when the GPU time stays within the tolerance.

Allow a finite number of redraws after input stops. Discard measurements from earlier data, canvas sizes, targets, or keep ratios. Point choice still follows the size cutoff and hash tie-breaker. [ADR 0004](0004-overview-size-priority.md)
