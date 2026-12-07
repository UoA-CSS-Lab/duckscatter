# Open issues and proposed changes

ADRs marked `proposed` describe changes still under consideration.

## CPU and GPU range comparisons

The GPU rounds range thresholds to float32. CPU hover uses the original JavaScript thresholds against the same float32 column values. Round thresholds the same way in both paths so points near a boundary get the same result.

Check values across float32 rounding boundaries, omitted bounds, and condition changes. Keep the comparison at GPU precision and use SQL for higher-precision checks. [Data contract](data-contract.md)

## Pointer hover targets

Search only drawn points for pointer hover, including nonmatching points drawn in gray. Keep hover by ID available for every point and independent of the draw list. [ADR 0005](adr/0005-hover-targets.md)

Check normal rendering, `grayed` mode, LOD, pans and zooms, and changes to the range conditions. The outline currently also depends on having visible labels. Investigate removing that dependency and keeping hover aligned with the actual draw set.

## Initialization failures

[ADR 0006](adr/0006-initialization-failures.md) proposes a breaking change. Until it lands, use the existing event-subscription example.

Verify that WebGPU setup failures and required-data fetch, query, or validation failures reject the initialization promise. Recoverable warnings should allow initialization to continue. Provide migration guidance for existing users when releasing the change.

## Input validation

Add explicit checks for required columns, numeric types, NULL, NaN, Infinity, and values that become nonfinite after conversion to float32. [Data contract](data-contract.md)

Report invalid data as an initialization error. Deleting invalid rows would shift the point ID mapping. Use the notification behavior proposed in ADR 0006.

## Performance baselines

Record measurements across defined devices, datasets, and operations for the target workloads of hundreds of thousands to millions of points. Include the measurement limits when describing the supported range. [Development](development.md)

## Runtime dependency declaration

The built library imports `@duckdb/duckdb-wasm` at runtime. The package lists it only under `devDependencies`, so the setup guide installs it separately. Declare it in the runtime dependencies so installing DuckScatter also installs DuckDB-WASM.

## Revisit the LOD pyramid

The [LOD pyramid proposal](lod-pyramid-design.md) conflicts with the current binding layout, size-prioritized overview sampling, and the decision to keep selection and hover highlighting in the normal draw path. Resolve the differences listed at the start of that proposal and review the design before implementing it.
