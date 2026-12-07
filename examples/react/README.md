# DuckScatter React example

The example uses Vite, React, and TypeScript. [Set up DuckScatter in your app](../../docs/getting-started.md)

## Development

Use Node.js 24. Start from the repository root so the example can use the local library build.

```bash
npm ci
npm run build
cd examples/react
npm ci
npm run dev
```

Open `http://localhost:3000`. The dev server listens on `0.0.0.0:3000` so it is reachable from a devcontainer.

`src/App.tsx` is the UI entry point. `src/context/ScatterPlotContext.tsx` initializes DuckScatter and coordinates interactions. The sample files live in `public/`.

## Build and deploy

Run both commands from `examples/react`.

```bash
npm run build
npm run preview
```

The build checks types and writes static files to `dist/`. Preview serves them at `http://localhost:3000`. Deploy the contents of `dist/` to a static host. Run `npm run lint` from `examples/react`.

## Point cards

The app shows headlines and publication dates beside points when the viewport contains no more filter matches than the point-card limit. The default is 100. Set the limit to 0 to hide cards. The app counts before LOD, so a point removed by sampling can still get a card. Gray nonmatching points fall outside the candidate set.

A tail connects each card to its point. The app places cards above their points when there is room, below them near the top, and farther inward near the sides. If cards overlap, larger points get priority and lower `rowid` wins ties.

Cards follow their points during pans and zooms. After about 150 ms of inactivity, the app checks candidates and placement again. Pointer and wheel events pass through the cards to the plot, so hover tooltips still work for points with cards.

`PointCardOverlay` renders and positions the HTML. `PointCardStore` listens for changes and fetches source attributes and the current `__size__` in one `getPointsByIds()` call. The card displays whichever values are available and appears only when the point has a headline or date. The store caches attributes by candidate IDs and invalidates the cache when point attributes change. [Point-card APIs](../../docs/api.md#hover-labels-and-point-cards)

## Display settings

The example uses the default GPU time target of `1000 / 60` ms (about 16.67 ms). DuckScatter measures GPU filtering and drawing to set the LOD keep ratio. The perf panel shows the target, the keep ratio, the measured time, and its source. CPU labels add to the total time, and the actual frame rate depends on the device and workload.

**Size Scale** ranges from 0.1× to 10×. It changes the point size, hover outline, and hit testing together. The hit test uses the zoomed point radius and size multiplier with a minimum radius of 10 px.

**Point Color** starts in cluster color mode. You can switch to a single color, which the picker remembers across mode changes.

The app matches Parquet `cluster_id` to GeoJSON `properties.cluster_id`, or to `properties.cluster` if that ID is absent. It converts `properties.color` from RGB to ARGB and stores the result in DuckDB's `cluster_color` table, with a `cluster_id BIGINT PRIMARY KEY` and a `color INTEGER NOT NULL`. The point color expression reads from this table. Noise points (`cluster_id = -1`) and points without a matching color are gray.

## Sample files

| File | Contents |
| --- | --- |
| `public/abcnews-embeddinggemma2-umap.parquet` | Headline rows with `x`, `y`, `headline_text`, `publish_date` (YYYYMMDD), and `cluster_id` (`-1` for noise). |
| `public/abcnews-clusters.geojson` | Cluster positions, labels, descriptions, counts, and colors. |

Search uses `headline_text`. The app converts the date to Unix seconds for daily GPU filtering in UTC. Label hover and lists show `cluster_description`. Label search checks both the label and its description.

The input headlines are distributed as CC0-1.0 according to the dataset publisher. Embedding, projection, and clustering settings are in the Parquet metadata under `duckscatter_provenance` and `duckscatter_clustering`. [A Million News Headlines](https://www.kaggle.com/datasets/therohk/million-headlines)
