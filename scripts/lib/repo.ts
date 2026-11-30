import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const IGNORE_DIRS: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "venv",
  ".venv",
  "vendor",
  "third_party",
  "target",
  "out",
  "coverage",
  "__pycache__",
  "pods",
  "conductor",
  "tracks",
  "archive",
  ".claude",
  ".codex",
  ".agent",
  ".agents",
  ".gemini",
  ".grok",
]);

export function detectRepoRoot(cwd?: string): string {
  const workDir = cwd ?? process.cwd();
  const res = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: workDir,
    encoding: "utf8",
  });
  if (res.status === 0) {
    const top = res.stdout.trim();
    if (top && fs.existsSync(top) && fs.statSync(top).isDirectory()) {
      return top;
    }
  }
  return workDir;
}

export function detectGitHead(cwd?: string): string {
  const res = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: cwd ?? process.cwd(),
    encoding: "utf8",
  });
  return res.status === 0 ? res.stdout.trim() : "";
}

export function sha256Bytes(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function sha256File(filePath: string): string {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return "";
  }
  const h = createHash("sha256");
  h.update(fs.readFileSync(filePath));
  return h.digest("hex");
}

export function sanitizeTsvCell(value: string): string {
  const singleLine = value.replace(/[\t\n\r]/g, " ");
  if (/^[=+\-@]/.test(singleLine)) {
    return `'${singleLine}`;
  }
  return singleLine;
}

function isDir(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function findMonorepoConductors(rootDir?: string): string[] {
  const base = path.resolve(rootDir ?? detectRepoRoot());
  const conductors: string[] = [];
  const walkIgnore = new Set(IGNORE_DIRS);
  walkIgnore.delete("conductor");

  function walk(dir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (path.basename(dir) === "conductor") {
      conductors.push(path.relative(base, dir) || "conductor");
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (walkIgnore.has(name) || name.startsWith(".") || name.startsWith("bazel-")) {
        continue;
      }
      const next = path.join(dir, name);
      if (name === "conductor") {
        conductors.push(path.relative(base, next) || "conductor");
      } else {
        walk(next);
      }
    }
  }

  if (isDir(base)) {
    walk(base);
  }
  return conductors.sort();
}

export function resolveTrackDir(
  target: string,
  conductorDir?: string,
  cwd?: string,
): string {
  const workDir = cwd ?? process.cwd();
  const directPath = path.isAbsolute(target) ? target : path.resolve(workDir, target);
  if (isDir(directPath)) {
    return cwd ? path.normalize(directPath) : path.normalize(target);
  }

  if (conductorDir) {
    const resolvedCond = path.isAbsolute(conductorDir)
      ? conductorDir
      : path.resolve(workDir, conductorDir);
    const cand = path.join(resolvedCond, "tracks", target);
    if (isDir(cand)) {
      return cwd
        ? path.normalize(cand)
        : path.normalize(path.join(conductorDir, "tracks", target));
    }
    throw new Error(
      `Track directory not found for '${target}' under conductor '${conductorDir}'`,
    );
  }

  const cwdCandidate = path.join(workDir, "conductor", "tracks", target);
  if (isDir(cwdCandidate)) {
    return cwd
      ? path.normalize(cwdCandidate)
      : path.normalize(path.join("conductor", "tracks", target));
  }

  const repoRoot = detectRepoRoot(workDir);
  let realWorkDir = workDir;
  try {
    realWorkDir = fs.realpathSync(workDir);
  } catch {
    // keep workDir if inaccessible
  }
  const walkIgnore = new Set(IGNORE_DIRS);
  walkIgnore.delete("conductor");
  walkIgnore.delete("tracks");

  const matches: string[] = [];
  function walk(dir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (
      path.basename(dir) === "tracks" &&
      path.basename(path.dirname(dir)) === "conductor"
    ) {
      const cand = path.join(dir, target);
      if (isDir(cand)) {
        matches.push(path.relative(realWorkDir, cand) || ".");
      }
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (
        walkIgnore.has(name) ||
        name.startsWith(".bazel") ||
        name.startsWith("bazel-")
      ) {
        continue;
      }
      walk(path.join(dir, name));
    }
  }

  if (isDir(repoRoot)) {
    walk(repoRoot);
  }

  if (matches.length === 1) {
    return cwd ? path.resolve(workDir, matches[0]) : path.normalize(matches[0]);
  }
  if (matches.length > 1) {
    const sorted = [...matches].sort();
    throw new Error(
      `Ambiguous track '${target}' matched multiple monorepo modules (${sorted.join(", ")}). ` +
        "Pass --conductor-dir <module>/conductor or the explicit track directory path.",
    );
  }
  throw new Error(
    `Track directory not found for '${target}' (checked './conductor/tracks/${target}' and monorepo modules)`,
  );
}
