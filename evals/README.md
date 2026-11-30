# Fluctseed Skill Evaluation Suite

Following Uber's Agent Skill Evaluation framework, this directory verifies skill triggering, progressive disclosure budgets, execution trajectories, and with-vs-without ablation across three isolated harness surfaces (`claude`, `codex`, `agy`).

## Evaluation Composition (`5 / 80 / 15`)

[cases.json](./cases.json) separates checks into two suites:

1. **Trigger & Boundary Disambiguation (`trigger_cases`, 28 prompts):**
   - **Positive (14):** Clear requests mapped 1:1 across all 7 lifecycle skills.
   - **Negative (6):** General coding or explanatory prompts that must not activate Fluctseed (`expected_skill: null`).
   - **Boundary (8):** Ambiguous prompts testing disambiguation between adjacent pairs (`brainstorm` vs `new-track`, `new-track` vs standalone `review`, `setup` vs `new-track`, `implement` vs `revert`).
2. **Workflow Trajectory Suite (`workflow_cases`, 10 scenarios across Uber's 5 / 80 / 15 mix):**
   - **Golden (5% class):** Deterministic regression scenarios exercising monorepo `AuditContext`, Human Gate locking, and script invariants.
   - **Real Trajectory (80% class):** End-to-end tool-call paths across `setup`, `brainstorm`, `new-track`, `implement`, `review`, `status`, and `revert`.
   - **Edge Cases (15% class):** Post-lock plan tampering, missing prerequisites, and `papercut` friction logging.

## Health Targets

- Target **70% to 90%** strict pass rate on live non-deterministic LLM evals so regressions remain detectable without overfitting test phrasing to brittle exact strings.
- Require **100%** pass rate in deterministic CI (`bun scripts/lint-skills.ts`, `bun test`, `bun scripts/eval-skills.ts --mode dry-run`).

## Commands

Run deterministic CI validation (no network or LLM calls):

```bash
bun scripts/eval-skills.ts --mode dry-run
```

Run clean-room live trajectory evaluation (and paired with-vs-without ablation) or live trigger disambiguation (comma-separated `--filter` supported):

```bash
bun scripts/eval-skills.ts --mode live --harness claude --ablation
bun scripts/eval-skills.ts --mode live-triggers --harness <claude|agy>
bun scripts/eval-skills.ts --mode live --harness codex --filter wf-real-status-dashboard
bun scripts/eval-skills.ts --mode live --harness agy
```

Results are written to `evals/results/<timestamp>.json` (gitignored).
