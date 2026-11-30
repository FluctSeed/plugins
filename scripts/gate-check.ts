#!/usr/bin/env bun
/**
 * Enforces the Stage 3 Human Gate and Zero-Context Design Audit lock between /new-track and /implement.
 *
 * Usage:
 *   bun scripts/gate-check.ts --status <track_id_or_path> [--conductor-dir <dir>]
 *   bun scripts/gate-check.ts --approve <track_id_or_path> [--approver <name>] [--skip-audit] [--conductor-dir <dir>]
 *   bun scripts/gate-check.ts --verify <track_id_or_path> [--conductor-dir <dir>]
 */

import fs from "node:fs";
import path from "node:path";
import { detectGitHead, resolveTrackDir, sha256Bytes, sha256File } from "./lib/repo.ts";

interface GateMetadata {
  track_id: string;
  type?: string;
  status: string;
  phase_mode: string;
  design_audited: boolean;
  audit_skipped?: boolean;
  human_gate_approved: boolean;
  human_gate_approved_at?: string;
  human_gate_approver?: string;
  base_sha?: string;
  locked_hashes?: {
    spec_sha256: string;
    plan_sha256: string;
    plan_structure_sha256: string;
  };
  [key: string]: unknown;
}

export function sha256PlanStructure(planPath: string): string {
  if (!fs.existsSync(planPath) || !fs.statSync(planPath).isFile()) {
    return "";
  }
  let raw = fs.readFileSync(planPath, "utf8");
  raw = raw.split(/^##\s+Phase:\s*Review Fixes\b/m)[0];

  const normalizedLines: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    let s = line.replace(/\s+$/, "");
    if (/^##\s+Phase\b/i.test(s)) {
      s = s.replace(/\s*\[checkpoint:\s*`?[0-9a-f]{7,40}`?\]/gi, "").replace(/\s+$/, "");
    }
    const m = s.match(/^(\s*-\s*)\[[ ~xX]\](\s+.*)$/);
    if (m) {
      const body = m[2].replace(/\s+`?[0-9a-f]{7,40}`?\s*$/, "");
      s = `${m[1]}[ ]${body}`;
    }
    normalizedLines.push(s);
  }

  while (normalizedLines.length > 0 && normalizedLines[normalizedLines.length - 1] === "") {
    normalizedLines.pop();
  }
  return sha256Bytes(`${normalizedLines.join("\n")}\n`);
}

function loadMetadata(trackDir: string): GateMetadata {
  const metaPath = path.join(trackDir, "metadata.json");
  if (fs.existsSync(metaPath)) {
    const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error("metadata.json root must be a JSON object");
    }
    return parsed as GateMetadata;
  }
  return {
    track_id: path.basename(path.normalize(trackDir)),
    type: "feature",
    status: "draft",
    phase_mode: "Phase 1 (Spec & Zero-Context Audit)",
    design_audited: false,
    human_gate_approved: false,
  };
}

function saveMetadata(trackDir: string, meta: GateMetadata): void {
  const metaPath = path.join(trackDir, "metadata.json");
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
}

