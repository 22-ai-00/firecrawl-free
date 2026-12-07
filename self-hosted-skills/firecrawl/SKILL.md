---
name: firecrawl
description: |
  Search, scrape, crawl, and map websites via a self-hosted Firecrawl instance.
  Use this skill whenever the user wants to search the web, find articles, research
  a topic, scrape a webpage, grab content from a URL, crawl documentation, or
  discover URLs on a site. This is a free, zero-cost, self-hosted deployment —
  no API key required, no credits, no rate limits (beyond what your hardware
  supports). Do NOT trigger for local file operations, git commands, deployments,
  or code editing tasks.
allowed-tools:
  - Bash(firecrawl *)
  - Bash(npx firecrawl *)
---

# Firecrawl CLI (Self-Hosted)

Search, scrape, crawl, and map the web. Returns clean markdown optimized for LLM
context windows. Runs against a local Firecrawl instance at `http://localhost:3002`.

**No API key needed.** No credits. No billing. Everything is free and local.

## Prerequisites

The self-hosted stack must be running. Check with:

```bash
curl -s http://localhost:3002/v0/health/readiness
# {"status":"ready",...}
```

If not running, start it from the firecrawl repo root:

```bash
./self-host.sh
```

The CLI must be installed and pointed at the local instance:

```bash
npm install -g firecrawl-cli
export FIRECRAWL_API_URL=http://localhost:3002
```

Verify availability with `curl -fsS http://localhost:3002/v0/health/readiness` and
run `firecrawl` commands directly (e.g., `firecrawl scrape https://example.com`).
If running in a stripped environment without `FIRECRAWL_API_URL` or
`~/.config/firecrawl-cli/credentials.json`, pass `--api-url http://localhost:3002`.

> **Note (`firecrawl-cli >= 1.30`):** In keyless self-hosted mode,
> `firecrawl --status` and `firecrawl doctor` ALWAYS report `"Not authenticated"` /
> `"API Key not found"` and do **not** display the local API URL. Do **not** use
> `--status` or `doctor` to judge availability, and do **not** run `firecrawl login`.

## Workflow

Follow this escalation pattern:

1. **Search** — No specific URL yet. Find pages, answer questions, discover sources.
2. **Scrape** — Have a URL. Extract its content directly.
3. **Map + Scrape** — Large site or need a specific subpage. Use `map` to find the right URL, then scrape it.
4. **Crawl** — Need bulk content from an entire site section (e.g., all /docs/).

| Need                        | Command     | When                                                      |
| --------------------------- | ----------- | --------------------------------------------------------- |
| Find pages on a topic       | `search`    | No specific URL yet                                       |
| Get a page's content        | `scrape`    | Have a URL, page is static or JS-rendered                 |
| Find URLs within a site     | `map`       | Need to locate a specific subpage                         |
| Bulk extract a site section | `crawl`     | Need many pages (e.g., all /docs/)                        |
| Parse a local file          | `parse`     | File on disk (PDF, DOCX, XLSX, etc.) — not a URL          |

Run `firecrawl <command> --help` for full option details.

## FREE_MODE limitations

If the instance was started with `FREE_MODE=true` (recommended for zero-cost
deployments), these features are **not available** and will return a clear error:

- `interact` / browser actions (clicks, form fills, pagination)
- `agent` (AI-powered structured extraction)
- `monitor` (scheduled recurring scrapes)
- `extract` (AI extraction)
- `screenshot`, `audio`, `video` outputs

Core `scrape`, `search`, `crawl`, `map`, and `parse` work fine without them.

## Output & Organization

Write results to `.firecrawl/` with `-o`. Add `.firecrawl/` to `.gitignore`.
Always quote URLs — shell interprets `?` and `&` as special characters.

```bash
firecrawl search "react hooks" -o .firecrawl/search-react-hooks.json --json
firecrawl scrape "<url>" -o .firecrawl/page.md
```

Never read entire output files at once. Use `grep`, `head`, or incremental reads:

```bash
wc -l .firecrawl/file.md && head -50 .firecrawl/file.md
grep -n "keyword" .firecrawl/file.md
```

## See also

- [firecrawl-search](firecrawl-search/SKILL.md) — find pages when you don't have a URL
- [firecrawl-scrape](firecrawl-scrape/SKILL.md) — scrape a specific URL
- [firecrawl-map](firecrawl-map/SKILL.md) — discover URLs within a site
- [firecrawl-crawl](firecrawl-crawl/SKILL.md) — bulk extract from a site
- [firecrawl-parse](firecrawl-parse/SKILL.md) — parse a local file
