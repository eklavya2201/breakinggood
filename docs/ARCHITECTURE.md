# Architecture

breakinggood has two modes, picked by the URL you pass:

- **Repo mode** (`breakinggood <git-url>`) — clone a repo, understand it, and run it.
- **Site mode** (`breakinggood <https://site.example>`) — rebuild a live site as code and run it locally.

The entry point is `src/cli.ts`, which parses the URL and dispatches to `src/repo/index.ts` (repo mode) or `src/site/index.ts` (site mode).

## Repo mode

`src/repo/index.ts` runs six steps:

```mermaid
flowchart TD
    A[clone] --> B[detect stack]
    B --> C[scan dependencies]
    C --> D[prepare .env]
    D --> E[install]
    E --> F[run]
```

1. **clone** — `git clone --depth 1` into the target directory. Existing destinations must be checkout roots with matching origins. A local project skips cloning and proceeds to detection.
2. **detect** — `readFacts` (detect-stack.ts) reads package.json, lockfiles, Dockerfiles and CI to build facts; `heuristicPlan` turns them into an install/run plan. If the heuristics are unsure and an AI provider is available, `aiRefinePlan` (ai-plan.ts) reads the README and refines the plan. The README is untrusted, so every command the AI suggests must match a form in `command-allowlist.ts`; anything else is ignored and the user is told why.
3. **scan** — `scanRepo` (scan.ts) checks install scripts, registries, publish dates and obfuscation. High-severity findings ask for confirmation unless `--yes`.
4. **env** — `prepareEnv` (util/env-file.ts) creates `.env` from `.env.example`, generating random secrets where safe and listing what you still must fill in. If the stack needs databases/caches (Postgres, MySQL, Mongo, Redis), `services.ts` can start them in Docker and rewrite `.env` to point at them.
5. **install** — `runInstall` (run.ts) runs the planned install command(s).
6. **run** — `runServer` (run.ts) starts the dev server and opens the browser.

## Site mode

`src/site/index.ts` runs five steps:

```mermaid
flowchart TD
    A[capture] --> B[generate]
    B --> C[write]
    C --> D[install]
    D --> E[run]
```

1. **capture** — `captureSite` (capture.ts) launches headless Chrome/Edge and records landmarks, links, images, fonts, network calls and CSS tokens. Writes `.breakinggood/capture.json` plus screenshots.
2. **generate** — `generateProject` (generate.ts) asks the configured AI provider to write a React project recreating the page.
3. **write** — files are written to the target directory, plus `.breakinggood/PROVENANCE.md`.
4. **install** — `npm install` in the generated project.
5. **run** — `npm run dev` and open the browser.

## Which file do I touch?

| I want to... | Look at |
|---|---|
| Add/support a new stack (framework detection) | `src/repo/detect-stack.ts` |
| Change how dependencies are scanned | `src/repo/scan.ts` |
| Change how .env is prepared | `src/util/env-file.ts` |
| Change service (DB) provisioning | `src/repo/services.ts` |
| Change how the dev server is started | `src/repo/run.ts` |
| Add an MCP tool | `src/mcp.ts` |
| Change what the AI sees when generating a site | `src/site/capture.ts`, `src/site/generate.ts` |
| Change CLI flags / dispatch | `src/cli.ts` |
| Add a provider (OpenAI/Anthropic/...) | `src/ai/` |

## Tests

`npm test` runs the unit tests (compiled into `dist/`). `npm run typecheck` runs the type checker. CI runs both.
