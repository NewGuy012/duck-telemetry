# Architecture Overview

Welcome to **Duck Telemetry** — a zero-backend, in-browser telemetry workbench powered by **DuckDB-Wasm** (`v2.0.1` engine).

This document gives new team members a high-level mental model of how the repository fits together, how data flows through the workbench, and which boundaries keep the app fast, modular, and secure.

---

## 1. The 30-Second Mental Model

Duck Telemetry turns a browser tab into a self-contained analytical SQL workbench:

1. **No backend database exists.** Cloudflare Workers serves static React SPA assets (`dist/client`) with strict security headers ([`public/_headers`](public/_headers)).
2. **DuckDB runs inside a browser Web Worker.** At boot, [`src/react-app/db/duckdb.ts`](src/react-app/db/duckdb.ts) launches an isolated Blob Web Worker that loads pinned DuckDB-Wasm binaries from jsDelivr CDN, synthesizes 10k–50k telemetry rows in memory, and runs analytical SQL queries locally.
3. **Domains are swappable "Cartridges."** All domain knowledge (schemas, SQL generation, sliders, trace definitions, KPIs, and alert rules) lives in [`src/react-app/cartridges/`](src/react-app/cartridges/). The React + Canvas 2D UI in [`src/react-app/components/`](src/react-app/components/) stays completely domain-agnostic.

---

## 2. System & Deployment Topology

Cloudflare Workers caps individual static asset files at **25 MiB**, whereas `duckdb-base.wasm` (~33 MB uncompressed) exceeds that limit. To stay within the platform limit while preserving strict security isolation, DuckDB-Wasm loads from an exact-pinned jsDelivr CDN path allowed by the app's Content Security Policy (`public/_headers`).

```mermaid
flowchart LR
    subgraph CF["Cloudflare Edge (wrangler.json)"]
        Assets["Workers Static Assets: dist/client + public/_headers"]
        EdgeWorker["Edge Fallback: src/worker/index.ts (404)"]
    end

    subgraph CDN["jsDelivr CDN (Pinned Version)"]
        Wasm["DuckDB-Wasm Bundle (worker.js + .wasm)"]
    end

    subgraph Browser["Browser Tab"]
        subgraph Main["Main Thread (src/react-app/)"]
            App["App.tsx (State, Debounce, Playhead)"]
            Cartridges["cartridges/ (DomainConfig + SQL)"]
            Canvas["HiDPI Canvas 2D + React UI"]
        end

        subgraph WebWorker["Sandboxed Blob Web Worker"]
            DuckDB["DuckDB-Wasm Engine (In-Memory Tables + Arrow)"]
        end
    end

    Assets -->|"SPA HTML/JS/CSS + CSP/COOP Headers"| Main
    Main -->|"Reads DomainConfig & SQL"| Cartridges
    Main -->|"importScripts() via URL Guard"| WebWorker
    Wasm -->|"Loaded & Verified by Worker"| WebWorker
    Main -->|"Read-only SQL"| WebWorker
    WebWorker -->|"Float64Array / string[] Columns"| Main
```

---

## 3. Repository Layout & Strict Boundaries

```text
duck-telemetry/
├── public/
│   ├── _headers              # CSP, COOP/CORP, HSTS & security headers for Cloudflare Assets
│   ├── favicon.svg
│   └── logo.svg
├── src/
│   ├── worker/
│   │   └── index.ts          # Minimal Cloudflare Worker fallback (NEVER import DuckDB here)
│   └── react-app/
│       ├── App.tsx           # Workbench coordinator (queries, slices, playback, modals)
│       ├── main.tsx          # React 19 entry point
│       ├── index.css         # Tailwind v4 + Obsidian Dark / Cleanroom Light palette tokens
│       ├── types/
│       │   └── telemetry.ts  # Shared contracts: DomainConfig, QueryResult, EngineStatus
│       ├── db/
│       │   ├── duckdb.ts     # Web Worker singleton, lockdown, timeouts & Arrow decoder
│       │   └── useDuckDB.ts  # React lifecycle hook exposing query/explain helpers
│       ├── cartridges/
│       │   ├── index.ts      # Registry of active cartridges (CARTRIDGES)
│       │   ├── orbital.ts    # Orbital Launch ("LaunchControl")
│       │   ├── motorsport.ts # Motorsport ("PitWall SQL")
│       │   ├── aerospace.ts  # Aerospace ("FlightDeck")
│       │   ├── ev.ts         # EV Battery ("ThermalLab")
│       │   └── analysisHelpers.ts # Reusable KPI, episode clustering & alert builders
│       ├── components/       # Domain-agnostic panels, Canvas 2D renderers, modals & hooks
│       └── utils/            # Pure helpers: slice math, playback timeline, colormaps, SQL guard
├── wrangler.json             # Cloudflare Workers & static asset configuration
└── vite.config.ts            # Vite + React + Tailwind + conditional @cloudflare/vite-plugin
```