function isNonEmptyFile(p: string): boolean {
  try {
    const st = fs.statSync(p);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

interface ParsedArgs {
  mode: "status" | "approve" | "verify";
  target: string;
  approver: string;
  skipAudit: boolean;
  conductorDir?: string;
}

function parseCliArgs(argv: string[]): ParsedArgs {
  let mode: "status" | "approve" | "verify" | undefined;
  let target = "";
  let approver = "developer";
  let skipAudit = false;
  let conductorDir: string | undefined;

  const setMode = (nextMode: "status" | "approve" | "verify", val: string): void => {
    if (mode && mode !== nextMode) {
      throw new Error("Flags --status, --approve, and --verify are mutually exclusive");
    }
    if (!val) throw new Error(`--${nextMode} requires a track argument`);
    mode = nextMode;
    target = val;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--status" || arg === "--approve" || arg === "--verify") {
      const val = argv[++i];
      if (!val) throw new Error(`${arg} requires a track argument`);
      setMode(arg.slice(2) as "status" | "approve" | "verify", val);
    } else if (
      arg.startsWith("--status=") ||
      arg.startsWith("--approve=") ||
      arg.startsWith("--verify=")
    ) {
      const eq = arg.indexOf("=");
      setMode(arg.slice(2, eq) as "status" | "approve" | "verify", arg.slice(eq + 1));
    } else if (arg === "--approver") {
      const val = argv[++i];
      if (!val) throw new Error("--approver requires a value");
      approver = val;
    } else if (arg.startsWith("--approver=")) {
      approver = arg.slice("--approver=".length);
    } else if (arg === "--skip-audit") {
      skipAudit = true;
    } else if (arg === "--conductor-dir") {
      const val = argv[++i];
      if (!val) throw new Error("--conductor-dir requires a path");
      conductorDir = val;
    } else if (arg.startsWith("--conductor-dir=")) {
      conductorDir = arg.slice("--conductor-dir=".length);
    } else if (arg === "-h" || arg === "--help") {
      console.error(
        "Usage: bun scripts/gate-check.ts <--status|--approve|--verify> <track_id_or_path> [--approver <name>] [--skip-audit] [--conductor-dir <dir>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!mode || !target) {
    throw new Error("One of --status, --approve, or --verify is required");
  }
  return { mode, target, approver, skipAudit, conductorDir };
}

function main(): number {
  let opts: ParsedArgs;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: (err as Error).message }, null, 2));
    return 1;
  }

  let trackDir: string;
  let meta: GateMetadata;
  try {
    trackDir = resolveTrackDir(opts.target, opts.conductorDir);
    meta = loadMetadata(trackDir);
  } catch (err) {
    console.log(JSON.stringify({ ok: false, error: (err as Error).message }, null, 2));
    return 1;
  }

  const specPath = path.join(trackDir, "spec.md");
  const planPath = path.join(trackDir, "plan.md");
  const auditPath = path.join(trackDir, "design_audit_report.md");

  const currentSpecHash = sha256File(specPath);
  const currentPlanHash = sha256File(planPath);
  const currentPlanStructHash = sha256PlanStructure(planPath);
  const hasAuditReport = isNonEmptyFile(auditPath);

  if (opts.mode === "approve") {
    if (!isNonEmptyFile(specPath) || !isNonEmptyFile(planPath)) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            error: "Cannot approve Human Gate. Both spec.md and plan.md must exist and be non-empty.",
          },
          null,
          2,
        ),
      );
      return 1;
    }
    if (!hasAuditReport && !opts.skipAudit) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            error:
              "Cannot approve Human Gate without a non-empty design_audit_report.md (pass --skip-audit only for explicit developer override).",
          },
          null,
          2,
        ),
      );
      return 1;
    }

    meta.design_audited = hasAuditReport;
    meta.audit_skipped = Boolean(opts.skipAudit && !hasAuditReport);
    meta.human_gate_approved = true;
    meta.human_gate_approved_at = new Date().toISOString();
    meta.human_gate_approver = opts.approver;
    meta.status = "approved";
    meta.phase_mode = "Phase 2 (Empirical Implementation)";
    if (!meta.base_sha) {
      const gitHead = detectGitHead();
      if (gitHead) meta.base_sha = gitHead;
    }
    meta.locked_hashes = {
      spec_sha256: currentSpecHash,
      plan_sha256: currentPlanHash,
      plan_structure_sha256: currentPlanStructHash,
    };
    saveMetadata(trackDir, meta);
    console.log(
      JSON.stringify({ ok: true, action: "approved", track_dir: trackDir, metadata: meta }, null, 2),
    );
    return 0;
  }

  const locked =
    meta.locked_hashes && typeof meta.locked_hashes === "object"
      ? meta.locked_hashes
      : ({} as Partial<NonNullable<GateMetadata["locked_hashes"]>>);
  const lockedSpec = locked.spec_sha256 ?? "";
  const lockedPlanStruct = locked.plan_structure_sha256 ?? "";

  const specDrifted = Boolean(lockedSpec && currentSpecHash !== lockedSpec);
  const planDrifted = Boolean(lockedPlanStruct && currentPlanStructHash !== lockedPlanStruct);

  if (opts.mode === "status") {
    const payload = {
      ok: true,
      track_dir: trackDir,
      metadata: meta,
      files: {
        spec_exists: fs.existsSync(specPath) && fs.statSync(specPath).isFile(),
        plan_exists: fs.existsSync(planPath) && fs.statSync(planPath).isFile(),
        design_audit_report_exists: hasAuditReport,
        decisions_log_exists: fs.existsSync(path.join(trackDir, "decisions.tsv")),
        verification_log_exists: fs.existsSync(path.join(trackDir, "verification.log")),
      },
      drift: {
        spec_drifted_since_lock: specDrifted,
        plan_structure_drifted_since_lock: planDrifted,
      },
    };
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const reasons: string[] = [];
  if (!isNonEmptyFile(specPath)) reasons.push("Missing or empty spec.md");
  if (!isNonEmptyFile(planPath)) reasons.push("Missing or empty plan.md");
  if (!hasAuditReport && !meta.audit_skipped) {
    reasons.push("Missing or empty zero-context design audit report (design_audit_report.md)");
  }
  if (!meta.human_gate_approved) {
    reasons.push("Stage 3 Human Gate has not been approved by developer (human_gate_approved is false)");
  } else if (!lockedSpec || !lockedPlanStruct) {
    reasons.push(
      "Missing locked_hashes in metadata.json; run gate-check.ts --approve to lock spec.md and plan.md",
    );
  }
  if (specDrifted) {
    reasons.push("spec.md has been modified after Human Gate approval; re-audit and re-approve before /implement");
  }
  if (planDrifted) {
    reasons.push(
      "plan.md task/phase structure was modified after Human Gate approval; re-audit and re-approve before /implement",
    );
  }

  const ok = reasons.length === 0;
  console.log(
    JSON.stringify(
      {
        ok,
        track_dir: trackDir,
        phase_mode: meta.phase_mode ?? "Phase 1",
        human_gate_approved: Boolean(meta.human_gate_approved),
        design_audit_report_exists: hasAuditReport,
        spec_drifted_since_lock: specDrifted,
        plan_structure_drifted_since_lock: planDrifted,
        reasons,
      },
      null,
      2,
    ),
  );
  return ok ? 0 : 2;
}

if (import.meta.main) {
  process.exit(main());
}
