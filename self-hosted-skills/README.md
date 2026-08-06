# Self-Hosted Firecrawl Skills

Agent skills for using the **free, self-hosted** Firecrawl instance (no API key,
no credits, no billing). These are adapted from the official
[firecrawl/cli](https://github.com/firecrawl/cli) skills to work with a local
deployment at `http://localhost:3002`.

## What's different from the official skills

- **No API key required** — `USE_DB_AUTHENTICATION=false` is the default
- **No credits** — everything is free and unlimited (hardware-permitting)
- **FREE_MODE aware** — documents which features are unavailable when
  `FREE_MODE=true` (interact, agent, monitor, extract, screenshots)
- **Local API URL** — points to `http://localhost:3002` instead of the cloud

## Available skills

| Skill | Description |
|-------|-------------|
| `firecrawl` | Main skill — workflow, prerequisites, FREE_MODE limitations |
| `firecrawl-scrape` | Extract markdown from a URL |
| `firecrawl-search` | Web search with optional content scraping |
| `firecrawl-crawl` | Bulk extract from a site section |
| `firecrawl-map` | Discover URLs on a site |
| `firecrawl-parse` | Convert local files (PDF, DOCX, etc.) to markdown |

## Installation

### Option A: Install the official CLI + these skills

```bash
# 1. Install the CLI
npm install -g firecrawl-cli

# 2. Point it at your local instance
export FIRECRAWL_API_URL=http://localhost:3002

# 3. Copy skills into your agent's skills directory
#    (Claude Code example — adjust path for your agent)
cp -r self-hosted-skills/* ~/.claude/skills/
```

### Option B: Use the official skills (they work too)

The official `firecrawl/cli` skills also work with self-hosted — just set
`FIRECRAWL_API_URL=http://localhost:3002`. They mention credits and API keys,
but those don't apply to your free local instance.

```bash
npx -y skills add firecrawl/cli --yes
export FIRECRAWL_API_URL=http://localhost:3002
```

## Verify

```bash
firecrawl --status
firecrawl scrape https://example.com -o /tmp/test.md
```
