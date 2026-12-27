# AGENTS.md

## Behavioral Guidelines

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Self-Documenting Code

**Code explains itself. Comments are a last resort.**

- Add one concise English description before each function; otherwise express intent through names, structure, and functions.
- Rename instead of explaining: `d` → `elapsedDays`, `check()` → `isSessionExpired()`.
- Replace magic numbers with named constants.
- No comments that restate the code, mark sections, or narrate changes ("added X", "fixed Y").
- Don't delete existing comments in code you didn't write (see Surgical Changes).
- Another exception: a non-obvious *why* that no name can carry (a workaround for a specific bug, a hard external constraint).

Keep it to one line.

## 4. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 5. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

## Project guide

This local benchmark measures how network delay and packet loss affect round-trip time (RTT) and response deadlines in Chromium. It compares WebSocket (WS) with WebTransport streams (WT-S) in paired runs and reports WebTransport datagrams (WT-D) separately.

### Architecture and data flow

[compose.yaml](compose.yaml) connects the browser and echo server through a router that applies the selected network profile. The analyzer coordinates the experiment and processes the observations.

| Area | Responsibility |
|---|---|
| [configs/](configs/README.md) | Experiment settings in `benchmark.yaml` and shared data formats. Each series uses a saved configuration snapshot. |
| [src/client/](src/client/) | TypeScript running in Chromium schedules sends, validates replies and measures RTT to the first valid reply. |
| [src/server/](src/server/) | Go serves the page and echoes frames unchanged over WebSocket and HTTP/3 WebTransport. |
| [src/runner/](src/runner/) | Node.js and Playwright launch Chromium, check TLS and persist measurement checkpoints. |
| [src/analysis/](src/README.md#analysis) | Python checks readiness, schedules runs, validates raw observations and generates reports. |
| [docker/](docker/README.md) | Container builds, network setup and diagnostics invoked by the [Makefile](Makefile). |

Trace a series through `admission.exploratory` → `execution.execution` → `measurement.raw` → `reporting.analyze`. The final report is under `derived/report.md` in the series directory.

### Measurement contracts

- For frame format changes, check both `src/client/src/protocol.ts` and `src/server/protocol/frame.go`.
- Preserve the two time origins in [docs/metrics.md](docs/metrics.md). RTT starts at actual send time. Deadline and observation windows start at scheduled send time.
- Q is the 95th percentile of eligible RTTs. S (on-time fraction) and U (unanswered fraction) include missed sends in their denominators. Keep unknown outcomes from interrupted runs separate. See [docs/analysis.md](docs/analysis.md) for comparison criteria.
- Preserve existing series and raw observations in [results/](results/README.md). Use temporary data or synthetic fixtures for tests.

### Development and verification

Run commands from the repository root. The Docker build requires native Linux ARM64. Start with `make build` to build the images and check TypeScript and Go.

| Change | Relevant check |
|---|---|
| Experiment settings or scheduling | `make validate-config` and `make show-plan` |
| Python analysis or orchestration | `make python-test` |
| Docker diagnostics | `make docker-test` |
| TLS, transports or routing | `make smoke` |
| Browser timing or measurement pipeline | `make measurement-smoke` (WS and WT-S) |

Keep Python feature tests beside their modules and shared fixtures in `src/analysis/tests/fixtures/`. For a focused local test, use e.g. `PYTHONPATH=src/analysis python -m unittest execution.test_execution`. See [src/README.md](src/README.md) for dependencies and [docs/verification.md](docs/verification.md) for check coverage.

For a full series, follow [docs/run.md](docs/run.md). Preparing a series creates a new one. To resume an interrupted series, rerun only `./scripts/start-experiment.sh`.
