<h1 align="center">DuckScatter</h1>

<p align="center">
  A TypeScript library for exploring large scatter plots in the browser.
</p>

<p align="center">
  <a href="docs/getting-started.md">Get started</a> ·
  <a href="docs/api.md">API reference</a> ·
  <a href="#demo">Demo</a> ·
  <a href="examples/react/README.md">React example</a> ·
  <a href="docs/README.md">Documentation</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@uoa-css-lab/duckscatter"><img src="https://img.shields.io/npm/v/@uoa-css-lab/duckscatter.svg?style=flat" alt="npm version"></a>
  <a href="https://github.com/UoA-CSS-Lab/duckscatter/actions/workflows/ci.yaml"><img src="https://github.com/UoA-CSS-Lab/duckscatter/actions/workflows/ci.yaml/badge.svg" alt="CI"></a>
</p>

---

Give DuckScatter a Parquet file with `x` and `y` columns. Pan and zoom through the plot, filter by the other columns, and set point colors and sizes with SQL expressions.

## Demo

[Watch the 30-second demo (MP4)](https://cdn.jsdelivr.net/gh/UoA-CSS-Lab/duckscatter@e13ca3a66719dee5778dcacccb75dab969ab074b/docs/example.mp4)

## Documentation

### Use DuckScatter

| Guide | Task |
| --- | --- |
| [Get started](docs/getting-started.md) | Run the React example or display your own Parquet in a TypeScript app. |
| [API reference](docs/api.md) | Filter data, change the view, select points, and add hover or label interactions. |
| [Data contract](docs/data-contract.md) | Check coordinate requirements, point ID semantics, and numeric precision. |
| [React example](examples/react/README.md) | Build the example for static hosting or see how it places point cards. |

### Develop DuckScatter

| Guide | Task |
| --- | --- |
| [Architecture](docs/architecture.md) | Follow data from Parquet through filtering and rendering. |
| [Development](docs/development.md) | Build and lint the project, interpret performance measurements, and release a version. |
| [Documentation index](docs/README.md) | Find the glossary, architecture decisions, and open design work. |

## How it works

DuckDB-WASM loads the Parquet file and evaluates SQL filters and expressions. WebGPU draws the points and applies numeric range filters on the GPU. Canvas 2D draws the GeoJSON labels.

DuckScatter measures how long the GPU takes to filter and draw points, then adjusts the number of points it draws. The timing depends on the data and the device. [Architecture and measurement details](docs/architecture.md)

DuckScatter is released under the MIT license. [License](LICENSE)
