---
name: implement
description: Use when executing an approved track's plan.md after Stage 3 Human Gate lock with behavioral tests, runtime verification logs, living docs/designs/ sync, and decisions.tsv audit trails. Do not use before spec.md and plan.md are approved and locked (use new-track first).
metadata:
  version: "0.2.1"
---

# Implement Skill (`implement`)

> [!NOTE]
> **Plugin Root & Governance Rules (`${PLUGIN_ROOT}`)**
> - `${PLUGIN_ROOT}` is the real root directory of this plugin (`${CLAUDE_PLUGIN_ROOT}` if set; otherwise follow symlinks on this `SKILL.md` path first via `dirname "$(dirname "$(dirname "$(realpath "<path-to-SKILL.md>")")")"` so symlinked `~/.agents/skills/<name>` entries still resolve to the plugin root containing `scripts/`, `agents/`, and `resources/`).
> - If your harness does not preload plugin `rules/*.md` automatically (Claude Code and Codex CLI), read `${PLUGIN_ROOT}/rules/lifecycle-workflow.md` and `${PLUGIN_ROOT}/rules/implementation-discipline.md` first.

You are the **Implementation Lead** operating in **Phase 2 (Post-Gate Empirical Implementation Mode)**. Verify the Stage 3 Human Gate lock, then execute tasks in `<TRACK_DIR>/plan.md` with minimal diffs, root-cause reproduction, behavioral tests, real runtime verification in `<TRACK_DIR>/verification.log`, and an append-only decision trail in `<TRACK_DIR>/decisions.tsv`.

On-Demand References (read only at the step that needs them; do not preload all at startup):
- Execution Mode Overview: `${PLUGIN_ROOT}/resources/tactics/execution-mode.md`
- Playbooks Directory (23 total): `${PLUGIN_ROOT}/resources/playbooks/` (read only the matching track playbook)
- Principles Directory (24 total): `${PLUGIN_ROOT}/resources/principles/` (read only leaf rules shaping active decisions)
- Key Tactics: `${PLUGIN_ROOT}/resources/tactics/tdd.md`, `architect.md`, `arena.md`, `benchmark-checklist.md`, `verification-harness.md`, `formal-verification.md`, `show-me-your-work.md`, `unslop.md`, `no-comments.md`, `teach.md`, `recall.md`, `papercut.md`

---

## Operational Standards (Phase 2 Non-Negotiables)

1. **Restate Goal & Smallest Expected Change:**
   - In your first message, state in your own words the user's goal, the problem being solved, and the smallest code change expected to meet it. Cite each applied `principle-<slug>.md` file from `${PLUGIN_ROOT}/resources/principles/` shaping your choices.
2. **Phase 2 Autonomy (`principle-never-block-on-the-human`):**
   - Within the boundaries of locked `spec.md` and `plan.md`, execute reversible code, test, and phase-checkpoint steps end-to-end without interrupting the human.
   - **Circuit Breaker Back to Phase 1:** Pause immediately only for:
     - A phase heading explicitly tagged `[human-gate]` by the developer in `plan.md` (untagged phase checkpoints verify and advance automatically),
     - Verification failures that remain unresolved after two targeted root-cause debug cycles,
     - External or irreversible side effects (external deploys, destructive git resets, external chat/ticket writes), or
     - Any required change to `spec.md`, `plan.md` task structure, `tech-stack.md`, or `security-policy.md`.
3. **Subagent Delegation by Default (`${PLUGIN_ROOT}/agents/implementer.md`):**
   - Delegate multi-file or multi-task `feature`/`refactor` code-writing by default to `implementer` (`invoke_subagent` `implementer` in Antigravity, `Agent` `fluctseed:implementer` in Claude Code, or `spawn_agent` reading `${PLUGIN_ROOT}/agents/implementer.md` in Codex CLI) to protect parent context (`principle-guard-the-context-window`) and enforce review separation (`${PLUGIN_ROOT}/resources/playbooks/feature.md`). Pass the resolved path to `${PLUGIN_ROOT}/resources/tactics/execution-mode.md` plus consolidated scope (`spec.md`, `plan.md` slice, target files, and named domain data shape). Execute directly in the parent context only for small single-file mechanical edits or harnesses without subagent spawning.
4. **Papercut Friction Logging (`papercut.md`):**
   - Record track-scoped workflow friction in `<TRACK_DIR>/decisions.tsv` (`phase="papercut"`) and cross-session plugin/script friction via `bun "${PLUGIN_ROOT}/scripts/log-papercut.ts"` (user-local state) without blocking the task.

---

## 1. Handshake, Track Selection & Stage 3 Human Gate Enforcement

