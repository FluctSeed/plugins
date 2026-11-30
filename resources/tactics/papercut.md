---
name: papercut
description: Record and aggregate skill, instruction, or script friction encountered during live agent runs without blocking the primary task.
---

# Papercut Friction Logging

Log repeatable workflow friction as soon as it occurs so future skill revisions fix root causes from observed failure logs rather than memory.

## When to Log

Log a papercut (and keep executing the main task unless blocked by an invariant) when:
- A plugin script exits with an unexpected CLI or path error,
- Two loaded instructions contradict each other on a gate or schema detail, or
- A missing flag, unclear trigger, or broken template forces manual recovery.

## Two-Tier Storage Boundary

Keep target Git repositories free of plugin-owned dot-directories:
- **Track-scoped workflow friction (inside an active track where `<TRACK_DIR>/decisions.tsv` exists):** Record the friction row in the single canonical `<TRACK_DIR>/decisions.tsv` via `scripts/log.sh` with `phase="papercut"` (`resources/tactics/show-me-your-work.md`).
- **Cross-session or pre-track plugin/script friction:** Append via `log-papercut.ts` into user-local state (`${FLUCTSEED_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/fluctseed}/papercuts.tsv`). Never create `.fluctseed/` inside user repositories.

## Cross-Session Logging Command

```bash
bun "${PLUGIN_ROOT}/scripts/log-papercut.ts" \
  --skill "<skill-name>" \
  --stage "<step-or-phase>" \
  --severity "<low|medium|high>" \
  --attempted "<command or instruction followed>" \
  --expected "<expected outcome>" \
  --actual "<observed error or ambiguity>"
```

Entries append to user-local state (`papercuts.tsv`) with the active plugin version stamped from `plugin.json`. Never fabricate entries or commit private prompt text.

## Aggregation & Feedback Loop

Inspect accumulated user-local friction before retrospective rule updates (`resources/tactics/reflect.md`) or `status` summaries:

```bash
bun "${PLUGIN_ROOT}/scripts/log-papercut.ts" --summary
```
