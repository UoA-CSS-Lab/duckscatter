# DuckScatter documentation

## Use the library

| Guide | What it covers |
| --- | --- |
| [README](../README.md) | The project and the 30-second demo. |
| [Get started](getting-started.md) | Run the React example or display a Parquet file in your app. |
| [API reference](api.md) | Filters, rendering, selection, hover, and data access. |
| [React example](../examples/react/README.md) | Point cards, development, and static deployment. |
| [Data contract](data-contract.md) | Fixed input, point IDs, numeric precision, and query behavior. |

## Design and development

| Guide | What it covers |
| --- | --- |
| [Glossary](../CONTEXT.md) | Shared terms for points, filters, drawing, and selection. |
| [Architecture](architecture.md) | Data, update, and rendering paths in the implementation. |
| [Development](development.md) | Builds, checks, measurements, and releases. |
| [ADR 0001](adr/0001-fixed-input-exploration.md) | Explore fixed input with precomputed coordinates. |
| [ADR 0002](adr/0002-resident-data-and-filter-paths.md) | Keep all points resident and divide filtering between SQL and the GPU. |
| [ADR 0003](adr/0003-selection-independent-of-drawing.md) | Keep selection independent of display conditions. |
| [ADR 0004](adr/0004-overview-size-priority.md) | Prioritize large points in the overview and preserve the distribution when zoomed in. |
| [ADR 0005](adr/0005-hover-targets.md) (proposed) | Align pointer hover with drawn points and keep hover by ID available for every point. |
| [ADR 0006](adr/0006-initialization-failures.md) (proposed) | Reject the initialization promise on fatal errors and explain how callers would migrate. |
| [ADR 0007](adr/0007-render-time-target.md) | Adjust point density to a target GPU render time. |
| [ADR 0008](adr/0008-point-cards-independent-of-lod.md) | Find point-card candidates before LOD and render cards in the app. |
| [Open issues](follow-ups.md) | Pending changes and cases to verify. |
| [LOD pyramid proposal](lod-pyramid-design.md) | The proposed design and how it differs from the implementation. |

ADRs 0001–0004 and 0007–0008 are accepted. ADRs 0005–0006 are proposals awaiting implementation.