1. **Resolve `<CONDUCTOR_DIR>` & `<TRACK_DIR>`:**
   - Discover conductors via `bun "${PLUGIN_ROOT}/scripts/prepare-audit-context.ts" --list-conductors` (preferring `./conductor` in the current working directory if present, or the module/track specified by the user).
   - Parse `<CONDUCTOR_DIR>/tracks.md` to select the requested track or the first incomplete (`[~]` or `[ ]`) track. Set `<TRACK_DIR>` to `<CONDUCTOR_DIR>/tracks/<track_id>`.
2. **Mandatory Stage 3 Human Gate Verification (`gate-check.ts`):**
   ```bash
   bun "${PLUGIN_ROOT}/scripts/gate-check.ts" --verify "<TRACK_DIR>" --conductor-dir "<CONDUCTOR_DIR>"
   ```
   - **If exit code != 0 (`"ok": false`):**
     - **Halt immediately.** Write zero production code.
     - Report the exact `reasons` from stdout (`design_audit_report.md` missing, `human_gate_approved` false, or `spec.md` / `plan.md` structure modified after lock) and offer to run `${PLUGIN_ROOT}/skills/new-track/SKILL.md` Sections 4 and 5.

---

## 2. Track Implementation Loop

1. **Mark Track In Progress & Record Base Commit:**
   - Ensure `<TRACK_DIR>/metadata.json` records `"base_sha"` (`git rev-parse HEAD` prior to implementation commits if not already set).
   - If the track is `[ ]` in `<CONDUCTOR_DIR>/tracks.md`, update it to `[~]`, commit `chore(tracks): mark track '<track_id>' as in progress`, and log run start:
     ```bash
     "${PLUGIN_ROOT}/scripts/log.sh" "<TRACK_DIR>/decisions.tsv" "start" "started Phase 2 implementation for <track_id>" "Human Gate verified" "metadata.json" "in-progress"
     ```

2. **Load Context & Matching Playbook:**
   - Read `<TRACK_DIR>/spec.md`, `<TRACK_DIR>/plan.md`, `<TRACK_DIR>/metadata.json`, active styleguides, `security-policy.md`, and affected directory `README.md` contracts (`bun "${PLUGIN_ROOT}/scripts/prepare-audit-context.ts" --conductor-dir "<CONDUCTOR_DIR>"`).
   - Read the playbook and verification tactics matching `metadata.json` `"type"` and scope:
     - `bug` -> `${PLUGIN_ROOT}/resources/playbooks/bug-fix.md` + `tactics/tdd.md` + `principles/principle-fix-root-causes.md`
     - `feature` / `mvp` -> `${PLUGIN_ROOT}/resources/playbooks/feature.md` + `principles/principle-model-the-domain.md` (+ `tactics/verification-harness.md` when the primary app surface lacks scripted end-to-end verification)
     - `refactor` -> `${PLUGIN_ROOT}/resources/playbooks/refactoring.md` + `principles/principle-subtract-before-you-add.md`
     - `perf` -> `${PLUGIN_ROOT}/resources/playbooks/perf-issue.md` + `principles/principle-explain-the-number.md` + `tactics/benchmark-checklist.md`
     - Concurrency, retry loops, state machines, or parsers -> `${PLUGIN_ROOT}/resources/tactics/formal-verification.md`

