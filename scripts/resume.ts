#!/usr/bin/env bun
/**
 * Determines the next unblocked setup step in the project initialization workflow,
 * with monorepo module conductor and root inheritance support.
 */

import fs from "node:fs";
import path from "node:path";
import { detectRepoRoot } from "./lib/repo.ts";

function isNonEmptyFile(p: string): boolean {
  try {
    const st = fs.statSync(p);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function hasStyleguides(conductorDir: string): boolean {
  const dir = path.join(conductorDir, "code_styleguides");
  if (!isDir(dir)) return false;
  return fs.readdirSync(dir).some((name) => name.endsWith(".md"));
}

export interface ResumptionResult {
  conductor_dir: string;
  is_module_conductor: boolean;
  has_index: boolean;
  setup_complete: boolean;
  checklist: Record<string, boolean>;
  inherited_from_root: string[];
  next_step: { step: string; file: string } | null;
}

export function determineResumption(conductorDir = "conductor"): ResumptionResult {
  const repoRoot = fs.realpathSync(detectRepoRoot());
  const resolved = fs.existsSync(conductorDir)
    ? fs.realpathSync(conductorDir)
    : path.resolve(conductorDir);
  const rootCand = path.join(repoRoot, "conductor");
  const rootConductor = fs.existsSync(rootCand) ? fs.realpathSync(rootCand) : rootCand;
  const isModule = resolved !== rootConductor && isDir(rootConductor);

  const chain: ReadonlyArray<[string, string, boolean]> = [
    ["product.md", "Product Definition", false],
    ["product-guidelines.md", "Product Guidelines", true],
    ["tech-stack.md", "Technology Stack", false],
    ["code_styleguides", "Code Style Guides", true],
    ["security-policy.md", "Security Policy", true],
    ["workflow.md", "Workflow Configuration", true],
  ];

  const checklist: Record<string, boolean> = {};
  const inherited: string[] = [];
  let nextStep: { step: string; file: string } | null = null;

  for (const [filename, stepName, inheritable] of chain) {
    let present = false;
    if (filename === "code_styleguides") {
      present = hasStyleguides(resolved);
      if (!present && inheritable && isModule && hasStyleguides(rootConductor)) {
        present = true;
        inherited.push(filename);
      }
    } else {
      const localP = path.join(resolved, filename);
      present = isNonEmptyFile(localP);
      if (!present && inheritable && isModule) {
        const rootP = path.join(rootConductor, filename);
        if (isNonEmptyFile(rootP)) {
          present = true;
          inherited.push(filename);
        }
      }
    }
    checklist[filename] = present;
    if (!present && nextStep === null) {
      nextStep = { step: stepName, file: filename };
    }
  }

  const hasIndex = isNonEmptyFile(path.join(resolved, "index.md"));
  const setupComplete = hasIndex && nextStep === null;

  return {
    conductor_dir: conductorDir,
    is_module_conductor: isModule,
    has_index: hasIndex,
    setup_complete: setupComplete,
    checklist,
    inherited_from_root: inherited,
    next_step: nextStep,
  };
}

function main(): number {
  const argv = process.argv.slice(2);
  let conductorDir = "conductor";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--conductor-dir") {
      conductorDir = argv[++i] ?? "conductor";
    } else if (arg.startsWith("--conductor-dir=")) {
      conductorDir = arg.slice("--conductor-dir=".length);
    } else if (arg === "-h" || arg === "--help") {
      console.error("Usage: bun scripts/resume.ts [--conductor-dir <dir>]");
      return 0;
    } else {
      console.error(`Unknown argument: ${arg}`);
      return 2;
    }
  }

  console.log(JSON.stringify(determineResumption(conductorDir), null, 2));
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
