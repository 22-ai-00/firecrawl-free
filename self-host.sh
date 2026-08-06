#!/usr/bin/env bash
#
# self-host.sh — One-command bootstrap for a free, keyless Firecrawl instance.
#
# What it does:
#   1. Creates a .env file from the minimal free template (if none exists).
#   2. Builds and starts the docker compose stack (api + playwright + redis + postgres).
#   3. Waits for the /v0/health/readiness endpoint to report ready.
#   4. Prints the API URL and a copy-paste curl for your first scrape.
#
# Usage:
#   ./self-host.sh            # start in background
#   ./self-host.sh --foreground   # follow logs (Ctrl-C to stop)
#
# Requirements: docker + docker compose (v2).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PORT="${PORT:-3002}"
ENV_FILE="$SCRIPT_DIR/.env"
MINIMAL_ENV="$SCRIPT_DIR/.env.example.minimal"

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

log()  { echo -e "${BLUE}[self-host]${NC} $*"; }
ok()   { echo -e "${GREEN}[self-host]${NC} $*"; }
warn() { echo -e "${YELLOW}[self-host]${NC} $*"; }
err()  { echo -e "${RED}[self-host]${NC} $*" >&2; }

# --- 1. Check prerequisites ---
if ! command -v docker >/dev/null 2>&1; then
  err "docker is not installed. See https://docs.docker.com/get-docker/"
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  err "docker compose (v2) is not available. See https://docs.docker.com/compose/install/"
  exit 1
fi

# --- 2. Create .env from minimal template if missing ---
if [ ! -f "$ENV_FILE" ]; then
  if [ -f "$MINIMAL_ENV" ]; then
    log "No .env found — creating one from the minimal free template ($MINIMAL_ENV)"
    cp "$MINIMAL_ENV" "$ENV_FILE"
    ok "Created .env. Edit it to add AI keys (Ollama/OpenAI) or a proxy if needed."
  else
    warn "No .env and no $MINIMAL_ENV found — docker compose will use its own defaults."
  fi
else
  log "Using existing .env"
fi

# --- 3. Build & start ---
MODE="${1:-detach}"
if [ "$MODE" = "--foreground" ] || [ "$MODE" = "-f" ]; then
  log "Starting stack in foreground (Ctrl-C to stop)..."
  docker compose up --build
else
  log "Building and starting stack in background..."
  docker compose up --build -d
fi

# --- 4. Wait for readiness ---
if [ "$MODE" != "--foreground" ] && [ "$MODE" != "-f" ]; then
  echo ""
  log "Waiting for Firecrawl to become ready at http://localhost:$PORT ..."
  MAX_WAIT=180
  ELAPSED=0
  while [ $ELAPSED -lt $MAX_WAIT ]; do
    if curl -fsS "http://localhost:$PORT/v0/health/readiness" >/dev/null 2>&1; then
      ok "Firecrawl is ready! 🎉"
      break
    fi
    sleep 3
    ELAPSED=$((ELAPSED + 3))
    printf "."
  done
  echo ""

  if [ $ELAPSED -ge $MAX_WAIT ]; then
    warn "Timed out waiting for readiness after ${MAX_WAIT}s."
    warn "Check logs with: docker compose logs -f api"
    warn "You can still try scraping once the api container is healthy."
  fi

  # --- 5. Print next steps ---
  echo ""
  echo -e "${GREEN}============================================================${NC}"
  echo -e "${GREEN}  Firecrawl is running (free, keyless mode)${NC}"
  echo -e "${GREEN}============================================================${NC}"
  echo ""
  echo -e "  API base URL:  ${BLUE}http://localhost:$PORT${NC}"
  echo -e "  Admin UI:      ${BLUE}http://localhost:$PORT/admin/${BULL_AUTH_KEY:-local-only-change-me}/queues${NC}"
  echo ""
  echo -e "  ${YELLOW}Your first scrape:${NC}"
  echo -e "  curl -X POST http://localhost:$PORT/v1/scrape \\"
  echo -e "    -H 'Content-Type: application/json' \\"
  echo -e "    -d '{\"url\":\"https://example.com\",\"formats\":[\"markdown\"]}'"
  echo ""
  echo -e "  ${YELLOW}Crawl a site:${NC}"
  echo -e "  curl -X POST http://localhost:$PORT/v1/crawl \\"
  echo -e "    -H 'Content-Type: application/json' \\"
  echo -e "    -d '{\"url\":\"https://firecrawl.dev\"}'"
  echo ""
  echo -e "  ${YELLOW}What works for free (no API key needed):${NC}"
  echo -e "    ✓ scrape / crawl / map (JS pages via Playwright)"
  echo -e "    ✓ /search (DuckDuckGo by default; SearXNG for better results)"
  echo -e "    ✓ /extract & JSON mode (with Ollama or your own LLM key)"
  echo -e "    ✗ fire-engine anti-bot/stealth (cloud only — use a proxy instead)"
  echo -e "    ✗ index cache (cloud only)"
  echo ""
  echo -e "  ${YELLOW}Enable AI (optional, free with Ollama):${NC}"
  echo -e "    Set OLLAMA_BASE_URL=http://host.docker.internal:11434/api in .env"
  echo -e "    and MODEL_NAME to a model you've pulled (e.g. llama3.1:8b)."
  echo ""
  echo -e "  ${YELLOW}Enable better search (optional, free with SearXNG):${NC}"
  echo -e "    Set SEARXNG_ENDPOINT=http://host.docker.internal:8080 in .env"
  echo ""
  echo -e "  ${YELLOW}Stop the stack:${NC}  docker compose down"
  echo -e "  ${YELLOW}Follow logs:${NC}    docker compose logs -f api"
  echo ""

  # --- 6. Offer CLI + skills setup ---
  echo -e "${BLUE}============================================================${NC}"
  echo -e "${BLUE}  CLI & Agent Skills (optional)${NC}"
  echo -e "${BLUE}============================================================${NC}"
  echo ""
  echo -e "  The official Firecrawl CLI works with this local instance."
  echo -e "  No API key needed — just point it at localhost:$PORT."
  echo ""
  echo -e "  ${YELLOW}Install CLI:${NC}"
  echo -e "    npm install -g firecrawl-cli"
  echo -e "    export FIRECRAWL_API_URL=http://localhost:$PORT"
  echo -e "    firecrawl scrape https://example.com -o page.md"
  echo ""
  echo -e "  ${YELLOW}Install agent skills (Claude Code, Cursor, etc.):${NC}"
  echo -e "    # Option A: self-hosted skills (no credit/key language)"
  echo -e "    cp -r self-hosted-skills/* ~/.claude/skills/"
  echo -e ""
  echo -e "    # Option B: official skills (also work, just ignore credit mentions)"
  echo -e "    npx -y skills add firecrawl/cli --yes"
  echo -e "    export FIRECRAWL_API_URL=http://localhost:$PORT"
  echo ""
  echo -e "  ${YELLOW}MCP server (for AI agents):${NC}"
  echo -e "    npx -y firecrawl-mcp"
  echo -e "    # Set FIRECRAWL_API_URL=http://localhost:$PORT in its env"
  echo ""
fi
