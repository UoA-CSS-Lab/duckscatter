---
status: accepted
---

# Prefer large points in the overview and preserve the distribution when zoomed in

In the overview, treat `sizeSql` as a measure of importance. Prefer keeping larger points to preserve landmarks, even when uniform sampling would better represent the distribution.

On November 3, 2026, cumulative counts by size replaced per-point ranks. The CPU keeps those counts and sends the GPU a size cutoff and a hash threshold for the keep ratio. The GPU keeps points above the cutoff and samples ties with a deterministic PCG hash of `rowid`. If all points have the same size, the hash gives uniform sampling. Both aggregation and comparison use float32 sizes.

Use size priority for `zoom <= 1`. Applying a global size distribution to a zoomed-in region can erase regions of small points and overcrowd regions of larger points. For `zoom > 1`, switch to PCG hash sampling to preserve the local distribution (`787ff37`). The time target sets the keep ratio. [ADR 0007](0007-render-time-target.md)
