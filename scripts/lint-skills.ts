#!/usr/bin/env bun
/**
 * Uber-standard static skill, rule, manifest, and link linter for Fluctseed.
 * Usage: bun scripts/lint-skills.ts [--json]
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const EXPECTED_SKILLS = [
  "setup",
  "brainstorm",
  "new-track",
  "implement",
  "review",
  "status",
  "revert",
] as const;

const MAX_SKILL_LINES = 500;
const MAX_FRONTMATTER_TOKENS = 100;
const MAX_ALWAYS_ON_RULE_TOKENS = 1300;

const VENDOR_RE = /\b(egm|elephant|goldfish|goldfishes|peanuts|pstack|poteto)\b/i;
const BANNED_PROSE_RE = /\b(seamless|seamlessly|robust|blazingly fast|effortlessly|obviously)\b/i;
const STALE_SCRIPT_RE =
  /(?:gate_check\.py|prepare_audit_context\.py|resume\.py|check-plan\.mjs|capture-verify-log\.sh|\brfcs\/)/;
const WILDCARD_PLUGIN_RE = /\$\{PLUGIN_ROOT\}\/[^\s`'\"]*\*/g;
const NO_RECOMMENDED_RE = /without\s+`?\(Recommended\)`?\s+prefixes/i;
const PLUGIN_PATH_RE =
  /(?:\$\{PLUGIN_ROOT\}\/|(?<![A-Za-z0-9_.-])(?:resources|scripts|agents|rules|skills)\/)[A-Za-z0-9_./*-]+\.(?:md|tsv|ts|sh|mjs|json|svg)\b/g;
const REL_LINK_RE = /\]\((\.{1,2}\/[^)#\s]+)\)/g;

export interface LintIssue {
  check: string;
  file: string;
  message: string;
}

export interface LintReport {
  ok: boolean;
  version: string;
  stats: {
    skills_checked: number;
    rules_always_on_tokens: number;
    markdown_files_scanned: number;
  };
  errors: LintIssue[];
}

function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function walkMarkdownFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkMarkdownFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      out.push(full);
    }
  }
  return out.sort();
}

function parseFrontmatter(txt: string): Record<string, string> {
  const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const result: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.+)$/);
    if (kv) {
      result[kv[1].trim()] = kv[2].trim().replace(/^["']|["']$/g, "");
    }
  }
  return result;
}

export function runLint(rootDir = ROOT): LintReport {
  const errors: LintIssue[] = [];
  const addErr = (check: string, file: string, message: string): void => {
    errors.push({ check, file, message });
  };

  // 1. Manifest + skill version parity
  const pluginManifest = JSON.parse(
    fs.readFileSync(path.join(rootDir, "plugin.json"), "utf8"),
  ) as { version?: string };
  const baseVersion = pluginManifest.version ?? "";
  if (!baseVersion) {
    addErr("version-parity", "plugin.json", "Missing version in plugin.json");
  }

  const manifestChecks: Array<[string, (d: unknown) => string[]]> = [
    [".claude-plugin/plugin.json", (d) => [(d as { version?: string }).version ?? ""]],
    [
      ".claude-plugin/marketplace.json",
      (d) => {
        const x = d as { version?: string; plugins?: Array<{ version?: string }> };
        return [x.version ?? "", x.plugins?.[0]?.version ?? ""];
      },
    ],
    [".codex-plugin/plugin.json", (d) => [(d as { version?: string }).version ?? ""]],
    [
      ".agents/plugins/marketplace.json",
      (d) => {
        const x = d as { plugins?: Array<{ version?: string }> };
        return [x.plugins?.[0]?.version ?? ""];
      },
    ],
  ];

  for (const [rel, getter] of manifestChecks) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) {
      addErr("version-parity", rel, `Missing manifest file ${rel}`);
      continue;
    }
    const vals = getter(JSON.parse(fs.readFileSync(abs, "utf8")));
    if (vals.some((v) => v !== baseVersion)) {
      addErr("version-parity", rel, `Version mismatch (${vals.join(", ")} != ${baseVersion})`);
    }
  }

  // 2. Skill frontmatter, line count, triggers, wildcards
  for (const skill of EXPECTED_SKILLS) {
    const rel = path.join("skills", skill, "SKILL.md");
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) {
      addErr("skills", rel, `Missing required skill ${rel}`);
      continue;
    }
    const txt = fs.readFileSync(abs, "utf8");
    const lineCount = txt.split(/\r?\n/).length;
    if (lineCount >= MAX_SKILL_LINES) {
      addErr("tier2-length", rel, `SKILL.md has ${lineCount} lines (must be < ${MAX_SKILL_LINES})`);
    }

    const fm = parseFrontmatter(txt);
    const name = fm.name ?? "";
    const desc = fm.description ?? "";
    if (name !== skill) {
      addErr("frontmatter", rel, `Frontmatter name '${name}' != directory '${skill}'`);
    }
    const verMatch = txt.match(/^\s*version:\s*"([^"]+)"/m);
    const skillVer = verMatch ? verMatch[1] : "";
    if (skillVer !== baseVersion) {
      addErr("version-parity", rel, `Skill version '${skillVer}' != '${baseVersion}'`);
    }

    const tier1Tokens = approxTokens(`name: ${name}\ndescription: ${desc}`);
    if (tier1Tokens > MAX_FRONTMATTER_TOKENS) {
      addErr(
        "tier1-tokens",
        rel,
        `Frontmatter name+description ~${tier1Tokens} tokens exceeds ${MAX_FRONTMATTER_TOKENS}`,
      );
    }
    if (!/\buse when\b/i.test(desc)) {
      addErr("trigger-cue", rel, "Description missing positive 'Use when' trigger clause");
    }
    if (!/\bdo not use\b/i.test(desc)) {
      addErr("trigger-boundary", rel, "Description missing negative 'Do not use' exclusion clause");
    }
    if (skill === "review" && /\bstage\s*5\b/i.test(desc)) {
      addErr("trigger-collision", rel, "review/SKILL.md description must not use ambiguous 'Stage 5'");
    }
    const wildcards = txt.match(WILDCARD_PLUGIN_RE);
    if (wildcards && wildcards.length > 0) {
      addErr("tier3-wildcard", rel, `Disallowed wildcard ref in skill: ${wildcards.join(", ")}`);
    }
  }

  // 3. Always-on rules budget
  let alwaysOnTokens = 0;
  const rulesDir = path.join(rootDir, "rules");
  for (const name of fs.readdirSync(rulesDir).filter((f) => f.endsWith(".md")).sort()) {
    const abs = path.join(rulesDir, name);
    const rel = path.join("rules", name);
    const txt = fs.readFileSync(abs, "utf8");
    const fm = parseFrontmatter(txt);
    if (fm.trigger === "always_on") {
      alwaysOnTokens += approxTokens(txt);
    }
  }
  if (alwaysOnTokens > MAX_ALWAYS_ON_RULE_TOKENS) {
    addErr(
      "always-on-budget",
      "rules/",
      `Total always_on rule tokens ~${alwaysOnTokens} exceeds ${MAX_ALWAYS_ON_RULE_TOKENS}`,
    );
  }

  // 4. Blank prohibitions on (Recommended) in design-*.md
  const tacticsDir = path.join(rootDir, "resources", "tactics");
  for (const name of fs.readdirSync(tacticsDir).filter((f) => /^design-.*\.md$/.test(f)).sort()) {
    const rel = path.join("resources", "tactics", name);
    const txt = fs.readFileSync(path.join(tacticsDir, name), "utf8");
    if (NO_RECOMMENDED_RE.test(txt)) {
      addErr("gate-contradiction", rel, "Contains blanket prohibition against '(Recommended)' prefixes");
    }
  }

  // 5. No legacy .py scripts & no stale script references
  const scriptsDir = path.join(rootDir, "scripts");
  for (const entry of fs.readdirSync(scriptsDir)) {
    if (entry.endsWith(".py") || entry === "__pycache__") {
      addErr("bun-migration", path.join("scripts", entry), `Legacy Python artifact still present: ${entry}`);
    }
  }

  const strictProseSet = new Set<string>([
    ...EXPECTED_SKILLS.map((s) => path.join("skills", s, "SKILL.md")),
    ...fs
      .readdirSync(rulesDir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => path.join("rules", f)),
    "README.md",
    path.join("resources", "templates", "workflow.md"),
    path.join("resources", "tactics", "papercut.md"),
    path.join("evals", "README.md"),
  ]);

  const mdFiles = walkMarkdownFiles(rootDir);
  for (const abs of mdFiles) {
    const rel = path.relative(rootDir, abs);
    const txt = fs.readFileSync(abs, "utf8");

    const vendorMatch = txt.match(VENDOR_RE);
    if (vendorMatch) {
      addErr("vendor-leak", rel, `External vendor term leaked: '${vendorMatch[0]}'`);
    }

    if (
      rel === "README.md" ||
      rel.startsWith(`skills${path.sep}`) ||
      rel.startsWith(`rules${path.sep}`) ||
      rel.startsWith(`resources${path.sep}tactics${path.sep}`) ||
      rel.startsWith(`resources${path.sep}playbooks${path.sep}`)
    ) {
      const staleMatch = txt.match(STALE_SCRIPT_RE);
      if (staleMatch) {
        addErr("stale-ref", rel, `Stale legacy script/path reference: '${staleMatch[0]}'`);
      }
    }

    for (const m of txt.matchAll(PLUGIN_PATH_RE)) {
      const raw = m[0];
      if (raw.includes("<") || raw.includes(">")) continue;
      const clean = raw.replace("${PLUGIN_ROOT}/", "");
      const target = path.join(rootDir, clean);
      if (clean.includes("*")) {
        const dirPart = path.dirname(target);
        if (!fs.existsSync(dirPart)) {
          addErr("broken-path", rel, `Missing glob parent directory for '${raw}'`);
        }
      } else if (!fs.existsSync(target)) {
        addErr("broken-path", rel, `Missing referenced path '${raw}'`);
      }
    }

    const nonFenced = txt.replace(/```[\s\S]*?```/g, "");
    for (const m of nonFenced.matchAll(REL_LINK_RE)) {
      const target = m[1];
      if (
        target.includes("<") ||
        target.includes(">") ||
        target.includes("${") ||
        target.includes("sibling") ||
        target.includes("sub/")
      ) {
        continue;
      }
      const resolved = path.resolve(path.dirname(abs), target);
      if (!fs.existsSync(resolved)) {
        addErr("broken-rel-link", rel, `Broken relative markdown link '${target}'`);
      }
    }

    if (strictProseSet.has(rel)) {
      if (txt.includes("\u2014")) {
        addErr("prose-hygiene", rel, "Contains forbidden em-dash character ('—')");
      }
      if (rel !== path.join("rules", "design-audit-discipline.md")) {
        const promo = txt.match(BANNED_PROSE_RE);
        if (promo) {
          addErr("prose-hygiene", rel, `Contains banned promotional word '${promo[0]}'`);
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    version: baseVersion,
    stats: {
      skills_checked: EXPECTED_SKILLS.length,
      rules_always_on_tokens: alwaysOnTokens,
      markdown_files_scanned: mdFiles.length,
    },
    errors,
  };
}

function main(): number {
  const jsonOut = process.argv.includes("--json");
  const report = runLint();
  if (jsonOut) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(
      `[PASS] Skill lint green (v${report.version}, ${report.stats.skills_checked} skills, ` +
        `always_on rules ~${report.stats.rules_always_on_tokens} tokens, ` +
        `${report.stats.markdown_files_scanned} markdown files audited, 0 errors).`,
    );
  } else {
    for (const err of report.errors) {
      console.error(`[FAIL] [${err.check}] ${err.file}: ${err.message}`);
    }
    console.error(`Lint failed with ${report.errors.length} error(s).`);
  }
  return report.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exit(main());
}
