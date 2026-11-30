import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const BUN = process.execPath;

const tempDirs: string[] = [];

function makeTempRepo(): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fluctseed-test-"));
  tempDirs.push(tmp);
  spawnSync("git", ["init", "-q"], { cwd: tmp });
  spawnSync("git", ["config", "user.email", "test@fluctseed.io"], { cwd: tmp });
  spawnSync("git", ["config", "user.name", "Fluctseed Tester"], { cwd: tmp });
  return tmp;
}

function runScript(
  scriptRel: string,
  args: string[],
  cwd = ROOT,
  extraEnv?: Record<string, string>,
) {
  return spawnSync(BUN, [path.join(ROOT, scriptRel), ...args], {
    cwd,
    env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    encoding: "utf8",
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("prepare-audit-context.ts", () => {
  test("inherits root security/styleguides, includes design_index only, and excludes tracks/ and archive/", () => {
    const repo = makeTempRepo();
    fs.mkdirSync(path.join(repo, "conductor/code_styleguides"), { recursive: true });
    fs.mkdirSync(path.join(repo, "conductor/tracks/root_20261130"), { recursive: true });
    fs.mkdirSync(path.join(repo, "conductor/archive/old_20260101"), { recursive: true });
    fs.mkdirSync(path.join(repo, "docs/designs"), { recursive: true });
    fs.mkdirSync(path.join(repo, "packages/billing/conductor/code_styleguides"), { recursive: true });
    fs.mkdirSync(path.join(repo, "packages/billing/conductor/tracks/pay_20261130"), { recursive: true });
    fs.mkdirSync(path.join(repo, "packages/billing/docs/designs"), { recursive: true });
    fs.mkdirSync(path.join(repo, "packages/billing/src"), { recursive: true });

    for (const f of [
      "index.md",
      "product.md",
      "product-guidelines.md",
      "tech-stack.md",
      "security-policy.md",
      "workflow.md",
    ]) {
      fs.writeFileSync(path.join(repo, "conductor", f), `# Root ${f}\n`);
    }
    fs.writeFileSync(path.join(repo, "conductor/code_styleguides/general.md"), "# Root General\n");
    fs.writeFileSync(path.join(repo, "conductor/code_styleguides/typescript.md"), "# Root TS\n");
    fs.writeFileSync(path.join(repo, "conductor/tracks/root_20261130/README.md"), "# Leak\n");
    fs.writeFileSync(path.join(repo, "conductor/archive/old_20260101/README.md"), "# Leak\n");
    fs.writeFileSync(path.join(repo, "docs/designs/README.md"), "# Root Designs\n");
    fs.writeFileSync(path.join(repo, "docs/designs/auth.md"), "# Auth Living Design\n");
    fs.writeFileSync(path.join(repo, "README.md"), "# Repo Blueprint\n");

    for (const f of ["index.md", "product.md", "tech-stack.md", "workflow.md"]) {
      fs.writeFileSync(path.join(repo, "packages/billing/conductor", f), `# Billing ${f}\n`);
    }
    fs.writeFileSync(
      path.join(repo, "packages/billing/conductor/code_styleguides/typescript.md"),
      "# Billing TS Override\n",
    );
    fs.writeFileSync(path.join(repo, "packages/billing/conductor/tracks/pay_20261130/README.md"), "# Leak\n");
    fs.writeFileSync(path.join(repo, "packages/billing/docs/designs/README.md"), "# Billing Designs\n");
    fs.writeFileSync(path.join(repo, "packages/billing/docs/designs/ledger.md"), "# Ledger Design\n");
    fs.writeFileSync(path.join(repo, "packages/billing/src/README.md"), "# Billing Src Contract\n");

    spawnSync("git", ["add", "."], { cwd: repo });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const modRes = runScript(
      "scripts/prepare-audit-context.ts",
      [],
      path.join(repo, "packages/billing"),
    );
    expect(modRes.status).toBe(0);
    const data = JSON.parse(modRes.stdout);

    expect(data.is_module_conductor).toBe(true);
    expect(data.inherited_context).toContain("conductor/security-policy.md");
    expect(data.inherited_context).toContain("conductor/product-guidelines.md");
    expect(data.styleguides).toEqual([
      "conductor/code_styleguides/general.md",
      "packages/billing/conductor/code_styleguides/typescript.md",
    ]);
    expect(data.design_index).toEqual([
      "packages/billing/docs/designs/README.md",
      "docs/designs/README.md",
    ]);
    expect(data.architecture_contracts).not.toContain("packages/billing/docs/designs/README.md");
    for (const item of data.audit_context as string[]) {
      expect(item.includes("tracks")).toBe(false);
      expect(item.includes("archive")).toBe(false);
      expect(item.endsWith("auth.md")).toBe(false);
      expect(item.endsWith("ledger.md")).toBe(false);
    }
  });
});

describe("resume.ts", () => {
  test("detects partial setup and complete inherited module setup", () => {
    const repo = makeTempRepo();
    fs.mkdirSync(path.join(repo, "conductor/code_styleguides"), { recursive: true });
    fs.mkdirSync(path.join(repo, "packages/web/conductor"), { recursive: true });

    for (const f of ["product-guidelines.md", "security-policy.md", "workflow.md"]) {
      fs.writeFileSync(path.join(repo, "conductor", f), `# Root ${f}\n`);
    }
    fs.writeFileSync(path.join(repo, "conductor/code_styleguides/general.md"), "# Style\n");
    fs.writeFileSync(path.join(repo, "packages/web/conductor/product.md"), "# Web Product\n");
    spawnSync("git", ["add", "."], { cwd: repo });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const partialRes = runScript(
      "scripts/resume.ts",
      ["--conductor-dir", "packages/web/conductor"],
      repo,
    );
    expect(partialRes.status).toBe(0);
    const partial = JSON.parse(partialRes.stdout);
    expect(partial.setup_complete).toBe(false);
    expect(partial.next_step).toEqual({ step: "Technology Stack", file: "tech-stack.md" });
    expect(partial.inherited_from_root).toContain("security-policy.md");

    fs.writeFileSync(path.join(repo, "packages/web/conductor/tech-stack.md"), "# Stack\n");
    fs.writeFileSync(path.join(repo, "packages/web/conductor/index.md"), "# Index\n");
    const doneRes = runScript(
      "scripts/resume.ts",
      ["--conductor-dir", "packages/web/conductor"],
      repo,
    );
    expect(doneRes.status).toBe(0);
    const done = JSON.parse(doneRes.stdout);
    expect(done.setup_complete).toBe(true);
    expect(done.next_step).toBeNull();
  });
});

describe("check-plan.ts & gate-check.ts", () => {
  test("enforces [human-gate], allows [checkpoint: <sha>] & [x] <sha>, and blocks monorepo track collision", () => {
    const repo = makeTempRepo();
    const tAuth = path.join(repo, "packages/auth/conductor/tracks/shared_20261130");
    const tPay = path.join(repo, "packages/pay/conductor/tracks/shared_20261130");
    fs.mkdirSync(tAuth, { recursive: true });
    fs.mkdirSync(tPay, { recursive: true });

    const badPlan = path.join(tAuth, "bad_plan.md");
    fs.writeFileSync(
      badPlan,
      "# Bad Plan\n\n## Throughput Checkpoint\n- First\n\n## Phase 1: Core [manual-pause]\n- [ ] Task: Build\n- [ ] Task: Phase Verification & Checkpoint\n",
    );
    expect(runScript("scripts/check-plan.ts", [badPlan], repo).status).toBe(1);

    const specPath = path.join(tAuth, "spec.md");
    const planPath = path.join(tAuth, "plan.md");
    fs.writeFileSync(specPath, "# Spec\n## Why\nTest\n");
    fs.writeFileSync(
      planPath,
      [
        "# Implementation Plan: Auth",
        "",
        "## Throughput Checkpoint",
        "- First",
        "",
        "## Phase 1: Core",
        "- [ ] Task: Build auth",
        "- [ ] Task: Phase Verification & Checkpoint",
        "",
        "## Phase 2: UI [human-gate]",
        "- [ ] Task: Render UI",
        "- [ ] Task: Phase Verification & Checkpoint",
        "",
      ].join("\n"),
    );
    fs.writeFileSync(path.join(tAuth, "design_audit_report.md"), "# Audit\nResolved.\n");
    fs.writeFileSync(path.join(repo, "README.md"), "# Root\n");
    spawnSync("git", ["add", "."], { cwd: repo });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    expect(runScript("scripts/check-plan.ts", [planPath], repo).status).toBe(0);

    const approve = runScript(
      "scripts/gate-check.ts",
      ["--approve", tAuth, "--conductor-dir", path.join(repo, "packages/auth/conductor")],
      repo,
    );
    expect(approve.status).toBe(0);
    expect(JSON.parse(approve.stdout).ok).toBe(true);

    // Checkbox transitions and [checkpoint: <sha>] stamp must remain valid
    fs.writeFileSync(
      planPath,
      [
        "# Implementation Plan: Auth",
        "",
        "## Throughput Checkpoint",
        "- First",
        "",
        "## Phase 1: Core [checkpoint: abc1234]",
        "- [x] Task: Build auth deadbee",
        "- [x] Task: Phase Verification & Checkpoint abc1234",
        "",
        "## Phase 2: UI [human-gate]",
        "- [ ] Task: Render UI",
        "- [ ] Task: Phase Verification & Checkpoint",
        "",
      ].join("\n"),
    );
    expect(runScript("scripts/check-plan.ts", [planPath], repo).status).toBe(0);
    expect(runScript("scripts/gate-check.ts", ["--verify", tAuth], repo).status).toBe(0);

    // Removing [human-gate] post-lock must fail verification with exit 2
    fs.writeFileSync(
      planPath,
      fs.readFileSync(planPath, "utf8").replace(" [human-gate]", ""),
    );
    const gateRemoved = runScript("scripts/gate-check.ts", ["--verify", tAuth], repo);
    expect(gateRemoved.status).toBe(2);

    // Restore plan and tamper spec.md -> fail exit 2
    fs.writeFileSync(
      planPath,
      fs.readFileSync(planPath, "utf8").replace("## Phase 2: UI", "## Phase 2: UI [human-gate]"),
    );
    fs.writeFileSync(specPath, "# Spec\n## Why\nTampered\n");
    expect(runScript("scripts/gate-check.ts", ["--verify", tAuth], repo).status).toBe(2);

    // Ambiguous duplicate track ID across two monorepo modules must fail exit 1
    const ambig = runScript("scripts/gate-check.ts", ["--status", "shared_20261130"], repo);
    expect(ambig.status).toBe(1);
    expect(JSON.parse(ambig.stdout).error).toContain("Ambiguous track");

    // Multi-PR Program plan schema must also validate cleanly (or fail when Verify, live. is omitted)
    const progPlan = path.join(repo, "program_plan.md");
    fs.writeFileSync(
      progPlan,
      [
        "# Auth Migration Program",
        "",
        "## How to read this",
        "- Check boxes only with real evidence.",
        "",
        "## Program checklist",
        "- [ ] Arm checks",
        "",
        "## Build core auth (pr-1)",
        "**Verify, unit.**",
        "- [ ] Run bun test",
        "**Verify, live.**",
        "- [ ] Run live CLI probe",
        "**Verify, perf.**",
        "- [ ] Check p95 latency",
        "",
        "## Close the program",
        "- [ ] Every box checked",
        "",
      ].join("\n"),
    );
    expect(runScript("scripts/check-plan.ts", [progPlan], repo).status).toBe(0);

    const invalidProgPlan = path.join(repo, "invalid_program_plan.md");
    fs.writeFileSync(
      invalidProgPlan,
      fs.readFileSync(progPlan, "utf8").replace("**Verify, live.**\n- [ ] Run live CLI probe\n", ""),
    );
    expect(runScript("scripts/check-plan.ts", [invalidProgPlan], repo).status).toBe(1);
  });
});

describe("capture-verify-log.ts & log-papercut.ts", () => {
  test("capture-verify-log produces valid JSON for quoted commands and never creates ghost folders", () => {
    const repo = makeTempRepo();
    const trackDir = path.join(repo, "conductor/tracks/demo_20261130");
    fs.mkdirSync(trackDir, { recursive: true });
    fs.writeFileSync(path.join(repo, "README.md"), "# Demo\n");
    spawnSync("git", ["add", "."], { cwd: repo });
    spawnSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

    const missing = runScript(
      "scripts/capture-verify-log.ts",
      ["nonexistent_track", "echo ok"],
      repo,
    );
    expect(missing.status).toBe(2);
    expect(fs.existsSync(path.join(repo, "nonexistent_track"))).toBe(false);

    const pass = runScript(
      "scripts/capture-verify-log.ts",
      [trackDir, 'echo "hello \\"quoted\\" world"'],
      repo,
    );
    expect(pass.status).toBe(0);
    const payload = JSON.parse(pass.stdout);
    expect(payload.exit_code).toBe(0);
    expect(payload.output_sha256.length).toBe(12);
    expect(fs.readFileSync(path.join(trackDir, "verification.log"), "utf8")).toContain(
      "[VERIFY END] ExitCode: 0",
    );

    const fail = runScript("scripts/capture-verify-log.ts", [trackDir, "exit 3"], repo);
    expect(fail.status).toBe(3);
    expect(JSON.parse(fail.stdout).exit_code).toBe(3);
  });

  test("log-papercut defaults to FLUCTSEED_STATE_DIR outside repo, escapes TSV formulas, and aggregates summary JSON", () => {
    const repo = makeTempRepo();
    const stateDir = makeTempRepo();
    const expectedTsv = path.join(stateDir, "papercuts.tsv");

    const add1 = runScript(
      "scripts/log-papercut.ts",
      [
        "--skill",
        "implement",
        "--stage",
        "step-3.3",
        "--severity",
        "high",
        "--attempted",
        "=CMD() injection check\nline2",
        "--expected",
        "Clean exit",
        "--actual",
        "+error output\twith tab",
      ],
      repo,
      { FLUCTSEED_STATE_DIR: stateDir },
    );
    expect(add1.status).toBe(0);
    expect(fs.existsSync(path.join(repo, ".fluctseed"))).toBe(false);
    const raw = fs.readFileSync(expectedTsv, "utf8");
    const rows = raw.trim().split("\n");
    expect(rows.length).toBe(2);
    expect(rows[1]).toContain("'=CMD() injection check line2");
    expect(rows[1]).toContain("'+error output with tab");

    const sum = runScript(
      "scripts/log-papercut.ts",
      ["--summary", "--json"],
      repo,
      { FLUCTSEED_STATE_DIR: stateDir },
    );
    expect(sum.status).toBe(0);
    const summary = JSON.parse(sum.stdout);
    expect(summary.total).toBe(1);
    expect(summary.by_skill.implement).toBe(1);
    expect(summary.by_severity.high).toBe(1);
  });
});

describe("lint-skills.ts & eval-skills.ts", () => {
  test("repository passes skill linter and dry-run eval suite", () => {
    const lint = runScript("scripts/lint-skills.ts", []);
    expect(lint.status).toBe(0);
    expect(lint.stdout).toContain("[PASS] Skill lint green");

    const dryEval = runScript("scripts/eval-skills.ts", ["--mode", "dry-run"]);
    expect(dryEval.status).toBe(0);
    expect(dryEval.stdout).toContain("[PASS] Dry Eval:");
  });
});
