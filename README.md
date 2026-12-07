<div align="center">
  <img src="public/logo.svg" width="84" height="84" alt="Duck Telemetry Logo" />
  <h1>Duck Telemetry</h1>
  <p><strong>Zero-backend, in-browser telemetry workbench powered by DuckDB-Wasm (DuckDB 2.0.1 LTS)</strong></p>

  <p>
    <strong>Live App:</strong> <a href="https://duck-telemetry.juyoung-m-yoo.workers.dev/">https://duck-telemetry.juyoung-m-yoo.workers.dev/</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/DuckDB_2.0_LTS-Wasm-FFF000?style=flat-square&logo=duckdb&logoColor=000000" alt="DuckDB 2.0 LTS Wasm" />
    <img src="https://img.shields.io/badge/React-19-090D16?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-6.0-090D16?style=flat-square&logo=typescript&logoColor=3178C6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Tailwind_CSS-v4-090D16?style=flat-square&logo=tailwindcss&logoColor=38BDF8" alt="Tailwind CSS v4" />
    <img src="https://img.shields.io/badge/Canvas_2D-HiDPI-090D16?style=flat-square" alt="HiDPI Canvas 2D" />
    <img src="https://img.shields.io/badge/Bun-1.4-090D16?style=flat-square&logo=bun&logoColor=FBF0DF" alt="Bun" />
    <img src="https://img.shields.io/badge/Cloudflare_Workers-Edge-090D16?style=flat-square&logo=cloudflareworkers&logoColor=F38020" alt="Cloudflare Workers" />
  </p>
</div>

---

**Duck Telemetry** turns your browser into a local analytical engine. Using **DuckDB-Wasm** (`v2.0.1` engine) inside a sandboxed Web Worker, it synthesizes 10,000–50,000+ high-frequency telemetry samples on the fly and lets you scrub synchronized spatial trajectories, time-series traces, Engineer's Analysis POIs, live SQL, and physical `EXPLAIN` plans in milliseconds—with zero backend database.

<p align="center">
  <img src="docs/screenshot.png" alt="Duck Telemetry Workbench showing PitWall SQL with synchronized spatial circuit projection, stacked time-series traces, Engineer's Analysis points of interest, and live DuckDB-Wasm SQL" width="100%" />
</p>

## Domains (Swappable Cartridges)

| Cartridge | Dataset | DuckDB Showcase | Controls |
| :--- | :--- | :--- | :--- |
| **Motorsport** (*PitWall SQL*) | 10,000-pt closed-loop GP circuit (`lap_a` vs `lap_b`) | `ASOF JOIN` alignment · `LAG()` braking zones · rolling `AVG()` | Brake Threshold, Smoothing |
| **Aerospace** (*FlightDeck*) | 30,000-row 6-phase flight log | `AVG() OVER` · `STDDEV() OVER` · `CASE` classification | G-Load Limit, EGT Limit |
| **EV Battery** (*ThermalLab*) | 50,000-row mountain drive cycle | `FLOOR` time bucketing · running `SUM() OVER` energy & regen | Downsample Resolution, Temp Alert |

## Key Features

- **Hardened In-Browser DuckDB Engine:** Executes analytical SQL inside a Blob Web Worker via jsDelivr Wasm bundles (`duckdb-base.wasm`), with external access & extension auto-loading locked down, 15s query timeout/cancellation, single-statement `EXPLAIN` & read-only Custom SQL validation, and strict CSP/security headers in [`public/_headers`](public/_headers).
- **Zero-Dependency HiDPI Canvas 2D Charts:** Synchronized dual-layer `<canvas>` Spatial View and multi-channel Stacked Traces using pixel-column min/max envelope decimation, click-to-slice map pins, box-zoom/pan, and a Signal selector dropdown.
- **Engineer's Analysis & Glass Cockpit:** Actionable domain POIs that jump directly to peak slices, paired with syntax-highlighted SQL, live timing, editable read-only Custom SQL (`Cmd/Ctrl+Enter`), and `EXPLAIN` plans.
- **Customizable Workbench:** Collapsible panels, Dark/Light themes, Compact/Default/Large typography scaling, and 5 scientific spatial colormaps persisted in `localStorage`.

## Quick Start

Access the live app directly at **[https://duck-telemetry.juyoung-m-yoo.workers.dev/](https://duck-telemetry.juyoung-m-yoo.workers.dev/)** (no setup required), or run it locally using [Bun](https://bun.sh/):

```bash
# Install dependencies
bun install

# Start local dev server
bun run dev
```

Open [http://localhost:5173](http://localhost:5173) in your browser.

## Commands

```bash
bun test          # Run cartridge, SQL safety, color scale, slice, and boundary tests
bun run lint      # Lint with ESLint
bun run build     # Typecheck and build client + Cloudflare Worker bundles
bun run preview   # Preview production Worker + SPA locally
bun run check     # Full build + Wrangler deploy --dry-run check
bun run deploy    # Deploy to Cloudflare Workers
```

## Architecture

```text
public/
└── _headers          # Native Cloudflare static asset CSP & security headers
src/
├── react-app/
│   ├── cartridges/   # Swappable DomainConfig SQL, clamped params, POIs & tests
│   ├── components/   # Domain-agnostic Canvas 2D views, CollapsiblePanel, GlassCockpit
│   ├── db/           # Hardened Web Worker DuckDB-Wasm singleton + React Context
│   ├── types/        # Shared DomainConfig & QueryResult contracts
│   └── utils/        # Pure slice math, color scales, and SQL tokenizer/guards
└── worker/
    └── index.ts      # Zero-dependency Cloudflare Worker fallback (no DuckDB imports)
```
