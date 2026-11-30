#!/usr/bin/env bash
# ==============================================================================
# Fluctseed Plugin Integrity Verifier & Offline Local Development Helper
# Primary user installation uses Native Plugin Marketplaces (claude, codex, agy).
# This script validates repository bundle integrity (--check) or links only
# Fluctseed-owned entries into a target workspace without deleting user files.
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

TARGET_DIR=""
CHECK_ONLY=true
USE_COPY=false

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Options:
  --check          Validate all core plugin manifests, skills, agents, rules, and scripts (default)
  --target <dir>   Link Fluctseed skills/agents/rules non-destructively into <dir> for offline dev testing
  --copy           Copy Fluctseed entries instead of symlinking when used with --target
  -h, --help       Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --check)
      CHECK_ONLY=true
      shift
      ;;
    --target)
      [[ $# -ge 2 ]] || { echo "[ERROR] --target requires a directory" >&2; exit 2; }
      TARGET_DIR="$(cd "$2" && pwd)"
      CHECK_ONLY=false
      shift 2
      ;;
    --copy)
      USE_COPY=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown argument: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

resolve_bun() {
  if command -v bun >/dev/null 2>&1; then
    command -v bun
    return 0
  fi
  if [[ -x "$HOME/.bun/bin/bun" ]]; then
    printf '%s\n' "$HOME/.bun/bin/bun"
    return 0
  fi
  local mise_bun=""
  mise_bun="$(ls -1 "$HOME"/.local/share/mise/installs/bun/*/bin/bun 2>/dev/null | sort -V | tail -n 1 || true)"
  if [[ -n "$mise_bun" && -x "$mise_bun" ]]; then
    printf '%s\n' "$mise_bun"
    return 0
  fi
  return 1
}

BUN_BIN="$(resolve_bun || true)"
if [[ -z "$BUN_BIN" ]]; then
  echo "[ERROR] bun runtime is required (install via https://bun.sh or mise)." >&2
  exit 1
fi

CORE_SKILLS=("setup" "brainstorm" "new-track" "implement" "review" "status" "revert")
PERSONAS=(
  "zoom-out" "inventive-catalyst" "comprehension" "design-critic"
  "structural" "style" "implementation-readiness" "codebase-details"
  "synthesizer" "bootstrap-orchestrator" "implementer" "comment-auditor"
)
CORE_RULES=("lifecycle-workflow" "design-audit-discipline" "implementation-discipline" "interactive-questions")

chmod +x "$PLUGIN_ROOT/scripts/resume.ts" \
         "$PLUGIN_ROOT/scripts/gate-check.ts" \
         "$PLUGIN_ROOT/scripts/prepare-audit-context.ts" \
         "$PLUGIN_ROOT/scripts/log.sh" \
         "$PLUGIN_ROOT/scripts/log-papercut.ts" \
         "$PLUGIN_ROOT/scripts/capture-verify-log.ts" \
         "$PLUGIN_ROOT/scripts/check-plan.ts" \
         "$PLUGIN_ROOT/scripts/lint-skills.ts" \
         "$PLUGIN_ROOT/scripts/eval-skills.ts" \
         "$PLUGIN_ROOT/scripts/worktree-audit.sh" 2>/dev/null || true

ERRORS=0
check_path() {
  if [[ ! -e "$1" ]]; then
    echo "  [MISSING] $1" >&2
    ERRORS=$((ERRORS + 1))
  fi
}

echo "[Verify] Checking Fluctseed plugin source bundle at $PLUGIN_ROOT..."
for manifest in \
  "$PLUGIN_ROOT/plugin.json" \
  "$PLUGIN_ROOT/.claude-plugin/plugin.json" \
  "$PLUGIN_ROOT/.claude-plugin/marketplace.json" \
  "$PLUGIN_ROOT/.codex-plugin/plugin.json" \
  "$PLUGIN_ROOT/.agents/plugins/marketplace.json" \
  "$PLUGIN_ROOT/package.json" \
  "$PLUGIN_ROOT/LICENSE" \
  "$PLUGIN_ROOT/NOTICE" \
  "$PLUGIN_ROOT/assets/icon.svg" \
  "$PLUGIN_ROOT/evals/cases.json" \
  "$PLUGIN_ROOT/tests/scripts.test.ts"; do
  check_path "$manifest"
done

for skill in "${CORE_SKILLS[@]}"; do
  check_path "$PLUGIN_ROOT/skills/$skill/SKILL.md"
done

for persona in "${PERSONAS[@]}"; do
  check_path "$PLUGIN_ROOT/agents/${persona}.md"
done

for rule in "${CORE_RULES[@]}"; do
  check_path "$PLUGIN_ROOT/rules/${rule}.md"
done

if ! "$BUN_BIN" "$PLUGIN_ROOT/scripts/lint-skills.ts"; then
  ERRORS=$((ERRORS + 1))
fi

if [[ "$CHECK_ONLY" == "false" && -n "$TARGET_DIR" ]]; then
  if [[ "$TARGET_DIR" == "$PLUGIN_ROOT" ]]; then
    echo "[ERROR] Refusing to link generated agent folders into the plugin source repository itself." >&2
    exit 2
  fi

  link_or_copy() {
    local src="$1"
    local dst="$2"
    rm -rf "$dst"
    mkdir -p "$(dirname "$dst")"
    if [[ "$USE_COPY" == "true" ]]; then
      cp -R "$src" "$dst"
    else
      ln -s "$src" "$dst"
    fi
  }

  echo "[Sync] Linking Fluctseed entries non-destructively into $TARGET_DIR..."
  for skill in "${CORE_SKILLS[@]}"; do
    link_or_copy "$PLUGIN_ROOT/skills/$skill" "$TARGET_DIR/.claude/skills/$skill"
    link_or_copy "$PLUGIN_ROOT/skills/$skill" "$TARGET_DIR/.agents/skills/$skill"
    link_or_copy "$PLUGIN_ROOT/skills/$skill" "$TARGET_DIR/.agent/skills/$skill"
  done
  for persona in "${PERSONAS[@]}"; do
    link_or_copy "$PLUGIN_ROOT/agents/${persona}.md" "$TARGET_DIR/.claude/agents/${persona}.md"
    link_or_copy "$PLUGIN_ROOT/agents/${persona}.md" "$TARGET_DIR/.agent/agents/${persona}.md"
  done
  for rule in "${CORE_RULES[@]}"; do
    link_or_copy "$PLUGIN_ROOT/rules/${rule}.md" "$TARGET_DIR/.claude/rules/${rule}.md"
    link_or_copy "$PLUGIN_ROOT/rules/${rule}.md" "$TARGET_DIR/.agent/rules/${rule}.md"
  done
fi

if [[ "$ERRORS" -gt 0 ]]; then
  echo "[FAIL] Bundle check failed with $ERRORS error(s)." >&2
  exit 1
fi

echo "[PASS] Fluctseed plugin bundle verified."
