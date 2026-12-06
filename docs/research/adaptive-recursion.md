# Adaptive recursion: optional research execution backend

Status: design only. No runtime changes, dependency additions, new browser permissions, or claims of measured improvement.

Sources: [Fractal](https://github.com/plasma-ai/fractal), [Frontier Lab matched-budget recursion pilot](https://github.com/Svyable/frontier-lab/pull/39), existing Svenbot model-lab benchmark.

## First principles

The simplest execution hierarchy is not a hierarchy. Route exact symbolic tasks to local deterministic tools, ordinary questions to a single local model, and only demonstrably separable difficult objectives to bounded delegation. Recursion must earn its complexity. Neither local inference nor independent git worktrees constitutes process isolation.

## Proposed boundary

A future opt-in CLI adapter, not a browser feature, accepts a user-approved objective, explicitly scoped synthetic or project workspace, backend identity, deadline and aggregate resource budget. A host-controlled allocator issues non-escalating child leases; children cannot mint budget, expand workspace scope, acquire new tools, or alter policy. The host validates outputs and cancels the entire isolated process tree. Receipts distinguish tool observations, model assertions, and independently checked results.

Fractal is an external candidate runner, not a trusted policy engine. Its default seeded configurations bypass approvals. Do not run it against personal files, inherited credentials, or a network-enabled trusted host. A native Svenbot local model backend is not demonstrated by upstream support for agent CLIs. Do not substitute a cloud API, pull a model, or install dependencies automatically.

## Alternatives

- Existing single-model and symbolic routes: zero added dependencies and no new execution surface; default.
- Minimal local coordinator: bounded explicit fan-out, fewer components; compare against Fractal before adopting.
- Fractal external runner: useful worktree, lifecycle and delegation primitives, but greater dependency and isolation burden. Keep pinned and opt-in if justified.

## Acceptance gates

1. Frontier Lab demonstrates repeatable gains on matched-budget held-out tasks, then on realistic source-verifiable research tasks.
2. Prove local model compatibility using an explicitly installed model, not an assumed OpenRouter fallback.
3. Demonstrate host-enforced isolation, aggregate accounting, cancellation, no inherited credentials, and fail-closed behavior under attempted policy expansion.
4. Preserve zero-dependency base installation, existing local-only behavior, and Chrome Companion permissions. No remote fallback or automatic downloads.
5. Require an independent verifier and bounded artifact export; test malformed outputs, child failures, cancellation, and budget exhaustion before adding a CLI flag.

If deterministic or single-model execution wins, retain it. If a minimal coordinator wins, do not import Fractal merely to gain a feature label. This note does not authorize execution, installation, spending, or production changes.
