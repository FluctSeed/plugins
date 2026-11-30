#!/usr/bin/env bun
/**
 * Assembles the zero-context reading list from conductor/, docs/designs/README.md index,
 * and directory README.md architecture contracts, with monorepo root detection, CWD module
 * resolution, per-file styleguide inheritance, and bounded README scanning.
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { detectRepoRoot, findMonorepoConductors, IGNORE_DIRS } from "./lib/repo.ts";

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function listMarkdownFiles(dir: string): string[] {
  if (!isDir(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => path.join(dir, name));
}

function findReadmeContracts(
  scanRoot: string,
  repoRoot: string,
  maxContracts = 50,
): { contracts: string[]; truncated: boolean } {
  const contracts: string[] = [];
  const rootReadme = path.join(repoRoot, "README.md");
  if (isFile(rootReadme)) {
    contracts.push(path.relative(repoRoot, rootReadme));
  }

  let usedGit = false;
  const gitRes = spawnSync(
    "git",
    ["-C", scanRoot, "ls-files", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" },
  );
  if (gitRes.status === 0) {
    usedGit = true;
    const lines = gitRes.stdout.split(/\r?\n/).filter(Boolean).sort();
    for (const relLine of lines) {
      if (path.basename(relLine) !== "README.md") continue;
      const parts = relLine.split("/");
      if (parts.some((seg) => IGNORE_DIRS.has(seg) || seg.startsWith("bazel-"))) {
        continue;
      }
      const absP = path.join(scanRoot, relLine);
      if (isFile(absP)) {
        const repoRel = path.relative(repoRoot, absP);
        if (!contracts.includes(repoRel)) {
          contracts.push(repoRel);
        }
      }
    }
  }

  if (!usedGit) {
    const walk = (dir: string): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      if (entries.some((e) => e.isFile() && e.name === "README.md")) {
        const repoRel = path.relative(repoRoot, path.join(dir, "README.md"));
        if (!contracts.includes(repoRel)) {
          contracts.push(repoRel);
        }
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const name = entry.name;
        if (IGNORE_DIRS.has(name) || name.startsWith(".") || name.startsWith("bazel-")) {
          continue;
        }
        walk(path.join(dir, name));
      }
    };
    walk(scanRoot);
    contracts.sort();
  }

  return {
    contracts: contracts.slice(0, maxContracts),
    truncated: contracts.length > maxContracts,
  };
}

export interface AuditContextResult {
  repo_root: string;
  conductor_dir: string;
  is_module_conductor: boolean;
  project_context: string[];
  inherited_context: string[];
  styleguides: string[];
  design_index: string[];
  architecture_contracts: string[];
  contracts_truncated: boolean;
  audit_context: string[];
}

export function collectAuditContext(
  rootDir?: string,
  conductorDir?: string,
  maxContracts = 50,
): AuditContextResult {
  const repoRoot = fs.realpathSync(rootDir ? path.resolve(rootDir) : detectRepoRoot());
  const cwd = fs.realpathSync(process.cwd());

  let resolvedConductor: string;
  if (conductorDir) {
    resolvedConductor = fs.existsSync(conductorDir)
      ? fs.realpathSync(conductorDir)
      : path.resolve(conductorDir);
  } else {
    const cwdConductor = path.join(cwd, "conductor");
    const rootCand = path.join(repoRoot, "conductor");
    if (isDir(cwdConductor)) {
      resolvedConductor = fs.realpathSync(cwdConductor);
    } else if (isDir(rootCand)) {
      resolvedConductor = fs.realpathSync(rootCand);
    } else {
      const found = findMonorepoConductors(repoRoot);
      const picked = found.length > 0 ? path.join(repoRoot, found[0]) : rootCand;
      resolvedConductor = fs.existsSync(picked) ? fs.realpathSync(picked) : picked;
    }
  }

  const rootCand = path.join(repoRoot, "conductor");
  const rootConductor = fs.existsSync(rootCand) ? fs.realpathSync(rootCand) : rootCand;
  const isModuleConductor = resolvedConductor !== rootConductor && isDir(rootConductor);

  const docNames = [
    "index.md",
    "product.md",
    "product-guidelines.md",
    "tech-stack.md",
    "security-policy.md",
    "workflow.md",
  ];

  const coreDocs: string[] = [];
  const inheritedDocs: string[] = [];

  for (const name of docNames) {
    const p = path.join(resolvedConductor, name);
    if (isFile(p)) {
      coreDocs.push(path.relative(repoRoot, p));
    } else if (isModuleConductor) {
      const rootP = path.join(rootConductor, name);
      if (isFile(rootP)) {
        inheritedDocs.push(path.relative(repoRoot, rootP));
      }
    }
  }

  const styleguideMap = new Map<string, string>();
  if (isModuleConductor) {
    for (const p of listMarkdownFiles(path.join(rootConductor, "code_styleguides"))) {
      styleguideMap.set(path.basename(p), path.relative(repoRoot, p));
    }
  }
  for (const p of listMarkdownFiles(path.join(resolvedConductor, "code_styleguides"))) {
    styleguideMap.set(path.basename(p), path.relative(repoRoot, p));
  }
  const styleguides = [...styleguideMap.keys()]
    .sort()
    .map((k) => styleguideMap.get(k)!);

  const moduleRoot = path.dirname(resolvedConductor);
  const scanRoot = isDir(moduleRoot) ? moduleRoot : repoRoot;

  const designIndices: string[] = [];
  const candidateDesignRoots = [scanRoot];
  if (isModuleConductor && !candidateDesignRoots.includes(repoRoot)) {
    candidateDesignRoots.push(repoRoot);
  }
  for (const droot of candidateDesignRoots) {
    const dIdx = path.join(droot, "docs", "designs", "README.md");
    if (isFile(dIdx)) {
      const relIdx = path.relative(repoRoot, dIdx);
      if (!designIndices.includes(relIdx)) {
        designIndices.push(relIdx);
      }
    }
  }

  const { contracts: rawContracts, truncated } = findReadmeContracts(
    scanRoot,
    repoRoot,
    maxContracts,
  );
  const contracts = rawContracts.filter((c) => !designIndices.includes(c));

  const readingList = [
    ...coreDocs,
    ...inheritedDocs,
    ...styleguides,
    ...designIndices,
    ...contracts,
  ];

  return {
    repo_root: repoRoot,
    conductor_dir: path.relative(repoRoot, resolvedConductor) || "conductor",
    is_module_conductor: isModuleConductor,
    project_context: coreDocs,
    inherited_context: inheritedDocs,
    styleguides,
    design_index: designIndices,
    architecture_contracts: contracts,
    contracts_truncated: truncated,
    audit_context: readingList,
  };
}

function main(): number {
  const argv = process.argv.slice(2);
  let rootDir: string | undefined;
  let conductorDir: string | undefined;
  let maxContracts = 50;
  let listConductors = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--root") {
      rootDir = argv[++i];
    } else if (arg.startsWith("--root=")) {
      rootDir = arg.slice("--root=".length);
    } else if (arg === "--conductor-dir") {
      conductorDir = argv[++i];
    } else if (arg.startsWith("--conductor-dir=")) {
      conductorDir = arg.slice("--conductor-dir=".length);
    } else if (arg === "--max-contracts") {
      maxContracts = Number.parseInt(argv[++i] ?? "50", 10);
    } else if (arg.startsWith("--max-contracts=")) {
      maxContracts = Number.parseInt(arg.slice("--max-contracts=".length), 10);
    } else if (arg === "--list-conductors") {
      listConductors = true;
    } else if (arg === "-h" || arg === "--help") {
      console.error(
        "Usage: bun scripts/prepare-audit-context.ts [--root <dir>] [--conductor-dir <dir>] [--max-contracts <n>] [--list-conductors]",
      );
      return 0;
    } else {
      console.error(`Unknown argument: ${arg}`);
      return 2;
    }
  }

  if (listConductors) {
    console.log(JSON.stringify(findMonorepoConductors(rootDir), null, 2));
    return 0;
  }

  console.log(
    JSON.stringify(collectAuditContext(rootDir, conductorDir, maxContracts), null, 2),
  );
  return 0;
}

if (import.meta.main) {
  process.exit(main());
}
