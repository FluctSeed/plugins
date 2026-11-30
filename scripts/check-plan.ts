#!/usr/bin/env bun
// Validates a Fluctseed plan file across both supported schemas:
// - Track plan ("track"): H1, Throughput Checkpoint, "## Phase" headings ([human-gate] / [checkpoint: <sha>]), checkboxes, and Phase Verification & Checkpoint task.
// - Multi-PR program plan ("program"): H1, "## How to read this", "## Program checklist", checkboxes, Verify unit/live/perf blocks, and "## Close the program".

import fs from "node:fs";

export interface PlanCheckResult {
  ok: boolean;
  format: "track" | "program";
  phaseCount: number;
  taskCount: number;
  problems: string[];
}

export function validatePlanFile(file: string): PlanCheckResult {
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split(/\r?\n/);
  const problems: string[] = [];

  const fail = (lineNo: number, msg: string): void => {
    problems.push(`${file}:${lineNo}: ${msg}`);
  };

  let hasH1 = false;
  let hasThroughput = false;
  let hasHowToRead = false;
  let hasProgramChecklist = false;
  let hasCloseProgram = false;
  let hasVerifyUnit = false;
  let hasVerifyLive = false;
  let hasVerifyPerf = false;
  let phaseCount = 0;
  let taskCount = 0;
  let checkpointTaskCount = 0;
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const n = i + 1;
    const line = lines[i];

    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    if (/^#\s+\S+/.test(line)) hasH1 = true;
    if (/^#{2,3}\s+.*Throughput Checkpoint/i.test(line)) hasThroughput = true;
    if (/^##\s+How to read this\b/i.test(line)) hasHowToRead = true;
    if (/^##\s+Program checklist\b/i.test(line)) hasProgramChecklist = true;
    if (/^##\s+Close the program\b/i.test(line)) hasCloseProgram = true;
    if (/\*\*Verify,\s*unit\.\*\*/i.test(line)) hasVerifyUnit = true;
    if (/\*\*Verify,\s*live\.\*\*/i.test(line)) hasVerifyLive = true;
    if (/\*\*Verify,\s*perf\.\*\*/i.test(line)) hasVerifyPerf = true;

    if (/^##\s+Phase\b/i.test(line)) {
      phaseCount++;
      for (const m of line.matchAll(/\[([^\]]+)\]/g)) {
        const tag = m[1].trim();
        if (tag !== "human-gate" && !/^checkpoint:\s*`?[0-9a-f]{7,40}`?$/i.test(tag)) {
          fail(
            n,
            `invalid phase heading tag '[${tag}]' (expected '[human-gate]' or '[checkpoint: <sha>]')`,
          );
        }
      }
    }

    const bulletBracket = line.match(/^\s*-\s*\[([^\]]*)\](.*)$/);
    if (bulletBracket) {
      const marker = bulletBracket[1];
      const rest = bulletBracket[2];
      if (![" ", "~", "x", "X"].includes(marker)) {
        fail(n, `invalid checkbox marker '[${marker}]' (expected '[ ]', '[~]', or '[x]')`);
      } else if (!/^\s+\S+/.test(rest)) {
        fail(n, "empty task description after checkbox");
      } else {
        taskCount++;
        if (/Phase Verification|Checkpoint/i.test(rest)) checkpointTaskCount++;
      }
    }
  }

  const format: "track" | "program" =
    phaseCount === 0 && (hasProgramChecklist || hasHowToRead) ? "program" : "track";

  if (!hasH1) fail(1, "missing H1 title ('# ...')");
  if (taskCount === 0) fail(1, "no checkbox tasks ('- [ ] ...') found");

  if (format === "program") {
    if (!hasHowToRead) fail(1, "missing '## How to read this' section");
    if (!hasProgramChecklist) fail(1, "missing '## Program checklist' section");
    if (!hasCloseProgram) fail(1, "missing '## Close the program' section");
    if (!hasVerifyUnit) fail(1, "missing '**Verify, unit.**' block");
    if (!hasVerifyLive) fail(1, "missing '**Verify, live.**' block");
    if (!hasVerifyPerf) fail(1, "missing '**Verify, perf.**' block");
  } else {
    if (!hasThroughput) fail(1, "missing 'Throughput Checkpoint' section");
    if (phaseCount === 0) fail(1, "missing '## Phase ...' section");
    if (checkpointTaskCount === 0) fail(1, "missing Phase Verification & Checkpoint task");
  }

  return { ok: problems.length === 0, format, phaseCount, taskCount, problems };
}

function main(): number {
  const file = process.argv[2];
  if (!file || file === "-h" || file === "--help") {
    console.error("Usage: bun scripts/check-plan.ts <plan.md>");
    return file ? 0 : 2;
  }

  let result: PlanCheckResult;
  try {
    result = validatePlanFile(file);
  } catch (err) {
    console.error(`${file}: cannot read file (${(err as Error).message})`);
    return 2;
  }

  if (!result.ok) {
    for (const p of result.problems) console.error(p);
    console.log(`${result.phaseCount} phase(s), ${result.taskCount} task(s), ${result.problems.length} problem(s)`);
    return 1;
  }

  console.log(`${result.phaseCount} phase(s), ${result.taskCount} task(s), 0 problems`);
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
