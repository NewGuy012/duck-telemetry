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

**Duck Telemetry** turns your browser into a local analytical engine. Using **DuckDB-Wasm** (`v2.0.1` engine) inside a sandboxed Web Worker, it synthesizes 10,000–50,000+ high-frequency telemetry samples on the fly and lets you scrub synchronized spatial trajectories, time-series traces, real-time playback, slice-aware KPIs, categorized alerts, live SQL, and physical `EXPLAIN` plans in milliseconds—with zero backend database and only 3 exact-pinned runtime dependencies (`react`, `react-dom`, `@duckdb/duckdb-wasm`).

<p align="center">
  <img src="docs/screenshot.png" alt="Duck Telemetry Workbench showing LaunchControl Orbital Launch on DuckDB v2.0.1 with real-time playback HUD, synchronized spatial booster trajectory, stacked time-series traces, Engineer's Analysis KPI strip and points of interest, and live DuckDB-Wasm SQL" width="100%" />
</p>

## Domains (Swappable Cartridges)

| Cartridge | Dataset | DuckDB Showcase | Live SQL Controls |
| :--- | :--- | :--- | :--- |
| **Orbital Launch** (*LaunchControl*) *(Default)* | 20,400-row booster ascent & ASDS landing + `stage2_orbit` | `RANGE BETWEEN` windows · `ASOF LEFT JOIN` · `arg_max()` · `QUALIFY` | Max-Q Limit, Structural G, Heat Flux, RANGE Window |
| **Motorsport** (*PitWall SQL*) | 10,000-pt closed-loop GP circuit (`lap_a` vs `lap_b`) | `ASOF JOIN` alignment · `LAG()` braking zones · rolling `AVG()` | Brake Threshold, Smoothing, Lat-G Limit, Speed Loss |
| **Aerospace** (*FlightDeck*) | 30,000-row 6-phase flight log | `AVG() OVER` · `STDDEV() OVER` · `CASE` classification | G-Load Limit, EGT Limit, Turbulence σ, AoA Limit |
| **EV Battery** (*ThermalLab*) | 50,000-row mountain drive cycle | `FLOOR` time bucketing · running `SUM() OVER` · `regr_slope()` | Downsample, Temp Alert, Pack Size, Power Limit |

## Key Features

- **Hardened In-Browser DuckDB Engine:** Executes analytical SQL inside a Blob Web Worker via version-pinned jsDelivr Wasm bundles (`duckdb-base.wasm`), with fail-closed `enable_external_access = false`, extension lockdown, 15s query timeout/reset, 250k-row memory guard, 32 KiB SQL length cap, safe Arrow `DECIMAL`/`BigInt` decoding, prototype-safe result maps, single-pass read-only SQL/`EXPLAIN`/`SUMMARIZE` validation, and version-pinned CSP/COOP/CORP/HSTS headers in [`public/_headers`](public/_headers).
- **Zero-Dependency SpaceX Mission Control Canvas 2D UI:** Synchronized dual-layer `<canvas>` Spatial View with **`Trajectory` | `Envelope` | `Split`** phase-space projections (Flight Envelope, G–G Friction Circle, V–n Envelope, I–V Voltage Sag) and 60-sample playback comet tail, Stacked Traces with categorical phase/regime bands and live slider threshold guides, and an embedded 60fps Mission Telemetry HUD (`T+` clock, phase pill, live gauges, `NOMINAL`/alert beacon).
- **Dual-Target SQL Workbench, Engineer's Analysis & Alerts:** Slice-aware KPIs, POIs, categorized Alert inspection modal, plus a 5-tab DuckDB Workbench (`Live SQL`, paginated `Results`, `SUMMARIZE`, `Schema`, `EXPLAIN`) with per-cartridge SQL Cookbook Presets and auto-plotting of newly computed custom SQL numeric columns.
- **Customizable Workbench:** Collapsible panels, SpaceX Obsidian Dark & Cleanroom Light themes, Compact/Default/Large typography scaling, and 6 scientific spatial colormaps persisted in `localStorage`.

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
bun test          # Run cartridge, SQL/CSP security, playback, and component smoke tests
bun run lint      # Lint with ESLint
bun run build     # Typecheck and build client + Cloudflare Worker bundles
bun run preview   # Preview production Worker + SPA locally
bun run check     # Full build + Wrangler deploy --dry-run check
bun run deploy    # Deploy to Cloudflare Workers
```

## Architecture

```text
public/
└── _headers          # Native Cloudflare static asset CSP, COOP/CORP, HSTS & security headers
src/
├── react-app/
│   ├── cartridges/   # Swappable DomainConfig SQL, clamped params, KPIs, POIs & alert reports
│   ├── components/   # Domain-agnostic Canvas 2D views, playback, modals, inline SVG icons & UI hooks
│   ├── db/           # Hardened Web Worker DuckDB-Wasm singleton + useDuckDB hook
│   ├── types/        # Shared DomainConfig, EngineStatus & QueryResult contracts
│   └── utils/        # Pure slice math, color scales, playback timeline & SQL parser/guards
└── worker/
    └── index.ts      # Zero-dependency Cloudflare Worker fallback (no DuckDB imports)
```
