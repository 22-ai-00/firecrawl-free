#!/usr/bin/env bash
#
# install.sh — One-command setup for free, self-hosted Firecrawl.
#
# What it does:
#   1. Checks prerequisites (docker, node, npm).
#   2. Starts the self-hosted stack (api + playwright + redis + postgres).
#   3. Installs the Firecrawl CLI globally (npm).
#   4. Installs the self-hosted agent skills to ~/.agents/skills/ and
#      symlinks them into ~/.claude/skills/ (create if missing).
#   5. Adds FIRECRAWL_API_URL to your shell rc (~/.zshrc or ~/.bashrc).
#   6. Verifies everything works with a test scrape.
#
# Usage:
#   ./install.sh            # full setup
#   ./install.sh --no-cli   # skip CLI install (skills + service only)
#   ./install.sh --no-svc   # skip service start (CLI + skills only)
#
# Requirements: docker + docker compose v2, node >= 18, npm.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

log()  { echo -e "${BLUE}[install]${NC} $*"; }
ok()   { echo -e "${GREEN}[install]${NC} $*"; }
warn() { echo -e "${YELLOW}[install]${NC} $*"; }
err()  { echo -e "${RED}[install]${NC} $*" >&2; }

# Parse flags
INSTALL_CLI=true
START_SVC=true
for arg in "$@"; do
  case "$arg" in
    --no-cli) INSTALL_CLI=false ;;
    --no-svc) START_SVC=false ;;
    -h|--help)
      sed -n '2,20p' "$0"
      exit 0
      ;;
  esac
done

PORT="${PORT:-3002}"
API_URL="http://localhost:$PORT"

# --- 1. Prerequisites ---
log "Checking prerequisites..."

if ! command -v docker >/dev/null 2>&1; then
  err "docker is not installed. See https://docs.docker.com/get-docker/"
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  err "docker compose (v2) is not available."
  exit 1
fi
if [ "$INSTALL_CLI" = true ]; then
  if ! command -v node >/dev/null 2>&1; then
    err "node is not installed (needed for CLI). See https://nodejs.org/"
    exit 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    err "npm is not installed (needed for CLI)."
    exit 1
  fi
fi
ok "Prerequisites OK"

# --- 2. Start service ---
if [ "$START_SVC" = true ]; then
  log "Starting self-hosted Firecrawl stack..."
  "$SCRIPT_DIR/self-host.sh"
  # Wait for readiness (self-host.sh already does this, but be safe)
  log "Waiting for API readiness..."
  MAX_WAIT=180
  ELAPSED=0
  while [ $ELAPSED -lt $MAX_WAIT ]; do
    if curl -fsS "$API_URL/v0/health/readiness" >/dev/null 2>&1; then
      ok "API is ready at $API_URL"
      break
    fi
    sleep 3
    ELAPSED=$((ELAPSED + 3))
  done
  if [ $ELAPSED -ge $MAX_WAIT ]; then
    warn "Timed out waiting for API. Check 'docker compose logs -f api'"
  fi
fi

# --- 3. Install CLI ---
if [ "$INSTALL_CLI" = true ]; then
  log "Installing Firecrawl CLI..."
  if command -v firecrawl >/dev/null 2>&1; then
    ok "Firecrawl CLI already installed: $(firecrawl --version 2>&1 | head -1)"
  else
    npm install -g firecrawl-cli
    ok "Firecrawl CLI installed"
  fi
fi

# --- 4. Install skills ---
log "Installing self-hosted agent skills..."

SKILLS_SRC="$SCRIPT_DIR/self-hosted-skills"
SKILLS_DST="$HOME/.agents/skills"
mkdir -p "$SKILLS_DST"

# Copy skill directories (overwrite if exists)
for skill_dir in "$SKILLS_SRC"/*/; do
  skill_name="$(basename "$skill_dir")"
  rm -rf "$SKILLS_DST/$skill_name"
  cp -r "$skill_dir" "$SKILLS_DST/$skill_name"
done
ok "Skills installed to $SKILLS_DST"

# Symlink into ~/.claude/skills/ (create if missing)
CLAUDE_SKILLS="$HOME/.claude/skills"
if [ -d "$CLAUDE_SKILLS" ] || mkdir -p "$CLAUDE_SKILLS"; then
  for skill_dir in "$SKILLS_SRC"/*/; do
    skill_name="$(basename "$skill_dir")"
    link="$CLAUDE_SKILLS/$skill_name"
    # Remove existing (dangling or not) and recreate
    rm -f "$link"
    ln -s "$SKILLS_DST/$skill_name" "$link"
  done
  ok "Skills symlinked into $CLAUDE_SKILLS"
fi

# --- 5. Add env var to shell rc ---
log "Configuring FIRECRAWL_API_URL..."

# Detect shell rc file
if [ -n "${ZSH_VERSION:-}" ] || [ -f "$HOME/.zshrc" ]; then
  RC_FILE="$HOME/.zshrc"
elif [ -f "$HOME/.bashrc" ]; then
  RC_FILE="$HOME/.bashrc"
else
  RC_FILE="$HOME/.profile"
fi

ENV_LINE="export FIRECRAWL_API_URL=$API_URL"
if grep -qF "FIRECRAWL_API_URL" "$RC_FILE" 2>/dev/null; then
  # Update existing line
  sed -i "s|.*FIRECRAWL_API_URL.*|$ENV_LINE|" "$RC_FILE"
  ok "Updated FIRECRAWL_API_URL in $RC_FILE"
else
  {
    echo ""
    echo "# --- Firecrawl (self-hosted, free) ---"
    echo "# Point CLI/SDKs at the local free instance. No API key needed."
    echo "$ENV_LINE"
  } >> "$RC_FILE"
  ok "Added FIRECRAWL_API_URL to $RC_FILE"
fi

# Export for current session
export FIRECRAWL_API_URL="$API_URL"

# --- 6. Verify ---
echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  Firecrawl Free — Setup Complete${NC}"
echo -e "${GREEN}============================================================${NC}"
echo ""
echo -e "  API URL:        ${BLUE}$API_URL${NC}"
echo -e "  Skills dir:     ${BLUE}$SKILLS_DST${NC}"
echo -e "  Shell config:   ${BLUE}$RC_FILE${NC} (restart your shell or run: source $RC_FILE)"
echo ""

if [ "$INSTALL_CLI" = true ]; then
  echo -e "  ${YELLOW}Verifying CLI...${NC}"
  if firecrawl scrape https://example.com --format markdown 2>&1 | grep -q "Example Domain"; then
    ok "CLI scrape test passed! 🎉"
  else
    warn "CLI scrape test failed — check that the service is running."
  fi
fi

echo ""
echo -e "  ${YELLOW}Try it:${NC}"
echo -e "    firecrawl search \"your query\""
echo -e "    firecrawl scrape https://example.com -o page.md"
echo -e "    firecrawl crawl https://example.com --limit 10 --wait"
echo ""
echo -e "  ${YELLOW}Stop service:${NC}  docker compose down"
echo -e "  ${YELLOW}View logs:${NC}     docker compose logs -f api"
echo ""
