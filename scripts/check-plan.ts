#!/usr/bin/env bun
// Validates a Fluctseed track plan.md file against the phased task schema:
// 1. H1 title present
// 2. Throughput Checkpoint section present
// 3. At least one "## Phase" heading present (with valid [human-gate] / [checkpoint: <sha>] tags)
// 4. Valid task checkboxes (- [ ], - [~], - [x]) with no malformed checkbox markers
// 5. Phase Verification & Checkpoint task present

import fs from "node:fs";

export interface PlanCheckResult {
  ok: boolean;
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

  if (!hasH1) fail(1, "missing H1 title ('# ...')");
  if (!hasThroughput) fail(1, "missing 'Throughput Checkpoint' section");
  if (phaseCount === 0) fail(1, "missing '## Phase ...' section");
  if (taskCount === 0) fail(1, "no checkbox tasks ('- [ ] ...') found");
  if (checkpointTaskCount === 0) fail(1, "missing Phase Verification & Checkpoint task");

  return { ok: problems.length === 0, phaseCount, taskCount, problems };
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
