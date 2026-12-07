# TelemetrySQL — Project Guardrails

## Repository Layout & Boundaries (CRITICAL)
- `src/react-app/` — Browser React 19 SPA (compiled via `tsconfig.app.json`). **All `@duckdb/duckdb-wasm` initialization and SQL queries MUST run here inside a browser Web Worker.**
- `src/worker/index.ts` — Cloudflare Worker entry point (Hono 4, compiled via `tsconfig.worker.json`). **NEVER import `@duckdb/duckdb-wasm` here.** Keep `src/worker/index.ts` minimal for static SPA asset serving or future edge APIs.
- Do NOT break `wrangler.json` or `@cloudflare/vite-plugin` in `vite.config.ts`.

## Cloudflare Workers Static Asset Limit
- Cloudflare Workers caps individual static asset files at **25 MiB**. `duckdb-eh.wasm` exceeds 25 MiB uncompressed, so DuckDB-Wasm MUST load via official jsDelivr CDN bundles (`getJsDelivrBundles()` + `selectBundle()`) inside a same-origin Blob Web Worker rather than local `.wasm` bundling.

## Bun Toolchain
- Use Bun (`bun install`, `bun run dev`, `bun run build`, `bun run lint`, `bun test`, `bun run check`) and `bun.lock`.

## Cartridge Pattern
- Domain logic (SQL generation, slider definitions, spatial config, trace definitions) lives strictly in `src/react-app/cartridges/` implementing `DomainConfig` (`src/react-app/types/telemetry.ts`).
- Visualization and Glass Cockpit components must stay domain-agnostic.
