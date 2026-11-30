#!/usr/bin/env bun
/**
 * Append-only self-reporting friction ("papercut") logger and aggregator for Fluctseed skills.
 *
 * Default storage lives in user-local state (${FLUCTSEED_STATE_DIR:-${XDG_STATE_HOME:-~/.local/state}/fluctseed}/papercuts.tsv)
 * so target Git repositories stay free of untracked tooling directories.
 *
 * Usage:
 *   bun scripts/log-papercut.ts --skill <name> --stage <stage> --attempted <text> --expected <text> --actual <text> [--severity low|medium|high] [--file <path>]
 *   bun scripts/log-papercut.ts --summary [--file <path>] [--json]
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sanitizeTsvCell } from "./lib/repo.ts";

export function defaultPapercutFile(): string {
  const baseDir =
    process.env.FLUCTSEED_STATE_DIR ||
    path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "fluctseed");
  return path.join(baseDir, "papercuts.tsv");
}

const HEADER = "ts\tskill\tversion\tstage\tseverity\tattempted\texpected\tactual\n";
const VALID_SEVERITIES = new Set(["low", "medium", "high"]);

export interface PapercutSummary {
  file: string;
  total: number;
  by_skill: Record<string, number>;
  by_severity: { high: number; medium: number; low: number };
  recent: Array<{
    ts: string;
    skill: string;
    version: string;
    stage: string;
    severity: string;
    attempted: string;
    expected: string;
    actual: string;
  }>;
}

function readPluginVersion(): string {
  try {
    const pluginJsonPath = path.resolve(import.meta.dir, "..", "plugin.json");
    const parsed = JSON.parse(fs.readFileSync(pluginJsonPath, "utf8")) as { version?: string };
    return parsed.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function summarizePapercuts(file = defaultPapercutFile()): PapercutSummary {
  const bySeverity = { high: 0, medium: 0, low: 0 };
  const bySkill: Record<string, number> = {};
  const entries: PapercutSummary["recent"] = [];

  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return { file, total: 0, by_skill: bySkill, by_severity: bySeverity, recent: [] };
  }

  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean);
  for (const line of lines.slice(1)) {
    const cols = line.split("\t");
    if (cols.length < 8) continue;
    const [ts, skill, version, stage, severity, attempted, expected, actual] = cols;
    bySkill[skill] = (bySkill[skill] ?? 0) + 1;
    if (severity === "high" || severity === "medium" || severity === "low") {
      bySeverity[severity]++;
    }
    entries.push({ ts, skill, version, stage, severity, attempted, expected, actual });
  }

  return {
    file,
    total: entries.length,
    by_skill: bySkill,
    by_severity: bySeverity,
    recent: entries.slice(-10),
  };
}

function main(): number {
  const argv = process.argv.slice(2);
  let summaryMode = false;
  let jsonOut = false;
  let file = defaultPapercutFile();
  let skill = "";
  let stage = "";
  let severity = "medium";
  let attempted = "";
  let expected = "";
  let actual = "";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const nextVal = (): string => {
      const val = argv[++i];
      if (val === undefined) throw new Error(`${arg} requires a value`);
      return val;
    };
    try {
      if (arg === "--summary") summaryMode = true;
      else if (arg === "--json") jsonOut = true;
      else if (arg === "--file") file = nextVal();
      else if (arg.startsWith("--file=")) file = arg.slice("--file=".length);
      else if (arg === "--skill") skill = nextVal();
      else if (arg.startsWith("--skill=")) skill = arg.slice("--skill=".length);
      else if (arg === "--stage") stage = nextVal();
      else if (arg.startsWith("--stage=")) stage = arg.slice("--stage=".length);
      else if (arg === "--severity") severity = nextVal();
      else if (arg.startsWith("--severity=")) severity = arg.slice("--severity=".length);
      else if (arg === "--attempted") attempted = nextVal();
      else if (arg.startsWith("--attempted=")) attempted = arg.slice("--attempted=".length);
      else if (arg === "--expected") expected = nextVal();
      else if (arg.startsWith("--expected=")) expected = arg.slice("--expected=".length);
      else if (arg === "--actual") actual = nextVal();
      else if (arg.startsWith("--actual=")) actual = arg.slice("--actual=".length);
      else if (arg === "-h" || arg === "--help") {
        console.error(
          "Usage:\n  bun scripts/log-papercut.ts --skill <name> --stage <stage> --attempted <text> --expected <text> --actual <text> [--severity low|medium|high] [--file <path>]\n  bun scripts/log-papercut.ts --summary [--file <path>] [--json]",
        );
        console.error(
          "Default file: ${FLUCTSEED_STATE_DIR:-${XDG_STATE_HOME:-~/.local/state}/fluctseed}/papercuts.tsv",
        );
        return 0;
      } else {
        console.error(`Unknown argument: ${arg}`);
        return 2;
      }
    } catch (err) {
      console.error((err as Error).message);
      return 2;
    }
  }

  if (summaryMode) {
    const summary = summarizePapercuts(file);
    if (jsonOut) {
      console.log(JSON.stringify(summary, null, 2));
      return 0;
    }
    if (summary.total === 0) {
      console.log(`No papercuts recorded (${file}).`);
      return 0;
    }
    console.log(
      `Papercuts (${summary.total} total | high=${summary.by_severity.high}, medium=${summary.by_severity.medium}, low=${summary.by_severity.low}):`,
    );
    for (const [k, count] of Object.entries(summary.by_skill).sort()) {
      console.log(`  - ${k}: ${count}`);
    }
    for (const item of summary.recent.slice(-5)) {
      console.log(`  [${item.severity}] ${item.skill} (${item.stage}): ${item.actual}`);
    }
    return 0;
  }

  if (!VALID_SEVERITIES.has(severity)) {
    console.error(`Invalid --severity '${severity}' (expected low, medium, or high)`);
    return 2;
  }
  if (!skill || !stage || !attempted || !expected || !actual) {
    console.error(
      "Missing required fields: --skill, --stage, --attempted, --expected, and --actual are all required",
    );
    return 2;
  }

  const dir = path.dirname(file);
  if (dir && dir !== "." && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
    fs.appendFileSync(file, HEADER, "utf8");
  }

  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const version = readPluginVersion();
  const entry = {
    ts,
    skill: sanitizeTsvCell(skill),
    version: sanitizeTsvCell(version),
    stage: sanitizeTsvCell(stage),
    severity: sanitizeTsvCell(severity),
    attempted: sanitizeTsvCell(attempted),
    expected: sanitizeTsvCell(expected),
    actual: sanitizeTsvCell(actual),
  };

  const row = [
    entry.ts,
    entry.skill,
    entry.version,
    entry.stage,
    entry.severity,
    entry.attempted,
    entry.expected,
    entry.actual,
  ].join("\t");
  fs.appendFileSync(file, `${row}\n`, "utf8");
  console.log(JSON.stringify({ ok: true, file, entry }));
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
