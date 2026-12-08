# Crate app

The Next.js web app for the Crate engine. Setup and usage are in the [root README](../README.md).

    bun run dev       # development server on 127.0.0.1:4317 (PORT=… to change)
    bun run test      # route tests (vitest, fake engine)
    bun run crate     # build + serve on http://127.0.0.1:4317 (PORT=… to change)

The app calls `uv run --directory .. crate <cmd> --settings <file>`. Environment overrides:
`CRATE_SETTINGS` (default `~/Music/Crate/.crate/settings.json`), `CRATE_ROOT` (repo root, default `..`),
`CRATE_CMD` (replaces the engine, e.g. `test/fake-crate.mjs`), `CLAUDE_CMD` (default `claude`, for Ask Claude).
