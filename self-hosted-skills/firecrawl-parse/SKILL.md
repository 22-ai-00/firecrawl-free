---
name: firecrawl-parse
description: |
  Extract and convert the contents of any local file — such as PDF, DOCX, DOC,
  ODT, RTF, XLSX, XLS, or HTML — into clean, well-formatted markdown saved to
  disk. Use this skill whenever the user requests to parse, read, or extract
  information from a file on their computer, including phrases like "parse this
  PDF", "convert this document", "read this file", "extract text from", or when
  a local file path (not a URL) is provided. Free on self-hosted — no credits.
allowed-tools:
  - Bash(firecrawl *)
  - Bash(npx firecrawl *)
---

# firecrawl parse

Parse a local file (HTML, PDF, DOCX, DOC, ODT, RTF, XLSX, XLS) into markdown,
HTML, links, JSON, and more.

## When to use

- You have a local file (not a URL) and want its content
- The user says "parse this PDF", "convert this document", "read this file"
- Step 0 (before web workflow) — handle local files first

## Quick start

```bash
# Parse a PDF to markdown
firecrawl parse document.pdf -o .firecrawl/document.md

# Parse with multiple formats
firecrawl parse document.pdf --format markdown,links -o .firecrawl/document.json

# Parse a Word document
firecrawl parse report.docx -o .firecrawl/report.md
```

## Options

| Option                   | Description                                                      |
| ------------------------ | ---------------------------------------------------------------- |
| `-f, --format <formats>` | Output formats: markdown, html, links, json                      |
| `-o, --output <path>`    | Output file path                                                 |

## Tips

- Single format outputs raw content. Multiple formats output JSON.
- Great for converting downloaded PDFs or docs into LLM-readable markdown.

## See also

- [firecrawl-scrape](../firecrawl-scrape/SKILL.md) — scrape a URL instead of a local file
