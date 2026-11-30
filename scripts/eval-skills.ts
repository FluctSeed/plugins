#!/usr/bin/env bun
/**
 * Fluctseed Skill Eval Runner (Uber-style Trigger Disambiguation, 5/80/15 Trajectory Verification,
 * and With-vs-Without Clean-Room Ablation).
 *
 * Usage:
 *   bun scripts/eval-skills.ts --mode dry-run [--json]
 *   bun scripts/eval-skills.ts --mode live --harness <claude|codex|agy> [--ablation] [--filter <id>]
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

function invokeHarness(
  harness: "claude" | "codex" | "agy",
  cwd: string,
  prompt: string,
  withPlugin: boolean,
): { exitCode: number; durationMs: number; output: string } {
  const start = Date.now();
  let res;
  if (harness === "claude") {
    const args = ["-p", prompt, "--output-format", "json"];
    if (withPlugin) args.push("--plugin-dir", ROOT);
    res = spawnSync("claude", args, { cwd, encoding: "utf8", timeout: 120_000 });
  } else if (harness === "codex") {
    const fullPrompt = withPlugin
      ? `Read and follow ${ROOT}/skills/ and report which Fluctseed scripts apply before answering:\n\n${prompt}`
      : prompt;
    res = spawnSync("codex", ["exec", "--skip-git-repo-check", fullPrompt], {
      cwd,
      encoding: "utf8",
      timeout: 120_000,
    });
  } else {
    const args = ["--output-format", "json", `-p=${prompt}`];
    res = spawnSync("agy", args, { cwd, encoding: "utf8", timeout: 120_000 });
  }
  return {
    exitCode: typeof res.status === "number" ? res.status : 1,
    durationMs: Date.now() - start,
    output: `${res.stdout ?? ""}\n${res.stderr ?? ""}`.slice(0, 8000),
  };
}

function runLiveEval(harness: "claude" | "codex" | "agy", ablation: boolean, filterId?: string): number {
  const cases = JSON.parse(fs.readFileSync(CASES_PATH, "utf8")) as CasesFile;
  const selected = cases.workflow_cases.filter((c) => !filterId || c.id === filterId);
  if (selected.length === 0) {
    console.error(`No workflow cases matched filter '${filterId}'`);
    return 2;
  }

  const resultsDir = path.join(ROOT, "evals", "results");
  fs.mkdirSync(resultsDir, { recursive: true });
  const records: unknown[] = [];

  for (const wf of selected) {
    const withDir = fs.mkdtempSync(path.join(os.tmpdir(), `fluctseed-live-with-${wf.id}-`));
    try {
      spawnSync("git", ["init", "-q"], { cwd: withDir });
      const withRun = invokeHarness(harness, withDir, wf.prompt, true);
      let withoutRun: ReturnType<typeof invokeHarness> | null = null;
      if (ablation) {
        const withoutDir = fs.mkdtempSync(path.join(os.tmpdir(), `fluctseed-live-no-${wf.id}-`));
        try {
          spawnSync("git", ["init", "-q"], { cwd: withoutDir });
          withoutRun = invokeHarness(harness, withoutDir, wf.prompt, false);
        } finally {
          fs.rmSync(withoutDir, { recursive: true, force: true });
        }
      }
      records.push({ id: wf.id, category: wf.category, skill: wf.skill, with_skill: withRun, without_skill: withoutRun });
    } finally {
      fs.rmSync(withDir, { recursive: true, force: true });
    }
  }

  const outFile = path.join(resultsDir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(outFile, `${JSON.stringify({ harness, ablation, records }, null, 2)}\n`, "utf8");
  console.log(`Live eval complete (${records.length} case(s)). Report saved to ${outFile}`);
  return 0;
}

function main(): number {
  const argv = process.argv.slice(2);
  let mode: "dry-run" | "live" = "dry-run";
  let harness: "claude" | "codex" | "agy" = "claude";
  let ablation = false;
  let filterId: string | undefined;
  const jsonOut = argv.includes("--json");

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--mode") mode = (argv[++i] as "dry-run" | "live") ?? "dry-run";
    else if (arg.startsWith("--mode=")) mode = arg.slice("--mode=".length) as "dry-run" | "live";
    else if (arg === "--harness") harness = (argv[++i] as "claude" | "codex" | "agy") ?? "claude";
    else if (arg.startsWith("--harness=")) harness = arg.slice("--harness=".length) as "claude" | "codex" | "agy";
    else if (arg === "--ablation") ablation = true;
    else if (arg === "--filter") filterId = argv[++i];
    else if (arg.startsWith("--filter=")) filterId = arg.slice("--filter=".length);
    else if (arg === "-h" || arg === "--help") {
      console.error(
        "Usage:\n  bun scripts/eval-skills.ts --mode dry-run [--json]\n  bun scripts/eval-skills.ts --mode live --harness <claude|codex|agy> [--ablation] [--filter <id>]",
      );
      return 0;
    }
  }

  return mode === "live" ? runLiveEval(harness, ablation, filterId) : runDryEval(jsonOut);
}

if (import.meta.main) {
  process.exit(main());
}
