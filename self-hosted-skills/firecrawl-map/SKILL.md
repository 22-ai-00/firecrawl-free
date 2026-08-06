---
name: firecrawl-map
description: |
  Discover and list all URLs on a website, with optional search filtering. Use
  this skill when the user wants to find a specific page on a large site, list
  all URLs, see the site structure, find where something is on a domain, or says
  "map the site", "find the URL for", "what pages are on", or "list all pages".
  Essential when the user knows which site but not which exact page. Free on
  self-hosted — no credits.
allowed-tools:
  - Bash(firecrawl *)
  - Bash(npx firecrawl *)
---

# firecrawl map

Discover and list all URLs on a website. Returns a list of URLs found by
crawling the site's links.

## When to use

- You know the site but not the exact page URL
- You want to see a site's structure
- You need to find where specific content lives
- Step 3 in the workflow: search → scrape → **map** → crawl

## Quick start

```bash
# Map all URLs on a site
firecrawl map "https://example.com" -o .firecrawl/map.json --json

# Limit to a path prefix
firecrawl map "https://example.com" --include-paths /docs -o .firecrawl/docs-map.json --json

# Search for a keyword in URLs
firecrawl map "https://example.com" --search "pricing" -o .firecrawl/map.json --json
```

## Options

| Option                    | Description                                  |
| ------------------------- | -------------------------------------------- |
| `--search <query>`        | Only return URLs matching this query         |
| `--include-paths <paths>` | Only include URLs matching these paths       |
| `--exclude-paths <paths>` | Exclude URLs matching these paths            |
| `--max-depth <n>`         | Max link depth to follow                     |
| `--limit <n>`             | Max number of URLs to return                 |
| `-o, --output <path>`     | Output file path                             |
| `--json`                  | Output as JSON                               |

## Tips

- Use `--search` to filter URLs by keyword — great for finding a specific page.
- Use `--include-paths` to scope to a section (e.g., `/blog`, `/docs`).
- Pair with `scrape`: find the URL with `map`, then scrape it.

## See also

- [firecrawl-scrape](../firecrawl-scrape/SKILL.md) — scrape a specific URL
- [firecrawl-crawl](../firecrawl-crawl/SKILL.md) — bulk extract from a site