### Two Non-Negotiable Architecture Rules

Automated tests in [`src/react-app/cartridges/__tests__/cartridges.test.ts`](src/react-app/cartridges/__tests__/cartridges.test.ts) enforce these boundaries on every run:

1. **Zero DuckDB in `src/worker/`:** Edge worker code must never import `@duckdb/duckdb-wasm`. All database execution belongs in `src/react-app/db/`.
2. **Zero Cartridge Imports in `src/react-app/components/`:** UI and Canvas components must remain domain-agnostic and interact with domains solely through props typed by [`src/react-app/types/telemetry.ts`](src/react-app/types/telemetry.ts).

```mermaid
flowchart TD
    App["App.tsx (Wiring Layer)"]
    Cartridges["cartridges/ (Domain Logic)"]
    Components["components/ (Pure UI & Canvas)"]
    DB["db/ (DuckDB-Wasm Worker)"]
    Utils["utils/ (Slice, Playback, SQL Guard, Colors)"]
    Types["types/telemetry.ts (Shared Contracts)"]
    CFWorker["src/worker/index.ts (Edge 404 Fallback)"]

    App --> Cartridges
    App --> Components
    App --> DB
    App --> Utils
    Cartridges --> Utils
    Cartridges --> Types
    Components --> Utils
    Components --> Types
    DB --> Utils
    DB --> Types

    Components --x|FORBIDDEN| Cartridges
    CFWorker --x|FORBIDDEN| DB
```

---

## 4. The Cartridge Pattern (`DomainConfig`)

Every telemetry domain is packaged as a `DomainConfig` object in [`src/react-app/cartridges/`](src/react-app/cartridges/) and registered in [`src/react-app/cartridges/index.ts`](src/react-app/cartridges/index.ts).

| Cartridge (`id`) | Codename | Synthesized DuckDB Tables | Primary X-Axis | DuckDB Showcase |
| :--- | :--- | :--- | :--- | :--- |
| `orbital` *(Default)* | LaunchControl | `booster_telemetry` (20,400 rows) + `stage2_orbit` | `mission_time_s` | `RANGE BETWEEN` windows, `ASOF LEFT JOIN`, `arg_max()`, `QUALIFY` |
| `motorsport` | PitWall SQL | `lap_a` (10,000 pts) + `lap_b` | `distance_m` | `ASOF JOIN` alignment, `LAG()`/`LEAD()`, `ROWS BETWEEN` smoothing |
| `aerospace` | FlightDeck | `flight_log` (30,000 rows) | `time_s` | `AVG() OVER`, `STDDEV() OVER`, `CASE` phase classification |
| `ev` | ThermalLab | `ev_drive_log` (50,000 rows) | `bucket_s` | `FLOOR` time bucketing, running `SUM() OVER`, `regr_slope()` |

### What Each Cartridge Defines

* **Data Synthesis (`initSql`):** Uses DuckDB's `generate_series()` and window functions to build realistic tables on first selection.
* **Parameterized SQL (`controls` + `buildQuery`):** Declares interactive sliders (`ControlDef[]`). Before SQL interpolation, `resolveParams()` clamps slider values to finite min/max/step bounds.
* **Visual Configuration (`spatial`, `scatter`, `traces`, `regime`, `hud`):** Configures spatial X/Y coordinates, color channels, phase-space envelopes, stacked trace definitions with live threshold lines, regime bands, and real-time HUD gauges.
* **SQL Cookbook (`sqlPresets`):** Curated read-only queries exposed in the workbench presets dropdown.
* **Domain Analytics (`analyzeSession`, `analyzeAlerts`):** Computes slice-aware KPIs, "Points of Interest" findings, and categorized alert episodes using shared helpers in [`analysisHelpers.ts`](src/react-app/cartridges/analysisHelpers.ts).

### Adding a New Domain

1. Create `src/react-app/cartridges/<domain>.ts` exporting a `DomainConfig`.
2. Add the new ID to `DomainId` in [`src/react-app/types/telemetry.ts`](src/react-app/types/telemetry.ts).
3. Register it in `CARTRIDGES` inside [`src/react-app/cartridges/index.ts`](src/react-app/cartridges/index.ts).