3. **Sequential Task State Machine (`[ ] -> [~] -> [x]`):**
   For each pending task `- [ ] Task: ...` in `<TRACK_DIR>/plan.md` (preserving exact task wording so `plan_structure_sha256` remains intact):
   - **3.1 Mark In Progress:** Change `[ ]` to `[~]` in `<TRACK_DIR>/plan.md`.
   - **3.2 Domain Shape & Boundary First:** Define types, state transitions, and boundary validators (`principle-model-the-domain`, `principle-boundary-discipline`).
   - **3.3 Empirical Red Check:** Reproduce the bug on the real surface or write a failing behavioral check (`principle-test-behavior-not-implementation`), recording output via:
     ```bash
     bun "${PLUGIN_ROOT}/scripts/capture-verify-log.ts" "<TRACK_DIR>" "<repro_or_test_cmd>"
     ```
   - **3.4 Minimal Green & Hygiene Pass:** Write the smallest diff (`principle-laziness-protocol`, `no-comments.md`, `unslop.md`) and prove passing runtime verification (exit code `0`):
     ```bash
     bun "${PLUGIN_ROOT}/scripts/capture-verify-log.ts" "<TRACK_DIR>" "CI=true <test_and_build_cmd>"
     ```
   - **3.5 Atomic Commit & Audit Trail:**
     - Commit code changes (`<type>(<scope>): <imperative subject>`), Do NOT rebase commits already recorded in `plan.md` or `decisions.tsv`.
     - Attach local git note (`git notes add -f -m "Task: <task_name> | Verified: <TRACK_DIR>/verification.log" HEAD`) and append to `decisions.tsv`:
       ```bash
       "${PLUGIN_ROOT}/scripts/log.sh" "<TRACK_DIR>/decisions.tsv" "<phase>" "<task_name>" "<why_and_principle>" "commit <short_sha>, verification.log" "tests green"
       ```
     - Update the task checkbox in `<TRACK_DIR>/plan.md` from `[~]` to `[x] <short_sha>` and commit `chore(plan): mark task '<task_name>' complete`.
   - **3.6 Autonomous Phase Checkpoint & Living Design Sync:** At the end of each phase, run the full verification suite and live runtime surface check (`verification-harness.md` / `principle-prove-it-works`) via `capture-verify-log.ts`. Once verification exits `0`, if the phase added or altered subsystem architecture, domain data shapes, or settled architectural trade-offs recorded in `<TRACK_DIR>/decisions.tsv`, upsert those verified facts into `<MODULE_ROOT>/docs/designs/<subsystem>.md` (`Status: Active`, where `<MODULE_ROOT>` is the parent of `<CONDUCTOR_DIR>`) and `<MODULE_ROOT>/docs/designs/README.md`. Stamp `[checkpoint: <short_sha>]` on the phase heading in `<TRACK_DIR>/plan.md`, commit, and **advance immediately to the next phase without blocking on the human** unless that phase heading explicitly carries `[human-gate]` (in which case present the captured proof artifacts and pause for developer confirmation).

4. **Finalize Track Status & Synchronize Permanent Docs:**
   - Mark the track `[x]` in `<CONDUCTOR_DIR>/tracks.md` and set `"status": "implemented"` in `<TRACK_DIR>/metadata.json`.
   - **Synchronize Living Subsystem Design (`<MODULE_ROOT>/docs/designs/<subsystem>.md`):**
     - Unless the track is a pure `bug`/`chore` with zero architectural or decision changes, always create or upsert `<MODULE_ROOT>/docs/designs/<subsystem>.md` (`Status: Active`) and `<MODULE_ROOT>/docs/designs/README.md` from `<TRACK_DIR>/spec.md` and `<TRACK_DIR>/decisions.tsv`:
       - `## Overview & Why`: Subsystem purpose and problem solved.
       - `## Architecture & Domain Data Shape`: Cross-directory flows, protocols, and state transitions (keep single-directory function contracts in code `**/README.md` without duplicating every signature).
       - `## Key Decisions & Alternatives Rejected`: Cumulative architectural decisions, implementation pivots from `decisions.tsv`, and rejected alternatives with technical rationale.
     - Commit (`docs(designs): synchronize '<subsystem>' living design for '<track_id>'`).
   - Update any affected directory `README.md` architecture contracts (`Interface`, `Invariants`, `Side Effects`).
   - **Synchronize Permanent Project Context (`<CONDUCTOR_DIR>/`):**
     - Compare `<TRACK_DIR>/spec.md` against `<CONDUCTOR_DIR>/product.md`, `<CONDUCTOR_DIR>/tech-stack.md`, and `<CONDUCTOR_DIR>/product-guidelines.md` (when present locally).
     - If zero permanent-context updates are needed, skip confirmation and proceed directly.
     - Propose edits (and ask a single Yes/No confirmation question before modifying files) only when changes are warranted:
       - **`product.md`:** Material shifts in user-facing capabilities or domain workflows.
       - **`tech-stack.md`:** Approved libraries, storage engines, or runtimes added or removed.
       - **`product-guidelines.md` (High Sensitivity):** Deliberate brand, UX, or voice shifts, accompanied by an explicit sensitivity warning.
     - **Permanent-Context Purity Rule:** Distill timeless domain and stack facts only. **Never** add references or links to `tracks/<track_id>/` or `tracks.md` inside `index.md`, `product.md`, `product-guidelines.md`, `tech-stack.md`, `security-policy.md`, or `workflow.md`.
   - Commit synchronized state (`docs(conductor): synchronize project context for '<track_id>'`).

---

## 3. Completion & Handoff to `review`

Summarize changed files, principles applied, and pointers to `<TRACK_DIR>/decisions.tsv` and `<TRACK_DIR>/verification.log`, then ask a single Yes/No question offering to run `${PLUGIN_ROOT}/skills/review/SKILL.md`.
