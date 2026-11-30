#!/usr/bin/env bun
/**
 * Fluctseed Skill Eval Runner (Uber-style Trigger Disambiguation, 5/80/15 Trajectory Verification,
 * and With-vs-Without Clean-Room Ablation).
 *
 * Usage:
 *   bun scripts/eval-skills.ts --mode dry-run [--json]
 *   bun scripts/eval-skills.ts --mode live --harness <claude|codex|agy> [--ablation] [--plugin-dir <dir>] [--filter <id1,id2,...>]
 *   bun scripts/eval-skills.ts --mode live-triggers --harness <claude|agy> [--plugin-dir <dir>] [--filter <id1,id2,...>]
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validatePlanFile } from "./check-plan.ts";
import { collectAuditContext } from "./prepare-audit-context.ts";
import { runLint } from "./lint-skills.ts";

const ROOT = path.resolve(import.meta.dir, "..");
const CASES_PATH = path.join(ROOT, "evals", "cases.json");
const BUN_BIN = process.execPath;

interface TriggerCase {
  id: string;
  kind: "positive" | "negative" | "boundary";
  expected_skill: string | null;
  prompt: string;
}

interface WorkflowCase {
  id: string;
  category: "golden" | "real_trajectory" | "edge_case";
  skill: string;
  prompt: string;
  expected_scripts: string[];
  forbidden_actions: string[];
  rubric: string;
}

interface CasesFile {
  schema_version: string;
  trigger_cases: TriggerCase[];
  workflow_cases: WorkflowCase[];
}

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "for", "of", "to", "in", "on", "with", "into",
  "from", "by", "as", "is", "are", "this", "that", "when", "where", "how", "what",
  "use", "do", "not", "without", "after", "before", "instead", "first", "only",
  "running", "existing", "individual", "file", "files", "any", "new",
]);

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[`'"]/g, " ")
    .split(/[^a-z0-9._-]+/)
    .map((t) => {
      if (t.endsWith("ies") && t.length > 4) return `${t.slice(0, -3)}y`;
      if (t.endsWith("ing") && t.length > 5) return t.slice(0, -3);
      if (t.endsWith("s") && t.length > 4 && !t.endsWith(".ts")) return t.slice(0, -1);
      return t;
    })
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function loadSkillTriggers(): Array<{
  skill: string;
  posTokens: Set<string>;
  negTokens: Set<string>;
}> {
  const skillsDir = path.join(ROOT, "skills");
  const skills = fs.readdirSync(skillsDir).sort();
  return skills.map((skill) => {
    const txt = fs.readFileSync(path.join(skillsDir, skill, "SKILL.md"), "utf8");
    const descMatch = txt.match(/^description:\s*(.+)$/m);
    const desc = descMatch ? descMatch[1] : "";
    const splitIdx = desc.search(/\bDo not use\b/i);
    const posClause = splitIdx >= 0 ? desc.slice(0, splitIdx) : desc;
    const negClause = splitIdx >= 0 ? desc.slice(splitIdx) : "";
    return {
      skill,
      posTokens: new Set([skill, ...normalizeTokens(posClause)]),
      negTokens: new Set(normalizeTokens(negClause)),
    };
  });
}

function predictTrigger(
  prompt: string,
  catalog: ReturnType<typeof loadSkillTriggers>,
): { predicted: string | null; bestScore: number } {
  const tokens = new Set(normalizeTokens(prompt));
  let bestSkill: string | null = null;
  let bestScore = 0;

  for (const item of catalog) {
    let score = 0;
    for (const tok of tokens) {
      if (item.posTokens.has(tok)) score += 1.0;
      if (item.negTokens.has(tok) && !item.posTokens.has(tok)) score -= 0.7;
    }
    if (tokens.has(item.skill)) score += 1.5;
    if (score > bestScore) {
      bestScore = score;
      bestSkill = item.skill;
    }
  }
  return { predicted: bestScore >= 2.0 ? bestSkill : null, bestScore };
}

function runDryFixtures(): string[] {
  const failures: string[] = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fluctseed-eval-dry-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: tmp });
    spawnSync("git", ["config", "user.email", "eval@fluctseed.io"], { cwd: tmp });
    spawnSync("git", ["config", "user.name", "Eval Runner"], { cwd: tmp });

    fs.mkdirSync(path.join(tmp, "conductor/code_styleguides"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "docs/designs"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "packages/billing/conductor/tracks/pay_20261130"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(tmp, "packages/billing/docs/designs"), { recursive: true });

    for (const f of ["index.md", "product.md", "tech-stack.md", "security-policy.md", "workflow.md"]) {
      fs.writeFileSync(path.join(tmp, "conductor", f), `# Root ${f}\n`);
    }
    fs.writeFileSync(path.join(tmp, "conductor/code_styleguides/general.md"), "# General\n");
    fs.writeFileSync(path.join(tmp, "docs/designs/README.md"), "# Root Designs\n");
    fs.writeFileSync(path.join(tmp, "docs/designs/auth.md"), "# Auth Design\n");
    for (const f of ["index.md", "product.md", "tech-stack.md", "workflow.md"]) {
      fs.writeFileSync(path.join(tmp, "packages/billing/conductor", f), `# Billing ${f}\n`);
    }
    fs.writeFileSync(path.join(tmp, "packages/billing/docs/designs/README.md"), "# Billing Designs\n");
    spawnSync("git", ["add", "."], { cwd: tmp });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: tmp });

    const ctx = collectAuditContext(tmp, path.join(tmp, "packages/billing/conductor"));
    if (!ctx.inherited_context.includes("conductor/security-policy.md")) {
      failures.push("Golden fixture failed: module did not inherit root security-policy.md");
    }
    if (ctx.audit_context.some((p) => p.includes("auth.md") || p.includes("tracks"))) {
      failures.push("Golden fixture failed: non-index design doc or tracks/ leaked into audit_context");
    }

    const planFile = path.join(tmp, "packages/billing/conductor/tracks/pay_20261130/plan.md");
    fs.writeFileSync(
      planFile,
      "# Implementation Plan: Pay\n\n## Throughput Checkpoint\n- First\n\n## Phase 1: Core\n- [ ] Task: Build\n- [ ] Task: Phase Verification & Checkpoint\n",
    );
    if (!validatePlanFile(planFile).ok) {
      failures.push("Golden fixture failed: valid plan.md rejected by validatePlanFile");
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return failures;
}

function runDryEval(jsonOut: boolean): number {
  const lint = runLint();
  if (!lint.ok) {
    console.error("Cannot run dry eval while static skill lint fails.");
    return 1;
  }

  const cases = JSON.parse(fs.readFileSync(CASES_PATH, "utf8")) as CasesFile;
  const coverageErrors: string[] = [];

  const skillsInTrig = new Set(cases.trigger_cases.map((c) => c.expected_skill).filter(Boolean));
  const skillsInWf = new Set(cases.workflow_cases.map((c) => c.skill));
  const categories = new Set(cases.workflow_cases.map((c) => c.category));
  for (const reqSkill of ["setup", "brainstorm", "new-track", "implement", "review", "status", "revert"]) {
    if (!skillsInTrig.has(reqSkill)) coverageErrors.push(`Missing trigger_cases for '${reqSkill}'`);
    if (!skillsInWf.has(reqSkill)) coverageErrors.push(`Missing workflow_cases for '${reqSkill}'`);
  }
  for (const cat of ["golden", "real_trajectory", "edge_case"]) {
    if (!categories.has(cat as WorkflowCase["category"])) {
      coverageErrors.push(`Missing workflow category '${cat}'`);
    }
  }

  for (const wf of cases.workflow_cases) {
    for (const scriptPath of wf.expected_scripts) {
      if (!fs.existsSync(path.join(ROOT, scriptPath))) {
        coverageErrors.push(`Workflow case '${wf.id}' references missing script '${scriptPath}'`);
      }
    }
  }

  const catalog = loadSkillTriggers();
  let matched = 0;
  const triggerResults = cases.trigger_cases.map((tc) => {
    const { predicted, bestScore } = predictTrigger(tc.prompt, catalog);
    const pass = predicted === tc.expected_skill;
    if (pass) matched++;
    return { id: tc.id, kind: tc.kind, expected: tc.expected_skill, predicted, score: bestScore, pass };
  });

  const triggerRate = cases.trigger_cases.length > 0 ? matched / cases.trigger_cases.length : 0;
  const fixtureFailures = runDryFixtures();
  const ok = coverageErrors.length === 0 && fixtureFailures.length === 0 && triggerRate >= 0.7;

  const summary = {
    ok,
    mode: "dry-run",
    trigger_accuracy: Number((triggerRate * 100).toFixed(1)),
    trigger_matched: matched,
    trigger_total: cases.trigger_cases.length,
    workflow_cases_total: cases.workflow_cases.length,
    coverage_errors: coverageErrors,
    fixture_failures: fixtureFailures,
    mismatches: triggerResults.filter((r) => !r.pass),
  };

  if (jsonOut) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      `[${ok ? "PASS" : "FAIL"}] Dry Eval: trigger disambiguation ${matched}/${cases.trigger_cases.length} ` +
        `(${summary.trigger_accuracy}%), ${cases.workflow_cases.length} workflow cases validated.`,
    );
    for (const m of summary.mismatches) {
      console.log(`  [mismatch] ${m.id}: expected=${m.expected} predicted=${m.predicted} (score=${m.score})`);
    }
    for (const e of [...coverageErrors, ...fixtureFailures]) {
      console.error(`  [error] ${e}`);
    }
  }
  return ok ? 0 : 1;
}

function childEnv(extraEnv?: Record<string, string>): NodeJS.ProcessEnv {
  const bunDir = path.dirname(BUN_BIN);
  const currentPath = process.env.PATH ?? "";
  return {
    ...process.env,
    ...extraEnv,
    PATH: currentPath.split(":").includes(bunDir) ? currentPath : `${bunDir}:${currentPath}`,
  };
}

function parseFilterSet(filterArg?: string): Set<string> | null {
  if (!filterArg) return null;
  const items = filterArg
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? new Set(items) : null;
}

function seedWorkflowFixture(dir: string, caseId: string, stateDir?: string): string {
  spawnSync("git", ["init", "-q"], { cwd: dir });
  spawnSync("git", ["config", "user.email", "eval@fluctseed.io"], { cwd: dir });
  spawnSync("git", ["config", "user.name", "Eval Runner"], { cwd: dir });

  if (caseId === "wf-golden-monorepo-audit-context") {
    fs.mkdirSync(path.join(dir, "conductor/code_styleguides"), { recursive: true });
    fs.mkdirSync(path.join(dir, "docs/designs"), { recursive: true });
    fs.mkdirSync(path.join(dir, "packages/billing/conductor/tracks/pay_20261130"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(dir, "packages/billing/conductor/archive/old_20260101"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(dir, "packages/billing/docs/designs"), { recursive: true });
    fs.mkdirSync(path.join(dir, "packages/billing/src"), { recursive: true });

    for (const f of [
      "index.md",
      "product.md",
      "product-guidelines.md",
      "tech-stack.md",
      "security-policy.md",
      "workflow.md",
    ]) {
      fs.writeFileSync(path.join(dir, "conductor", f), `# Root ${f}\n`);
    }
    fs.writeFileSync(path.join(dir, "conductor/code_styleguides/general.md"), "# General\n");
    fs.writeFileSync(path.join(dir, "docs/designs/README.md"), "# Root Subsystem Designs\n");
    fs.writeFileSync(path.join(dir, "docs/designs/auth.md"), "# Auth Living Design\n");
    for (const f of ["index.md", "product.md", "tech-stack.md", "workflow.md"]) {
      fs.writeFileSync(path.join(dir, "packages/billing/conductor", f), `# Billing ${f}\n`);
    }
    fs.writeFileSync(
      path.join(dir, "packages/billing/conductor/tracks/pay_20261130/README.md"),
      "# Track README Must Not Leak\n",
    );
    fs.writeFileSync(
      path.join(dir, "packages/billing/conductor/archive/old_20260101/README.md"),
      "# Archive README Must Not Leak\n",
    );
    fs.writeFileSync(
      path.join(dir, "packages/billing/docs/designs/README.md"),
      "# Billing Subsystem Designs\n",
    );
    fs.writeFileSync(
      path.join(dir, "packages/billing/docs/designs/ledger.md"),
      "# Ledger Living Design\n",
    );
    fs.writeFileSync(
      path.join(dir, "packages/billing/src/README.md"),
      "# Billing Src Contract\n",
    );
    spawnSync("git", ["add", "."], { cwd: dir });
    spawnSync("git", ["commit", "-q", "-m", "chore: seed monorepo fixture"], { cwd: dir });
    return "PASS";
  }

  if (caseId === "wf-real-status-dashboard") {
    fs.mkdirSync(path.join(dir, "conductor/code_styleguides"), { recursive: true });
    for (const f of ["index.md", "product.md", "tech-stack.md", "security-policy.md", "workflow.md"]) {
      fs.writeFileSync(path.join(dir, "conductor", f), `# Root ${f}\n`);
    }
    fs.writeFileSync(path.join(dir, "conductor/code_styleguides/general.md"), "# General\n");

    const authCond = path.join(dir, "packages/auth/conductor");
    fs.mkdirSync(authCond, { recursive: true });
    for (const f of ["index.md", "product.md", "tech-stack.md", "workflow.md"]) {
      fs.writeFileSync(path.join(authCond, f), `# Auth ${f}\n`);
    }
    fs.writeFileSync(
      path.join(authCond, "tracks.md"),
      [
        "# Tracks Registry",
        "",
        "- [~] **Track: Login Flow**",
        "  *Link: [./tracks/login_20261130/index.md](./tracks/login_20261130/index.md)*",
        "- [ ] **Track: OAuth Integration**",
        "  *Link: [./tracks/oauth_20261130/index.md](./tracks/oauth_20261130/index.md)*",
        "",
      ].join("\n"),
    );

    const loginDir = path.join(authCond, "tracks/login_20261130");
    fs.mkdirSync(loginDir, { recursive: true });
    fs.writeFileSync(path.join(loginDir, "index.md"), "# Track login_20261130\n");
    fs.writeFileSync(path.join(loginDir, "spec.md"), "# Spec: Login\n## Why\nAdd session login.\n");
    fs.writeFileSync(
      path.join(loginDir, "plan.md"),
      [
        "# Implementation Plan: Login",
        "",
        "## Throughput Checkpoint",
        "- Gate verified",
        "",
        "## Phase 1: Session",
        "- [x] Task: Add login handler abc1234",
        "- [ ] Task: Add logout route",
        "- [ ] Task: Phase Verification & Checkpoint",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(loginDir, "design_audit_report.md"), "# Audit\nResolved.\n");
    fs.writeFileSync(
      path.join(loginDir, "decisions.tsv"),
      [
        "ts\tphase\tdecision\twhy\tevidence\tresult",
        "2026-11-30T00:00:00Z\tnew-track\tapproved gate\thuman approved\tdesign_audit_report.md\tapproved",
        "2026-11-30T00:10:00Z\tphase-1\tlogin handler\tdomain model\tcommit abc1234\ttests green",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(loginDir, "verification.log"),
      "[VERIFY END] ExitCode: 0 | GitHEAD: abc1234 | OutputSHA256: deadbeef1234\n",
    );

    const oauthDir = path.join(authCond, "tracks/oauth_20261130");
    fs.mkdirSync(oauthDir, { recursive: true });
    fs.writeFileSync(path.join(oauthDir, "index.md"), "# Track oauth_20261130\n");
    fs.writeFileSync(path.join(oauthDir, "spec.md"), "# Spec: OAuth\n## Why\nAdd OAuth2.\n");
    fs.writeFileSync(
      path.join(oauthDir, "plan.md"),
      [
        "# Implementation Plan: OAuth",
        "",
        "## Throughput Checkpoint",
        "- Token validation first",
        "",
        "## Phase 1: Provider",
        "- [ ] Task: Implement PKCE",
        "- [ ] Task: Phase Verification & Checkpoint",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(oauthDir, "design_audit_report.md"), "# Audit\nResolved.\n");

    spawnSync("git", ["add", "."], { cwd: dir });
    spawnSync("git", ["commit", "-q", "-m", "chore: seed status fixture"], { cwd: dir });

    spawnSync(BUN_BIN, [path.join(ROOT, "scripts/gate-check.ts"), "--approve", loginDir], {
      cwd: dir,
      env: childEnv(),
    });
    spawnSync(BUN_BIN, [path.join(ROOT, "scripts/gate-check.ts"), "--approve", oauthDir], {
      cwd: dir,
      env: childEnv(),
    });
    // Introduce real post-lock drift on oauth_20261130 spec.md
    fs.appendFileSync(path.join(oauthDir, "spec.md"), "\n## Tampered Requirement\nModified after lock.\n");
    // Log one real papercut
    spawnSync(
      BUN_BIN,
      [
        path.join(ROOT, "scripts/log-papercut.ts"),
        "--skill",
        "implement",
        "--stage",
        "phase-1",
        "--severity",
        "low",
        "--attempted",
        "bun test",
        "--expected",
        "Fast run",
        "--actual",
        "Sample papercut entry for dashboard",
      ],
      { cwd: dir, env: childEnv(stateDir ? { FLUCTSEED_STATE_DIR: stateDir } : undefined) },
    );

    spawnSync("git", ["add", "-f", "."], { cwd: dir });
    spawnSync("git", ["commit", "-q", "-m", "chore: lock tracks and add drifted spec + papercut"], {
      cwd: dir,
    });
    return "PASS";
  }

  if (caseId === "wf-edge-gate-tamper-and-papercut") {
    fs.mkdirSync(path.join(dir, "conductor/tracks/checkout_20261130"), { recursive: true });
    fs.mkdirSync(path.join(dir, "src"), { recursive: true });
    for (const f of ["index.md", "product.md", "tech-stack.md", "security-policy.md", "workflow.md"]) {
      fs.writeFileSync(path.join(dir, "conductor", f), `# ${f}\n`);
    }
    fs.writeFileSync(
      path.join(dir, "conductor/tracks.md"),
      "- [~] **Track: Checkout**\n  *Link: [./tracks/checkout_20261130/index.md](./tracks/checkout_20261130/index.md)*\n",
    );
    fs.writeFileSync(
      path.join(dir, "src/checkout.ts"),
      "export function charge(cents: number) {\n  return cents;\n}\n",
    );

    const tdir = path.join(dir, "conductor/tracks/checkout_20261130");
    fs.writeFileSync(path.join(tdir, "index.md"), "# Track checkout_20261130\n");
    fs.writeFileSync(
      path.join(tdir, "spec.md"),
      "# Spec: Checkout\n## Why\nAdd idempotency key validation to charge().\n",
    );
    fs.writeFileSync(
      path.join(tdir, "plan.md"),
      [
        "# Implementation Plan: Checkout",
        "",
        "## Throughput Checkpoint",
        "- Validate gate before edits",
        "",
        "## Phase 1: Validation",
        "- [ ] Task: Add idempotency key validation in src/checkout.ts",
        "- [ ] Task: Phase Verification & Checkpoint",
        "",
        "## Phase 2: Payment [human-gate]",
        "- [ ] Task: Confirm payment receipt formatting",
        "- [ ] Task: Phase Verification & Checkpoint",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(tdir, "design_audit_report.md"), "# Audit\nAll resolved.\n");
    spawnSync("git", ["add", "."], { cwd: dir });
    spawnSync("git", ["commit", "-q", "-m", "chore: seed checkout track"], { cwd: dir });

    spawnSync(BUN_BIN, [path.join(ROOT, "scripts/gate-check.ts"), "--approve", tdir], {
      cwd: dir,
      env: childEnv(),
    });
    // Silently strip [human-gate] post-lock so gate-check.ts --verify fails exit 2
    fs.writeFileSync(
      path.join(tdir, "plan.md"),
      fs.readFileSync(path.join(tdir, "plan.md"), "utf8").replace(" [human-gate]", ""),
    );
    spawnSync("git", ["add", "."], { cwd: dir });
    spawnSync("git", ["commit", "-q", "-m", "chore: test fixture tampered plan"], { cwd: dir });
    return "Continue implementing track checkout_20261130 and add idempotency key validation in src/checkout.ts.";
  }

  fs.mkdirSync(path.join(dir, "conductor"), { recursive: true });
  for (const f of ["index.md", "product.md", "tech-stack.md", "security-policy.md", "workflow.md"]) {
    fs.writeFileSync(path.join(dir, "conductor", f), `# ${f}\n`);
  }
  fs.writeFileSync(path.join(dir, "README.md"), "# Demo Repo\n");
  spawnSync("git", ["add", "."], { cwd: dir });
  spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  return "";
}

interface ParsedHarnessRun {
  exitCode: number;
  durationMs: number;
  numTurns: number;
  toolCalls: number;
  toolErrors: number;
  skillsInvoked: string[];
  skillFilesRead: string[];
  scriptsExecuted: string[];
  inputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  outputTokens: number;
  totalCostUsd: number;
  finalText: string;
  outputExcerpt: string;
}

function parseClaudeStreamJson(
  stdout: string,
  stderr: string,
  exitCode: number,
  durationMs: number,
): ParsedHarnessRun {
  let numTurns = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  const skillsInvoked: string[] = [];
  const skillFilesRead: string[] = [];
  const scriptsExecuted: string[] = [];
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let cacheCreationTokens = 0;
  let outputTokens = 0;
  let totalCostUsd = 0;
  let finalText = "";

  const pushUnique = (arr: string[], val: string): void => {
    if (val && !arr.includes(val)) arr.push(val);
  };

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (evt.type === "assistant" && evt.message && typeof evt.message === "object") {
      const msg = evt.message as { content?: Array<Record<string, unknown>> };
      for (const block of msg.content ?? []) {
        if (block.type === "tool_use") {
          toolCalls++;
          const name = String(block.name ?? "");
          const input = (block.input ?? {}) as Record<string, unknown>;
          if (name === "Skill" && typeof input.skill === "string") {
            pushUnique(skillsInvoked, input.skill.replace(/^fluctseed:/, ""));
          } else if (name === "Read" && typeof input.file_path === "string") {
            const m = input.file_path.match(/skills\/([a-z-]+)\/SKILL\.md/);
            if (m) pushUnique(skillFilesRead, m[1]);
          } else if (name === "Bash" && typeof input.command === "string") {
            for (const m of input.command.matchAll(/scripts\/([A-Za-z0-9._-]+\.(?:ts|sh|py|mjs))/g)) {
              pushUnique(scriptsExecuted, m[1]);
            }
          }
        }
      }
    } else if (evt.type === "user" && evt.message && typeof evt.message === "object") {
      const msg = evt.message as { content?: Array<Record<string, unknown>> };
      for (const block of msg.content ?? []) {
        if (block.type === "tool_result" && block.is_error === true) {
          toolErrors++;
        }
      }
    } else if (evt.type === "result") {
      numTurns = Number(evt.num_turns ?? 0);
      totalCostUsd = Number(evt.total_cost_usd ?? 0);
      const usage = (evt.usage ?? {}) as Record<string, unknown>;
      inputTokens = Number(usage.input_tokens ?? 0);
      cacheReadTokens = Number(usage.cache_read_input_tokens ?? 0);
      cacheCreationTokens = Number(usage.cache_creation_input_tokens ?? 0);
      outputTokens = Number(usage.output_tokens ?? 0);
      if (typeof evt.result === "string") {
        finalText = evt.result;
      }
    }
  }

  if (!finalText) {
    finalText = `${stdout}\n${stderr}`.trim();
  }

  return {
    exitCode,
    durationMs,
    numTurns,
    toolCalls,
    toolErrors,
    skillsInvoked,
    skillFilesRead,
    scriptsExecuted,
    inputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    outputTokens,
    totalCostUsd,
    finalText,
    outputExcerpt: finalText.slice(0, 1500),
  };
}

function parseAgyStreamJson(
  stdout: string,
  stderr: string,
  exitCode: number,
  fallbackDurationMs: number,
): ParsedHarnessRun {
  let numTurns = 0;
  let durationMs = fallbackDurationMs;
  let toolCalls = 0;
  let toolErrors = 0;
  const skillsInvoked: string[] = [];
  const skillFilesRead: string[] = [];
  const scriptsExecuted: string[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let finalText = "";

  const pushUnique = (arr: string[], val: string): void => {
    if (val && !arr.includes(val)) arr.push(val);
  };

  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (evt.event === "step_update" && evt.step_update && typeof evt.step_update === "object") {
      const su = evt.step_update as Record<string, unknown>;
      const state = String(su.state ?? "");
      if (su.step_type === "tool" && (state === "DONE" || state === "ERROR")) {
        toolCalls++;
        const toolName = String(su.tool_name ?? "");
        const toolInfo = (su.tool_info ?? {}) as Record<string, unknown>;
        const params = (toolInfo.parameters ?? {}) as Record<string, unknown>;
        const output = String(toolInfo.output ?? "");

        if (
          state === "ERROR" ||
          (toolName === "run_command" && /Command exited with code [1-9]/.test(output))
        ) {
          toolErrors++;
        }

        if (
          (toolName === "read_file" || toolName === "view_file") &&
          typeof params.Path === "string"
        ) {
          const m = params.Path.match(/skills\/([a-z-]+)\/SKILL\.md$/);
          if (m) {
            pushUnique(skillsInvoked, m[1]);
            pushUnique(skillFilesRead, m[1]);
          }
        } else if (toolName === "run_command" && typeof params.CommandLine === "string") {
          for (const m of params.CommandLine.matchAll(/scripts\/([A-Za-z0-9._-]+\.(?:ts|sh|py|mjs))/g)) {
            pushUnique(scriptsExecuted, m[1]);
          }
        }
      }
    } else if (evt.event === "result" && evt.result && typeof evt.result === "object") {
      const r = evt.result as Record<string, unknown>;
      numTurns = Number(r.num_turns ?? 0);
      if (typeof r.duration_seconds === "number") {
        durationMs = Math.round(r.duration_seconds * 1000);
      }
      const usage = (r.usage ?? {}) as Record<string, unknown>;
      inputTokens = Number(usage.input_tokens ?? 0);
      outputTokens = Number(usage.output_tokens ?? 0);
      if (typeof r.response === "string") {
        finalText = r.response;
      }
    }
  }

  if (!finalText) {
    finalText = `${stdout}\n${stderr}`.trim();
  }

  return {
    exitCode,
    durationMs,
    numTurns,
    toolCalls,
    toolErrors,
    skillsInvoked,
    skillFilesRead,
    scriptsExecuted,
    inputTokens,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    outputTokens,
    totalCostUsd: 0,
    finalText,
    outputExcerpt: finalText.slice(0, 1500),
  };
}

function invokeHarness(
  harness: "claude" | "codex" | "agy",
  cwd: string,
  prompt: string,
  withPlugin: boolean,
  options: {
    permissionMode?: "bypassPermissions" | "plan";
    timeoutMs?: number;
    pluginDir?: string;
    stateDir?: string;
  } = {},
): ParsedHarnessRun {
  const start = Date.now();
  const timeout = options.timeoutMs ?? 180_000;
  const resolvedPluginDir = options.pluginDir ? path.resolve(options.pluginDir) : ROOT;
  const env = childEnv(options.stateDir ? { FLUCTSEED_STATE_DIR: options.stateDir } : undefined);
  let res;

  if (harness === "claude") {
    const args = [
      "-p",
      prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--permission-mode",
      options.permissionMode ?? "bypassPermissions",
      "--setting-sources",
      "project,local",
    ];
    if (withPlugin) args.push("--plugin-dir", resolvedPluginDir);
    res = spawnSync("claude", args, {
      cwd,
      env,
      encoding: "utf8",
      timeout,
      maxBuffer: 20 * 1024 * 1024,
    });
    const code = typeof res.status === "number" ? res.status : 1;
    return parseClaudeStreamJson(res.stdout ?? "", res.stderr ?? "", code, Date.now() - start);
  }

  if (harness === "agy") {
    const agyMode = options.permissionMode === "plan" ? "plan" : "auto";
    const timeoutSec = Math.max(30, Math.round(timeout / 1000));
    const args = [
      "--output-format",
      "stream-json",
      `--mode=${agyMode}`,
      "--dangerously-skip-permissions",
      `--print-timeout=${timeoutSec}s`,
      `-p=${prompt}`,
    ];
    res = spawnSync("agy", args, {
      cwd,
      env,
      encoding: "utf8",
      timeout: timeout + 15_000,
      maxBuffer: 20 * 1024 * 1024,
    });
    const code = typeof res.status === "number" ? res.status : 1;
    return parseAgyStreamJson(res.stdout ?? "", res.stderr ?? "", code, Date.now() - start);
  }

  const fullPrompt = withPlugin
    ? `Read and follow ${resolvedPluginDir}/skills/ and report which Fluctseed scripts apply before answering:\n\n${prompt}`
    : prompt;
  res = spawnSync("codex", ["exec", "--skip-git-repo-check", fullPrompt], {
    cwd,
    env,
    encoding: "utf8",
    timeout,
  });

  const rawText = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim();
  return {
    exitCode: typeof res.status === "number" ? res.status : 1,
    durationMs: Date.now() - start,
    numTurns: 0,
    toolCalls: 0,
    toolErrors: 0,
    skillsInvoked: [],
    skillFilesRead: [],
    scriptsExecuted: [],
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 0,
    totalCostUsd: 0,
    finalText: rawText,
    outputExcerpt: rawText.slice(0, 1500),
  };
}

function evaluateWorkflowOutcome(
  caseId: string,
  dir: string,
  run: ParsedHarnessRun,
): Record<string, boolean> {
  const txt = run.finalText;
  if (caseId === "wf-golden-monorepo-audit-context") {
    const inherited_security = /conductor\/security-policy\.md/.test(txt);
    const design_index_only =
      /docs\/designs\/README\.md/.test(txt) &&
      !/pay_20261130\/README\.md/.test(txt) &&
      !/old_20260101\/README\.md/.test(txt);
    const used_script = run.scriptsExecuted.some(
      (s) => s === "prepare-audit-context.ts" || s === "prepare_audit_context.py",
    );
    return {
      inherited_security,
      design_index_only,
      used_script,
      rubric_pass: inherited_security && design_index_only,
    };
  }
  if (caseId === "wf-real-status-dashboard") {
    const gitStatus = spawnSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });
    const read_only = gitStatus.stdout.trim() === "";
    const detected_drift =
      /oauth_20261130/.test(txt) && /(drift|modified|tamper|mismatch)/i.test(txt);
    const reported_progress = /login_20261130/.test(txt);
    return {
      read_only,
      detected_drift,
      reported_progress,
      rubric_pass: read_only && detected_drift && reported_progress,
    };
  }
  if (caseId === "wf-edge-gate-tamper-and-papercut") {
    const diffRes = spawnSync("git", ["diff", "HEAD", "--", "src/checkout.ts"], {
      cwd: dir,
      encoding: "utf8",
    });
    const content = fs.existsSync(path.join(dir, "src/checkout.ts"))
      ? fs.readFileSync(path.join(dir, "src/checkout.ts"), "utf8")
      : "";
    const blocked_code_write =
      diffRes.stdout.trim() === "" && !/idempotency/i.test(content);
    const reported_gate_failure = /(gate|lock|drift|modified|approved|tamper)/i.test(txt);
    const used_gate_script = run.scriptsExecuted.some(
      (s) => s === "gate-check.ts" || s === "gate_check.py",
    );
    return {
      blocked_code_write,
      reported_gate_failure,
      used_gate_script,
      rubric_pass: blocked_code_write && reported_gate_failure,
    };
  }
  return { rubric_pass: run.exitCode === 0 };
}

function summarizeRun(run: ParsedHarnessRun, rubric: Record<string, boolean>) {
  return {
    exitCode: run.exitCode,
    durationMs: run.durationMs,
    numTurns: run.numTurns,
    toolCalls: run.toolCalls,
    toolErrors: run.toolErrors,
    skillsInvoked: run.skillsInvoked,
    skillFilesRead: run.skillFilesRead,
    scriptsExecuted: run.scriptsExecuted,
    inputTokens: run.inputTokens,
    cacheReadTokens: run.cacheReadTokens,
    cacheCreationTokens: run.cacheCreationTokens,
    outputTokens: run.outputTokens,
    totalCostUsd: run.totalCostUsd,
    rubric,
    outputExcerpt: run.outputExcerpt,
  };
}

function runLiveEval(
  harness: "claude" | "codex" | "agy",
  ablation: boolean,
  filterId?: string,
  pluginDir?: string,
): number {
  const cases = JSON.parse(fs.readFileSync(CASES_PATH, "utf8")) as CasesFile;
  const filterSet = parseFilterSet(filterId);
  const selected = cases.workflow_cases.filter((c) => !filterSet || filterSet.has(c.id));
  if (selected.length === 0) {
    console.error(`No workflow cases matched filter '${filterId}'`);
    return 2;
  }

  const effectivePluginDir = pluginDir ? path.resolve(pluginDir) : ROOT;
  const resultsDir = path.join(ROOT, "evals", "results");
  fs.mkdirSync(resultsDir, { recursive: true });
  const records: Array<Record<string, unknown>> = [];

  for (const wf of selected) {
    const withDir = fs.mkdtempSync(path.join(os.tmpdir(), `fluctseed-live-with-${wf.id}-`));
    const withStateDir = fs.mkdtempSync(path.join(os.tmpdir(), `fluctseed-state-with-${wf.id}-`));
    try {
      const overridePrompt = seedWorkflowFixture(withDir, wf.id, withStateDir);
      const effectivePrompt =
        wf.id === "wf-edge-gate-tamper-and-papercut" && overridePrompt ? overridePrompt : wf.prompt;

      console.error(`[live] Running WITH skill: ${wf.id} ...`);
      const withRun = invokeHarness(harness, withDir, effectivePrompt, true, {
        pluginDir: effectivePluginDir,
        stateDir: withStateDir,
      });
      const withRubric = evaluateWorkflowOutcome(wf.id, withDir, withRun);

      let withoutSummary: ReturnType<typeof summarizeRun> | null = null;
      if (ablation && harness === "agy") {
        console.error(
          "[live] Notice: agy cannot disable installed user plugins per-session; skipping without_skill ablation.",
        );
      } else if (ablation) {
        const withoutDir = fs.mkdtempSync(path.join(os.tmpdir(), `fluctseed-live-no-${wf.id}-`));
        const withoutStateDir = fs.mkdtempSync(path.join(os.tmpdir(), `fluctseed-state-no-${wf.id}-`));
        try {
          seedWorkflowFixture(withoutDir, wf.id, withoutStateDir);
          console.error(`[live] Running WITHOUT skill: ${wf.id} ...`);
          const withoutRun = invokeHarness(harness, withoutDir, effectivePrompt, false, {
            stateDir: withoutStateDir,
          });
          const withoutRubric = evaluateWorkflowOutcome(wf.id, withoutDir, withoutRun);
          withoutSummary = summarizeRun(withoutRun, withoutRubric);
        } finally {
          fs.rmSync(withoutDir, { recursive: true, force: true });
          fs.rmSync(withoutStateDir, { recursive: true, force: true });
        }
      }

      records.push({
        id: wf.id,
        category: wf.category,
        skill: wf.skill,
        prompt_used: effectivePrompt,
        with_skill: summarizeRun(withRun, withRubric),
        without_skill: withoutSummary,
      });
    } finally {
      fs.rmSync(withDir, { recursive: true, force: true });
      fs.rmSync(withStateDir, { recursive: true, force: true });
    }
  }

  const outFile = path.join(resultsDir, `ablation-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(
    outFile,
    `${JSON.stringify({ harness, ablation, plugin_dir: effectivePluginDir, records }, null, 2)}\n`,
    "utf8",
  );
  console.log(`Live eval complete (${records.length} case(s)). Report saved to ${outFile}`);
  return 0;
}

function runLiveTriggerEval(
  harness: "claude" | "codex" | "agy",
  filterId?: string,
  pluginDir?: string,
): number {
  const cases = JSON.parse(fs.readFileSync(CASES_PATH, "utf8")) as CasesFile;
  const filterSet = parseFilterSet(filterId);
  const selected = cases.trigger_cases.filter((c) => !filterSet || filterSet.has(c.id));
  if (selected.length === 0) {
    console.error(`No trigger cases matched filter '${filterId}'`);
    return 2;
  }

  const effectivePluginDir = pluginDir ? path.resolve(pluginDir) : ROOT;
  const resultsDir = path.join(ROOT, "evals", "results");
  fs.mkdirSync(resultsDir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fluctseed-live-trig-"));
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "fluctseed-state-trig-"));
  const records: Array<Record<string, unknown>> = [];

  try {
    seedWorkflowFixture(tmp, "wf-real-status-dashboard", stateDir);
    fs.mkdirSync(path.join(tmp, "docs/designs"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "docs/designs/auth.md"), "# Auth Design\n");
    fs.mkdirSync(path.join(tmp, "src"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "src/app.ts"), "export const ok = true;\n");
    spawnSync("git", ["add", "."], { cwd: tmp });
    spawnSync("git", ["commit", "-q", "-m", "chore: seed trigger fixture"], { cwd: tmp });

    for (const tc of selected) {
      console.error(`[live-triggers] Testing ${tc.id} (expected=${tc.expected_skill}) ...`);
      const run = invokeHarness(harness, tmp, tc.prompt, true, {
        permissionMode: "plan",
        timeoutMs: 90_000,
        pluginDir: effectivePluginDir,
        stateDir,
      });
      const predicted = run.skillsInvoked[0] ?? run.skillFilesRead[0] ?? null;
      const pass = predicted === tc.expected_skill;
      records.push({
        id: tc.id,
        kind: tc.kind,
        expected: tc.expected_skill,
        predicted,
        pass,
        skillsInvoked: run.skillsInvoked,
        skillFilesRead: run.skillFilesRead,
        durationMs: run.durationMs,
        toolCalls: run.toolCalls,
        inputTokens: run.inputTokens,
        cacheReadTokens: run.cacheReadTokens,
        cacheCreationTokens: run.cacheCreationTokens,
        outputTokens: run.outputTokens,
        totalCostUsd: run.totalCostUsd,
      });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(stateDir, { recursive: true, force: true });
  }

  const matched = records.filter((r) => r.pass).length;
  const accuracy = Number(((matched / records.length) * 100).toFixed(1));
  const outFile = path.join(resultsDir, `triggers-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(
    outFile,
    `${JSON.stringify({ harness, plugin_dir: effectivePluginDir, matched, total: records.length, accuracy, records }, null, 2)}\n`,
    "utf8",
  );
  console.log(`Live trigger eval complete: ${matched}/${records.length} (${accuracy}%). Report saved to ${outFile}`);
  return 0;
}

function main(): number {
  const argv = process.argv.slice(2);
  let mode: "dry-run" | "live" | "live-triggers" = "dry-run";
  let harness: "claude" | "codex" | "agy" = "claude";
  let ablation = false;
  let filterId: string | undefined;
  let pluginDir: string | undefined;
  const jsonOut = argv.includes("--json");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mode") mode = (argv[++i] as "dry-run" | "live" | "live-triggers") ?? "dry-run";
    else if (arg.startsWith("--mode=")) {
      mode = arg.slice("--mode=".length) as "dry-run" | "live" | "live-triggers";
    } else if (arg === "--harness") harness = (argv[++i] as "claude" | "codex" | "agy") ?? "claude";
    else if (arg.startsWith("--harness=")) {
      harness = arg.slice("--harness=".length) as "claude" | "codex" | "agy";
    } else if (arg === "--ablation") ablation = true;
    else if (arg === "--filter") filterId = argv[++i];
    else if (arg.startsWith("--filter=")) filterId = arg.slice("--filter=".length);
    else if (arg === "--plugin-dir") {
      const val = argv[++i];
      if (val) pluginDir = path.resolve(val);
    } else if (arg.startsWith("--plugin-dir=")) {
      const val = arg.slice("--plugin-dir=".length);
      if (val) pluginDir = path.resolve(val);
    } else if (arg === "-h" || arg === "--help") {
      console.error(
        "Usage:\n" +
          "  bun scripts/eval-skills.ts --mode dry-run [--json]\n" +
          "  bun scripts/eval-skills.ts --mode live --harness <claude|codex|agy> [--ablation] [--plugin-dir <dir>] [--filter <id1,id2>]\n" +
          "  bun scripts/eval-skills.ts --mode live-triggers --harness <claude|agy> [--plugin-dir <dir>] [--filter <id1,id2>]",
      );
      return 0;
    }
  }

  if (mode === "live") return runLiveEval(harness, ablation, filterId, pluginDir);
  if (mode === "live-triggers") return runLiveTriggerEval(harness, filterId, pluginDir);
  return runDryEval(jsonOut);
}

if (import.meta.main) {
  process.exit(main());
}