No UI components need to be modified.

---

## 5. Query & Data Flow Lifecycle

Queries are serialized through a promise queue (`queryQueue` in `duckdb.ts`), protected against stale responses by `requestIdRef` in `App.tsx`, and decoded from Apache Arrow columns into typed arrays (`Float64Array` for numeric/boolean/decimal columns, `string[]` for text).

```mermaid
sequenceDiagram
    actor User
    participant UI as App.tsx & Workbench UI
    participant Guard as sqlHighlight.ts
    participant DB as duckdb.ts (Web Worker)

    User->>UI: Switch Domain / Move Slider / Run Custom SQL
    Note over UI: Debounce 40ms for sliders (0ms for custom SQL)

    UI->>DB: ensureCartridgeInit(id, initSql)
    alt Cartridge not yet initialized
        DB->>DB: Run initSql (generate_series tables)
        DB-->>DB: Mark cartridge ID in initializedCartridges
    end

    UI->>Guard: assertReadOnlyStatement(sql)
    Guard-->>UI: Validated single read-only query

    UI->>DB: executeQuery(sql) via serializeTask()
    Note over DB: 15s timeout & 250,000-row cap
    DB-->>UI: QueryResult (Float64Array / string[] columnData)

    alt Cartridge Query OR Chart-Compatible Custom SQL (has xColumn & >= 2 rows)
        UI->>UI: Update queryResult + auto-plot derived numeric columns
        UI->>UI: Redraw SpatialCanvas, PhaseSpaceCanvas, StackedTraces, KPIs & Alerts
    else Exploratory SQL (SUMMARIZE, DESCRIBE, EXPLAIN, or non-axis table)
        UI->>UI: Route to exploratoryResult -> GlassCockpit Results tab
        Note over UI: Live charts remain intact ("Tabular · Charts Live")
    end
```

### Dual-Target SQL Workbench (`GlassCockpit`)

[`GlassCockpit.tsx`](src/react-app/components/GlassCockpit.tsx) provides five tabs (`Live SQL`, `Results`, `SUMMARIZE`, `Schema`, `EXPLAIN`):

* Running a query that keeps the active domain's `xColumn` updates the live visualizations **and** auto-detects any newly computed numeric columns (`deriveCustomTraces`) so custom SQL formulas can be plotted immediately.
* Running exploratory queries (`SUMMARIZE`, `Schema`, `EXPLAIN`, or aggregate tables without `xColumn`) updates `exploratoryResult` instead, keeping the live charts visible alongside the results table.

---

## 6. UI, Canvas Rendering & 60 FPS Playhead Sync

Rendering 10k–50k telemetry points smoothly requires keeping heavy canvas draws and high-frequency cursor updates out of React's reconciliation loop:

```mermaid
flowchart LR
    subgraph State["App.tsx (React State)"]
        QueryRes["queryResult (Typed Arrays)"]
        Slice["sliceWindow (0% to 100%)"]
    end

    subgraph DualCanvas["Dual-Canvas Components"]
        Base["Base Canvas (Data, Slice, Resize, Theme)"]
        Overlay["Overlay Canvas (Hover & Playback Frame)"]
    end

    subgraph Imperative["60 FPS Ref Bus (Zero React Re-renders)"]
        RAF["requestAnimationFrame Loop (Timeline Binary Search)"]
        SpatialRef["spatialRef.setHoverIndex()"]
        TracesRef["tracesRef.setHoverIndex()"]
        HUDRef["playbackBarRef.setCursor() (Clock, Scrubber, Gauges)"]
    end

    QueryRes --> Base
    Slice --> Base
    RAF --> SpatialRef --> Overlay
    RAF --> TracesRef --> Overlay
    RAF --> HUDRef
```

Key rendering and interaction patterns across [`SpatialCanvas.tsx`](src/react-app/components/SpatialCanvas.tsx), [`PhaseSpaceCanvas.tsx`](src/react-app/components/PhaseSpaceCanvas.tsx), [`StackedTraces.tsx`](src/react-app/components/StackedTraces.tsx), and [`PlaybackBar.tsx`](src/react-app/components/PlaybackBar.tsx):

