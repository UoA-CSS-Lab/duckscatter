# Development and verification

## Environment and startup

Use Node.js 24, as CI and the devcontainer do. Install dependencies from the lockfiles in the repository root and `examples/react`.

```bash
npm ci
npm run build
cd examples/react
npm ci
npm run dev
```

The example is available at `http://localhost:3000`. After changing library code, rebuild from the repository root or run `npm run dev` there to watch TypeScript files. [React example development and static builds](../examples/react/README.md)

## CI checks

After installing dependencies in both directories, run these commands from the repository root.

```bash
npm run build
node .github/scripts/check-package-files.mjs
npm run build --prefix examples/react
npm run lint:all
```

The package check requires `npm pack` to include every file in `dist/`. This catches missing imports even when the package contains its entry point.

`npm test` and its CI step currently run `true`. Check rendering separately from the build, lint, and package checks. Changes limited to Markdown files skip pull-request CI.

## Manual checks and performance measurements

Check affected interactions in a browser with WebGPU. For filters, brushes, hover, and labels, decide whether each check concerns filter matches, drawn points, or selected points. [Glossary](../CONTEXT.md)

Compare the overview and a zoomed-in view separately, with the same data and settings. Record the point count, columns, file size, device, browser, canvas dimensions, time target, LOD keep ratio, interactions, and how you measured them. Report supported point counts or frame rates against measurements for those workloads.

Enable instrumentation with `plot.setInstrumentation(true)` before the operation. Read the current values after the plot has rendered.

```typescript
console.log(plot.getFrameStats());
console.log(plot.getLastUpdatePlan());
```

| Field | What it measures |
| --- | --- |
| `fps` | A smoothed rate based on calls to `GpuLayer.render()`. Browser display refresh is a separate rate. |
| `processedCount` | Points scanned by the most recent compute pass. This is currently all points. |
| `drawnCount` | The GPU match list length after LOD, before the vertex shader skips selections. It excludes gray nonmatches and does not count the Canvas overlay separately. |
| `cpuEncodeMs` | CPU time within the GPU layer, before label drawing. |
| `lodEnabled` | 自動 LOD の有効状態。オフのときは `lodKeepRatio` が `1` に固定される。 |
| `targetRenderTimeMs` | The requested GPU processing time target. |
| `lodKeepRatio` | Fraction retained during LOD sampling, before viewport and filter checks. |
| `renderTimeMs` / `renderTimeSource` | Most recent filtering and drawing measurement and its source. `timestamp-query` uses GPU timestamps. `queue` includes queue wait time and JavaScript notification delays. The value is `null` before a measurement is available. |
| `gpuComputeMs` / `gpuIdleMs` | Timings for frames that include filtering and for draw-only frames. They can come from different frames. |

The stats keep the latest counts and GPU timings. `drawnCount` can lag behind the view and retain its last value while the plot is idle.

## Releases

Open pull requests against `development`. To release, dispatch the release workflow with a version and an optional preid. It runs `npm version` to create a commit and tag, then pushes the target branch and tag. [Release workflow](../.github/workflows/release.yml)

Pushing a `v*` tag starts CI. After it succeeds, the publish jobs verify the contents of `dist/` and publish to npm and GitHub Packages. [CI workflow](../.github/workflows/ci.yaml)

Choose the version based on the API changes and their compatibility impact. Publish guidance for proposed behavior when the corresponding implementation ships.
