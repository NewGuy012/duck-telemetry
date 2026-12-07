<div align="center">
  <img src="public/logo.svg" width="84" height="84" alt="TelemetrySQL Logo" />
  <h1>TelemetrySQL</h1>
  <p><strong>Zero-backend, in-browser telemetry workbench powered by DuckDB-Wasm</strong></p>

  <p>
    <strong>Live App:</strong> <a href="https://duck-telemetry.juyoung-m-yoo.workers.dev/">https://duck-telemetry.juyoung-m-yoo.workers.dev/</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/DuckDB--Wasm-1.33-FFF000?style=flat-square&logo=duckdb&logoColor=000000" alt="DuckDB-Wasm" />
    <img src="https://img.shields.io/badge/React-19-090D16?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-6.0-090D16?style=flat-square&logo=typescript&logoColor=3178C6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Tailwind_CSS-v4-090D16?style=flat-square&logo=tailwindcss&logoColor=38BDF8" alt="Tailwind CSS v4" />
    <img src="https://img.shields.io/badge/Apache_ECharts-6-090D16?style=flat-square&logo=apacheecharts&logoColor=AA344D" alt="Apache ECharts" />
    <img src="https://img.shields.io/badge/Bun-1.4-090D16?style=flat-square&logo=bun&logoColor=FBF0DF" alt="Bun" />
    <img src="https://img.shields.io/badge/Cloudflare_Workers-Edge-090D16?style=flat-square&logo=cloudflareworkers&logoColor=F38020" alt="Cloudflare Workers" />
  </p>
</div>

---

**TelemetrySQL** turns your browser into a local analytical engine. Using **DuckDB-Wasm** inside a Web Worker, it synthesizes 10,000–50,000+ high-frequency telemetry samples on the fly and lets you scrub synchronized spatial trajectories, time-series traces, live SQL, and physical `EXPLAIN` plans in milliseconds—with zero backend database.

<p align="center">
  <img src="docs/screenshot.png" alt="TelemetrySQL Workbench showing PitWall SQL with synchronized spatial circuit projection, stacked time-series traces, Engineer's Analysis points of interest, and live DuckDB-Wasm SQL" width="100%" />
</p>

## Domains (Swappable Cartridges)

| Cartridge | Dataset | DuckDB Showcase | Controls |
| :--- | :--- | :--- | :--- |
| **Motorsport** (*PitWall SQL*) | 10,000-pt closed-loop GP circuit (`lap_a` vs `lap_b`) | `ASOF JOIN` alignment · `LAG()` braking zones · rolling `AVG()` | Brake Threshold, Smoothing |
| **Aerospace** (*FlightDeck*) | 30,000-row 6-phase flight log | `AVG() OVER` · `STDDEV() OVER` · `CASE` classification | G-Load Limit, EGT Limit |
| **EV Battery** (*ThermalLab*) | 50,000-row mountain drive cycle | `FLOOR` time bucketing · running `SUM() OVER` energy & regen | Downsample Resolution, Temp Alert |

## Key Features

- **In-Browser DuckDB Engine:** Executes analytical SQL inside a browser Web Worker via jsDelivr Wasm bundles, keeping edge static assets lightweight and under Cloudflare Workers' 25 MiB limit.
- **60fps Linked Visualizations:** A 1:1 HiDPI `<canvas>` Spatial Canvas synchronized with multi-grid Apache ECharts Stacked Traces—hovering any trace moves the marker along the 2D path.
- **Glass Cockpit SQL Drawer:** Displays syntax-highlighted SQL, live millisecond timing, row counts, an editable **Custom SQL** mode (`Cmd/Ctrl+Enter`), and DuckDB's live `EXPLAIN` physical query plan.
- **Dark Modern Theme by Default:** Clean obsidian-slate UI with hairline borders, tabular monospace metrics, and domain-specific accents.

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
bun test          # Run cartridge, SQL highlighter, color scale, and boundary tests
bun run lint      # Lint with ESLint
bun run build     # Typecheck and build client + Cloudflare Worker bundles
bun run preview   # Preview production Worker + SPA locally
bun run check     # Full build + Wrangler deploy --dry-run check
bun run deploy    # Deploy to Cloudflare Workers
```

## Architecture

```text
src/
├── react-app/
│   ├── cartridges/   # Swappable DomainConfig SQL & channel definitions
│   ├── components/   # Domain-agnostic SpatialCanvas, StackedTraces, GlassCockpit
│   ├── db/           # Browser Web Worker DuckDB-Wasm singleton + React Context
│   └── types/        # Shared DomainConfig & QueryResult contracts
└── worker/
    └── index.ts      # Minimal Cloudflare Worker edge entry (no DuckDB imports)
```
