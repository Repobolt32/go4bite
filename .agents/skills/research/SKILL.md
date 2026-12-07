---
name: research
description: Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when the user wants a topic researched, docs or API facts gathered, or reading legwork delegated to a background agent.
---

Spin up a **background agent** to do the research, so you keep working while it reads.

Its job:

1. Investigate the question against **primary sources** (official docs, source code, specs, first-party APIs), not a secondary write-up of them. Follow every claim back to the source that owns it.
2. Write the findings to a single Markdown file, citing each claim's source.
3. Save it where the repo already keeps such notes; match the existing convention, and if there is none, put it somewhere sensible and say where.

## Search tooling on this machine

Built-in `WebSearch` is **broken** here: requests go through the opencode.ai gateway, which never runs Anthropic's server-side search backend — results come back as model prose, zero real searches. Never use it for this skill.

- Search: `tvly search "<query>" --max-results 5 --json`
- Read a known URL: `tvly extract <url>`
- Health check: `tvly --status --json` (expect `"authenticated": true`)
- Platform sources (Reddit, X/Twitter, YouTube, GitHub code, 小红书): use the `agent-reach` skill.
- `WebFetch` still works for URLs you already have.

## Briefing the background agent

The subagent starts with none of your context. Its brief must state: the question, the primary sources to prefer, "use Tavily, not WebSearch", the output file path, and that every claim carries its source. If a claim cannot be verified, it must say `[unverified]` rather than assert it.
