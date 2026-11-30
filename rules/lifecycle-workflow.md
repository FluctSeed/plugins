---
trigger: always_on
description: Master engineering workflow constitution across setup, brainstorm, new-track, implement, review, status, and revert.
---

# Fluctseed Engineering Workflow

Follow a Spec-Driven and Empirical Engineering lifecycle across seven commands (`setup`, `brainstorm`, `new-track`, `implement`, `review`, `status`, `revert`; `/<cmd>` in Antigravity, `/fluctseed:<cmd>` in Claude Code, `fluctseed:<cmd>` in Codex CLI).

## 1. Lifecycle Routing

| Stage | Command | Mode | Core Action |
| :--- | :--- | :--- | :--- |
| **1. Init** | `setup` | **Phase 1** | Scaffold `<CONDUCTOR_DIR>/` permanent context, `<MODULE_ROOT>/docs/designs/README.md`, and `**/README.md` contracts. |
| **2a. Ideate** | `brainstorm` | **Phase 1** | Open-ended drilling + parallel 7-lens critique (`Mode: BRAINSTORM`) -> `concepts_brief.md` or `Proposed` RFC. |
| **2b. Spec** | `new-track` | **Phase 1** | Draft `spec.md` + `plan.md`, run Stages 5 to 9 zero-context audit -> `design_audit_report.md`. |
| **3. Gate** | **Human Gate** | **Lock** | Developer approves `spec.md` + `plan.md`; `bun scripts/gate-check.ts --approve` locks SHA-256 hashes and `base_sha`. |
| **4. Build** | `implement` | **Phase 2** | Enforce lock (`gate-check.ts --verify`), execute `[ ] -> [~] -> [x]` with `verification.log` + `decisions.tsv`, sync `docs/designs/`. |
| **5. Verify & PR** | `review` | **Phase 2 -> 1** | Run triple audit (`verification.log`, `comment-auditor`, `unslop`, `interrogate`, `drift_report.md`, security) and open PR. |

## 2. Six Architectural Invariants

1. **Two-Phase Autonomy**
   - **Phase 1 (`setup`, `brainstorm`, `new-track`):** Write zero production code. Answer empirical questions via `how`/`why` before asking; escalate architectural trade-offs (`Author Decides Architecture`).
   - **Phase 2 (`implement`, `review`):** Execute reversible tasks and phase checkpoints autonomously (`principle-never-block-on-the-human`). Pause only on explicit `[human-gate]` phase headings, external/irreversible side effects, two unresolved debug cycles, or invariant changes (`spec.md`, `tech-stack.md`, `security-policy.md`).
2. **Semantic Zero-Context Binding**
   - Audit `<TRACK_DIR>/spec.md` (`FeatureRange`, Stages 5 to 8) and `<TRACK_DIR>/plan.md` (`DetailedRange`, Stage 9) with `AuditContext` (except Stage 6 `comprehension`, which receives zero project context).
3. **Behavioral Checks & Real Proof**
   - Prefer caller-observable checks (`Test Behavior, Not Implementation`) and real runtime verification (`Prove It Works` via `bun scripts/capture-verify-log.ts`).
4. **Continuous Drift Elimination**
   - Every `review` verifies code quality, security, and spec/design/contract fidelity (`drift_report.md`).
5. **Direct, Sequential Communication**
   - Ask at most one question per turn; eliminate flattery (`No Glazing`), apologies, and filler (`unslop`).
6. **Monorepo & Four-Tier Document Separation**
   - Discover module `<module_path>/conductor/` alongside optional root `conductor/` (inheriting root `security-policy.md` and `code_styleguides/`). `<MODULE_ROOT>` is the parent of `<CONDUCTOR_DIR>`.
   - Permanent context (`index.md`, `product.md`, `product-guidelines.md`, `tech-stack.md`, `security-policy.md`, `workflow.md`) **never** links `tracks/` or `tracks.md`.
   - Subsystem architecture and cumulative decisions live in `<MODULE_ROOT>/docs/designs/<subsystem>.md` (indexed in `<MODULE_ROOT>/docs/designs/README.md`) and sync at verified checkpoints, `implement` end, and `review` fixes; single-directory interfaces stay in `**/README.md`, keeping `<CONDUCTOR_DIR>/tracks/<id>/` safely deletable.
