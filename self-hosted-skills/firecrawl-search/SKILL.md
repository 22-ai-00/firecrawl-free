---
name: firecrawl-search
description: |
  Web search with full page content extraction. Use this skill whenever the user
  asks to search the web, find articles, research a topic, look something up,
  find recent news, discover sources, or says "search for", "find me", "look up",
  or "find articles about". Returns real search results with optional full-page
  markdown — not just snippets. Free and unlimited on self-hosted — no credits,
  no API key. Uses DuckDuckGo by default; SearXNG optional.
allowed-tools:
  - Bash(firecrawl *)
  - Bash(npx firecrawl *)
---

# firecrawl search

Web search with optional content scraping. Returns search results as JSON,
optionally with full page content.

## When to use

- You don't have a specific URL yet
- You need to find pages, answer questions, or discover sources
- Step 1 in the workflow: **search** → scrape → map → crawl

## Quick start

```bash
# Basic search
firecrawl search "your query" -o .firecrawl/result.json --json

# Search and scrape full page content from results
firecrawl search "your query" --scrape -o .firecrawl/scraped.json --json

# Limit number of results
firecrawl search "your query" --limit 5 -o .firecrawl/result.json --json
```

## Options

| Option                | Description                                   |
| --------------------- | --------------------------------------------- |
| `--limit <n>`         | Max number of results                         |
| `--scrape`            | Also scrape full page content for each result |
| `--scrape-formats`    | Formats when scraping (default: markdown)     |
| `-o, --output <path>` | Output file path                              |
| `--json`              | Output as JSON                                |

## Tips

- **`--scrape` fetches full content** — don't re-scrape URLs from search results.
- Always write results to `.firecrawl/` with `-o` to avoid context window bloat.
- Use `jq` to extract URLs or titles: `jq -r '.data.web[].url' .firecrawl/search.json`
- Naming convention: `.firecrawl/search-{query}.json`

## FREE_MODE note

`--sources`, `--categories`, `--tbs`, `--location`, `--country` filters may not
all be supported by the free DuckDuckGo backend. `--categories developer`
(fire-engine index) is disabled in FREE_MODE. Basic web search always works.

## See also

- [firecrawl-scrape](../firecrawl-scrape/SKILL.md) — scrape a specific URL
- [firecrawl-map](../firecrawl-map/SKILL.md) — discover URLs within a site
- [firecrawl-crawl](../firecrawl-crawl/SKILL.md) — bulk extract from a site
