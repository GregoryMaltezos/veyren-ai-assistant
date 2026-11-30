# Veyren — AI assistant engineering showcase

A runnable portfolio edition of a personal fragrance assistant, preserving the existing tool-calling runtime, profile-scoped memory, retrieval tools and deterministic response validation. It demonstrates how an application can separate model judgment from database evidence and server-enforced rules.

## Scope and implemented behavior

The public edition contains 31 extracted source modules: a bounded model/tool loop, validated read-only tool schemas, collection and catalogue retrieval, conversation persistence, tool receipts, retry replay, active-focus validation, provenance categories, recommendation outcome logic and response grounding. A synthetic SQLite store makes the collection workflow independently runnable.

The private application additionally includes a React interface, hosted Cloudflare/D1 integration, MCP service, catalogue/media pipelines and historical imports. Those surfaces, original datasets and personal observations are excluded. The default CLI uses a **scripted model with real retrieval, validation and persistence**, not live inference. An optional Ollama mode uses the existing HTTP model adapter; live inference quality has not been evaluated for this edition.

## Architecture

```mermaid
flowchart LR
  CLI["CLI / synthetic request"] --> Runtime["Bounded Butler runtime"]
  Runtime --> Model["Scripted model or optional Ollama"]
  Model --> Validator["Tool schema validation"]
  Validator --> Tools["Read-only retrieval tools"]
  Tools --> DB["Profile-scoped SQLite store"]
  Runtime --> Grounding["Response / identity grounding"]
  Runtime --> Memory["Turns, receipts and conversation focus"]
  Memory --> DB
```

The model proposes actions; application code validates their names and arguments. Conversation summaries provide context but are not direct user evidence. Discovery records do not automatically become verified recommendation facts. Persisted turn identities support replay without repeating inference. The loop is bounded to five rounds and six calls per round; these bounds do not establish model quality.

## Run

Requires Node.js 24 or newer and npm. No credentials, model weights or external service are required for the default workflow.

```sh
npm ci
npm run demo
npm test
npm run check
```

The demo stores only fictional data under ignored `.demo/`. Run it again to add a separate thread. To try a separately installed Ollama server on its default loopback port, install a compatible tool-calling model and run `npm run demo -- --ollama`. `OLLAMA_MODEL` selects the model; `.env.example` documents the optional setting, but environment files are not automatically loaded. Model weights and their licenses are separate from this repository.

## Actual demonstration output

```json
{
  "mode": "SCRIPTED_MODEL_REAL_TOOLS",
  "runtimeState": "AVAILABLE",
  "answer": "Your synthetic collection contains Citrus Study (owned) and Amber Study (sampled). Ownership alone does not prove preference.",
  "persistedTurns": 2,
  "tools": [{ "name": "get_collection", "status": "OK" }]
}
```

This excerpt was captured from the CLI; generated thread IDs are omitted. The public edition is a CLI showcase, so no screenshot of the private UI is presented.

## Structure and validation

- `lib/`: extracted runtime, evidence, retrieval and recommendation modules.
- `demo/`: synthetic SQLite adapter and CLI.
- `db/schema.ts`: original Drizzle schema reference, separate from the small demo schema.
- `tests/`: six synthetic tests for retrieval isolation, tool validation, provenance, grounding, replay and model failure.

Validated on Windows with Node.js 24.21.0: `npm run demo`, `npm test` (6 passing), and `npm run check` (JavaScript syntax). This edition does not have a separate lint configuration, comprehensive TypeScript check or production frontend build. The tests exercise selected contracts, not every extracted tool or a live model. `detect-secrets` and dependency audits are run as publication checks; no private data or media is distributed.

## Status, trade-offs and roadmap

The extracted runtime and synthetic workflow are functional. The demo schema intentionally supports the collection path rather than initializing every private application table; broader retrieval tools require the corresponding schema and synthetic fixtures. The default model is deterministic for reproducibility. Schema versioning, concurrent-request behavior, live-model evaluation, fuller tool fixtures and a public UI are follow-up work. Personal semantic examples and evaluation names were replaced with fictional equivalents.

## Development contribution and AI assistance

The development history records iterative work on evidence grounding, source-backed material browsing, catalogue identity, recommendation judgment and memory provenance. The project owner defined the product and reviewed behavior; AI coding assistants contributed substantial implementation and iteration. This portfolio preparation added the synthetic adapter, focused tests and runnable CLI around extracted code. The private response-style policy and all inherited evaluation examples were replaced wholesale with a short, profile-neutral policy; those private behavior examples are not part of this edition. It does not imply sole manual authorship or independent implementation of every technology.

## Licensing

See [LICENSE](LICENSE) and [THIRD_PARTY.md](THIRD_PARTY.md). This is public source for portfolio inspection; it is not automatically licensed under MIT. No third-party catalogue, model weights, product imagery or personal collections are bundled.
