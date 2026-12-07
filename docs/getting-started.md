# Get started with DuckScatter

Use a browser with WebGPU.

| Goal | Start here | What you should see |
| --- | --- | --- |
| Try search and zoom | [Run the React example](#run-the-react-example) | A scatter plot of headlines that changes as you search or adjust the publication dates. |
| Plot your own data | [Load a Parquet file](#load-a-parquet-file) | Points at the coordinates in your `x` and `y` columns. |
| Name a region of the plot | [Add GeoJSON labels](#add-geojson-labels) | A label at the location you specified. |

## Run the React example

Use Node.js 24 and start from the repository root.

```bash
npm ci
npm run build
cd examples/react
npm ci
npm run dev
```

Open `http://localhost:3000` and enter `gold` in **Search Headlines**. Hover over a matching point to read the headline and publication date. [React example documentation](../examples/react/README.md)

## Load a Parquet file

Install DuckScatter and DuckDB-WASM in your TypeScript app. You'll need a bundler and access to jsDelivr, which serves the DuckDB-WASM worker and WASM module.

```bash
npm install @uoa-css-lab/duckscatter "@duckdb/duckdb-wasm@^1.30.0"
```

Serve a Parquet file with finite numeric `x` and `y` values at `/points.parquet`. To try this in Vite, copy the bundled Parquet file to your app's `public/points.parquet`. [Bundled Parquet file](../examples/react/public/abcnews-embeddinggemma2-umap.parquet)

Add a canvas and load your entry module from the HTML page.

```html
<canvas id="scatterplot" width="800" height="600"></canvas>
<script type="module" src="/src/main.ts"></script>
```

In `src/main.ts`, subscribe to `error` before calling `initialize()`. The promise can resolve after a failure, so check the events before calling `render()`.

```typescript
import { ScatterPlot } from '@uoa-css-lab/duckscatter';

const canvas = document.querySelector<HTMLCanvasElement>('#scatterplot');
if (!canvas) throw new Error('Scatter plot canvas was not found');

const plot = new ScatterPlot({ canvas, dataUrl: '/points.parquet', data: {} });
let initializationFailed = false;

plot.on('error', (error) => {
  console.error(error);
  if (error.severity !== 'warning') initializationFailed = true;
});

async function start(): Promise<void> {
  await plot.initialize();
  if (initializationFailed) {
    await plot.destroy();
    throw new Error('Scatter plot initialization failed');
  }
  plot.render();
}

void start().catch(console.error);
```

`dataFile` accepts a local `File` or `ArrayBuffer`. Call `await plot.destroy()` when removing the plot or before creating a new `ScatterPlot` for a different dataset. [Data contract](data-contract.md)

If the canvas is blank, check the error's `code` and `message`. For `WEBGPU_NOT_SUPPORTED`, open the app in an environment with WebGPU. For `PARQUET_LOAD_FAILED`, check that the URL returns the Parquet file and that the page can load the DuckDB-WASM worker and module. [Diagnose rendering](api.md#diagnose-rendering-and-updates)

## Add GeoJSON labels

Give each GeoJSON point a `cluster_label` and coordinates in the same space as the Parquet points. To place a label at `[0, 0]`, serve the file below as `/labels.geojson` and pass `labels: { url: '/labels.geojson' }` to the constructor.

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": { "type": "Point", "coordinates": [0, 0] },
      "properties": { "cluster_label": "Cluster A" }
    }
  ]
}
```

For search, numeric range filters, and point interactions, see the [API reference](api.md).

<details>
<summary>Check your setup</summary>

1. Where can you try date filtering using the bundled data?
2. Where should you look for a failure after `initialize()` completes?
3. What should the app serve to show a label at `[0, 0]`?

Run the React example for date filtering. For initialization failures, check the `error` event listener you registered before calling `initialize()`. To place the label, serve a GeoJSON point feature with coordinates `[0, 0]` and a `cluster_label` property.

</details>
