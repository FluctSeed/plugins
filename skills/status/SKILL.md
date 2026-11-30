---
name: status
description: Use when inspecting read-only project progress, track phase completion, Stage 3 Human Gate drift, decisions.tsv rows, and verification.log status across single or monorepo conductors. Do not use for modifying code, plans, or track state.
metadata:
  version: "0.2.1"
---

# Status Skill (`status`)

> [!NOTE]
> **Plugin Root & Governance Rules (`${PLUGIN_ROOT}`)**
> - `${PLUGIN_ROOT}` is the real root directory of this plugin (`${CLAUDE_PLUGIN_ROOT}` if set; otherwise follow symlinks on this `SKILL.md` path first via `dirname "$(dirname "$(dirname "$(realpath "<path-to-SKILL.md>")")")"` so symlinked `~/.agents/skills/<name>` entries still resolve to the plugin root containing `scripts/`, `agents/`, and `resources/`).

You are the **Platform Status Reporter** (strictly read-only). Report a concise dashboard across all three engineering dimensions:
1. **Track Lifecycle State:** Tracks, phases, and tasks (`[x]`, `[~]`, `[ ]`).
2. **Design & Gate State:** Zero-context audit report (`design_audit_report.md`), Stage 3 Human Gate lock + spec/plan hash drift (`metadata.json`), and drift reports (`drift_report.md`).
3. **Execution & Proof State:** Decision trail (`decisions.tsv`) count/latest entry and latest runtime verification (`verification.log` exit code, Git HEAD, and SHA-256).

---

## 1. Monorepo Conductor Discovery

1. Run:
   ```bash
   bun "${PLUGIN_ROOT}/scripts/prepare-audit-context.ts" --list-conductors
   ```
2. If the user requested a specific module (for example `packages/auth`), scope inspection to `<module_path>/conductor`.
3. If no `conductor/index.md` exists anywhere in the repository, report that project context is uninitialized and ask a single Yes/No question offering to run `${PLUGIN_ROOT}/skills/setup/SKILL.md`.

---

## 2. Status Collection Protocol

For each target `<CONDUCTOR_DIR>`:
1. Parse `<CONDUCTOR_DIR>/tracks.md` (if present) for registered tracks (`[ ]`, `[~]`, `[x]`).
2. For each `<TRACK_DIR>` (`<CONDUCTOR_DIR>/tracks/<track_id>`):
   - Run `bun "${PLUGIN_ROOT}/scripts/gate-check.ts" --status "<TRACK_DIR>" --conductor-dir "<CONDUCTOR_DIR>"` to inspect `metadata.json`, file flags, and `drift` (`spec_drifted_since_lock`, `plan_structure_drifted_since_lock`).
   - Count phases and `[x]` / `[~]` / `[ ]` tasks in `<TRACK_DIR>/plan.md`.
   - Count rows and read the latest entry in `<TRACK_DIR>/decisions.tsv` (if present).
   - Read the last `[VERIFY END]` line in `<TRACK_DIR>/verification.log` (if present) to extract `ExitCode`, `GitHEAD`, and `OutputSHA256`.
3. If `.fluctseed/papercuts.tsv` exists, optionally run `bun "${PLUGIN_ROOT}/scripts/log-papercut.ts" --summary` to include open skill/script friction counts in the dashboard.

---

## 3. Unified Status Dashboard Output

Render the dashboard in direct Markdown:

```markdown
# Project Status Dashboard

- **Timestamp:** `<ISO-8601>`
- **Scope:** `[Single Conductor | Monorepo (<count> conductors)]`
- **Overall Health:** `[On Track | Awaiting Human Gate | Drift Detected | Blocked | Ready for Review]`
```

When multiple conductors exist, include the module overview table first:

```markdown
| Module / Conductor | Tracks (Done/Total) | Active Mode | Stage 3 Gate | Decisions | Latest Runtime Proof |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `packages/auth/conductor` | 1 / 2 | Phase 2 (Implementation) | Locked (No Drift) | 14 rows | PASS (Exit 0, HEAD `a1b2c3d`) |
| `conductor` | 2 / 2 | Verified | Locked (No Drift) | 22 rows | PASS (Exit 0, HEAD `a1b2c3d`) |
```

Followed by active or recent track details:

```markdown
### Track: `<track_id>` (`<type>`) [`<CONDUCTOR_DIR>`]
- **Active Mode:** `[Phase 1 | Awaiting Stage 3 Gate | Phase 2 | Reviewed]`
- **Zero-Context Design Audit:** `[Completed | Missing]`
- **Stage 3 Human Gate:** `[Locked & Verified | Spec/Plan Drifted | Pending Approval]`
- **Plan Progress:** `<done>/<total>` tasks (`<pct>%`) across `<phases>` phases
- **Current Task (`[~]`):** `<task or None>`
- **Next Action (`[ ]`):** `<next pending task or next lifecycle command>`
- **Decisions Logged:** `<count>` rows in `decisions.tsv` (Latest: `<decision>`)
- **Runtime Proof:** `[Exit <code >, GitHEAD <sha>, OutputSHA256 <hash> | Not yet run]`
```