* **Base + Overlay Canvas Split:** Static tracks, reference envelopes, regime background bands, and threshold guides draw once onto a `base` HiDPI canvas. Hover crosshairs, reticles, and comet tails draw onto an `overlay` canvas stacked above it.
* **Pixel-Column Envelope Decimation:** When visible sorted samples in `StackedTraces` exceed `plotWidth * 2`, points are bucketed per pixel column using min/max envelopes so sharp spikes remain visible with minimal draw calls.
* **Imperative Playhead & Hover Sync:** During playback (`requestAnimationFrame`) or mouse hover (`useRafSchedule`), `App.tsx` drives canvas overlays and Mission Control HUD gauges directly via `useImperativeHandle` refs (`spatialRef`, `tracesRef`, `playbackBarRef`) — avoiding React re-renders at 60 fps.
* **Unified `SliceWindow`:** Represented as normalized `0–100%` bounds in [`src/react-app/utils/slice.ts`](src/react-app/utils/slice.ts) and shared synchronously across `TimeSliceBar` (drag handles/inputs), `StackedTraces` (box zoom/pan), `SpatialCanvas` (click start & end points), `EngineersAnalysis` (KPI/POI scoping), `AlertsModal`, and `PlaybackBar`.

---

## 7. Security & Reliability Guardrails

Because users can write and execute custom SQL in the workbench, defense-in-depth operates across four layers:

| Layer | File | Protections Enforced |
| :--- | :--- | :--- |
| **HTTP Headers & CSP** | [`public/_headers`](public/_headers) | Locks `script-src` and `connect-src` to `'self'` and the exact pinned `@duckdb/duckdb-wasm` jsDelivr path; restricts workers to `'self' blob:`; sets `COOP: same-origin`, `CORP: same-origin`, `X-Frame-Options: DENY`, `HSTS`, and `Permissions-Policy`. |
| **Bundle Validation** | [`src/react-app/db/duckdb.ts`](src/react-app/db/duckdb.ts) | `assertTrustedBundleUrl()` verifies the jsDelivr origin and exact package version prefix, and rejects path traversal (`..` / `%2e`), query strings, or hash fragments before spawning the Worker. |
| **DuckDB Session Lockdown** | [`src/react-app/db/duckdb.ts`](src/react-app/db/duckdb.ts) | Opens DuckDB with `allowUnsignedExtensions: false` and `opfs: { disabled: true }`, then executes `SET enable_external_access = false`, disables extension autoload/autoinstall, and locks configuration. |
| **SQL Parser & Resource Caps** | [`src/react-app/utils/sqlHighlight.ts`](src/react-app/utils/sqlHighlight.ts), [`duckdb.ts`](src/react-app/db/duckdb.ts) | `assertReadOnlyStatement()` permits only a single read-only statement (`SELECT`, `WITH`, `VALUES`, `PIVOT`, `UNPIVOT`, `DESCRIBE`, `SHOW`, `SUMMARIZE`, or single `EXPLAIN <read-only>`); rejects multi-statement payloads, `EXPLAIN ANALYZE`, unterminated strings/comments, and SQL > 32,768 chars. Queries enforce a **15s timeout** (resetting the worker on timeout) and a **250,000-row** result cap. |

---

## 8. Local Development & Verification

This repository uses **Bun** as its package manager, script runner, and test runner.

```bash
bun install       # Install exact-pinned dependencies
bun run dev       # Start Vite dev server (http://localhost:5173)
bun test          # Run unit, cartridge, SQL/CSP security, playback & component tests
bun run lint      # Run ESLint across TypeScript/TSX sources
bun run build     # Run tsc -b + Vite client/worker production build
bun run check     # Full build + wrangler deploy --dry-run verification
```

> **Note on `vite.config.ts`:** When `bun run dev` runs inside Bun's runtime, `vite.config.ts` intentionally skips `@cloudflare/vite-plugin`'s Miniflare dev hook to keep local HMR fast, while keeping the Cloudflare plugin active for `build`, `preview`, and Node-based workflows.

### Test Suite Coverage

* [`src/react-app/cartridges/__tests__/cartridges.test.ts`](src/react-app/cartridges/__tests__/cartridges.test.ts) — Cartridge schema contracts, parameter clamping, SQL guard bypasses, CSP header version sync, Worker/Component isolation boundaries, color scales, slice math, and KPI/alert logic.
* [`src/react-app/components/__tests__/components.test.ts`](src/react-app/components/__tests__/components.test.ts) — SSR smoke checks (`renderToStaticMarkup`) across header, panels, spatial switcher, playback HUD, GlassCockpit, analysis cards, and alert modals.
* [`src/react-app/utils/__tests__/playback.test.ts`](src/react-app/utils/__tests__/playback.test.ts) — Real-time, speed-integrated, and fallback playback timeline interpolation and clock formatting.
