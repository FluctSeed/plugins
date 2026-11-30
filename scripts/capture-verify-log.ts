#!/usr/bin/env bun
/**
 * Captures real build and test execution output for runtime verification discipline.
 * Usage: bun scripts/capture-verify-log.ts [--conductor-dir <dir>] <track_dir_or_id> <command...>
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectGitHead, resolveTrackDir, sha256File } from "./lib/repo.ts";

function main(): number {
  const argv = process.argv.slice(2);
  let conductorDir: string | undefined;
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--conductor-dir" && positional.length === 0) {
      conductorDir = argv[++i];
    } else if (arg.startsWith("--conductor-dir=") && positional.length === 0) {
      conductorDir = arg.slice("--conductor-dir=".length);
    } else if ((arg === "-h" || arg === "--help") && positional.length === 0) {
      console.error(
        'Usage: bun scripts/capture-verify-log.ts [--conductor-dir <dir>] <track_dir_or_id> "<command>"',
      );
      return 0;
    } else {
      positional.push(arg);
    }
  }

  if (positional.length < 2) {
    console.error(
      'Usage: bun scripts/capture-verify-log.ts [--conductor-dir <dir>] <track_dir_or_id> "<command>"',
    );
    return 2;
  }

  const target = positional[0];
  const cmd = positional.slice(1).join(" ");

  let trackDir: string;
  try {
    trackDir = resolveTrackDir(target, conductorDir);
  } catch (err) {
    console.error(`[capture-verify-log] ${(err as Error).message}`);
    return 2;
  }

  const logFile = path.join(trackDir, "verification.log");
  const ts = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const gitHead = detectGitHead() || "none";
  let gitState = "clean";
  if (gitHead !== "none") {
    const st = spawnSync("git", ["status", "--porcelain"], { encoding: "utf8" });
    if (st.status === 0 && st.stdout.trim().length > 0) {
      gitState = "dirty";
    }
  }

  fs.appendFileSync(
    logFile,
    [
      "================================================================================",
      `[VERIFY START] Timestamp: ${ts} | GitHEAD: ${gitHead} (${gitState})`,
      `[COMMAND] ${cmd}`,
      "--------------------------------------------------------------------------------",
      "",
    ].join("\n"),
    "utf8",
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fluctseed-verify-"));
  const tmpOut = path.join(tmpDir, "out.log");
  let exitCode = 1;
  let outputHash = "";

  try {
    const outFd = fs.openSync(tmpOut, "w");
    try {
      const runRes = spawnSync("bash", ["-c", cmd], {
        stdio: ["ignore", outFd, outFd],
      });
      exitCode = typeof runRes.status === "number" ? runRes.status : 1;
    } finally {
      fs.closeSync(outFd);
    }

    const captured = fs.readFileSync(tmpOut);
    if (captured.length > 0) {
      fs.appendFileSync(logFile, captured);
    }
    outputHash = sha256File(tmpOut);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const shortHead = gitHead.slice(0, 12);
  const shortSha = outputHash.slice(0, 12);
  fs.appendFileSync(
    logFile,
    [
      "--------------------------------------------------------------------------------",
      `[VERIFY END] ExitCode: ${exitCode} | GitHEAD: ${shortHead} (${gitState}) | OutputSHA256: ${shortSha}`,
      "================================================================================",
      "",
    ].join("\n"),
    "utf8",
  );

  console.log(
    JSON.stringify({
      timestamp: ts,
      command: cmd,
      exit_code: exitCode,
      output_sha256: shortSha,
      git_head: gitHead,
      git_state: gitState,
      log_file: logFile,
    }),
  );

  return exitCode;
}

if (import.meta.main) {
  process.exit(main());
}
