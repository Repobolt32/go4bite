---
name: github-agent-pipeline
description: Set up, wire, and debug autonomous Claude Code GitHub Actions pipelines (claude-code-action): gateway/API/oauth auth, label and @claude triggers, frontier guards, safe gh issue + Agent Brief publishing, and run forensics for skipped jobs, 0-second YAML failures, and "successful" no-op runs. Use when a bot should implement issues in CI, or when an Actions run did nothing despite reporting success.
---

# GitHub Actions agent pipeline

Two failure classes dominate these setups: **publishing** (the issue or Agent Brief content never actually exists, so a correctly working agent does nothing) and **dispatch** (the workflow never starts, or a guard skips it). Both get reported as "the bot is broken"; usually neither is. Diagnose in this order: content first, run second.

## 1. Publish content — then verify it exists

`gh` has **no stdin shorthand for `--body`**. `--body -` stores the literal string `-`; it does NOT read stdin. The stdin form is `--body-file -`:

```bash
# WRONG — issue body / comment becomes literally "-"
gh issue create  --title "T" --body - <<'EOF' ... EOF
gh issue comment 12 --body - <<'EOF' ... EOF

# RIGHT — reads stdin
gh issue create  --title "T" --body-file - <<'EOF' ... EOF
gh issue edit 12 --body-file - <<'EOF' ... EOF
gh issue comment 12 --body-file - <<'EOF' ... EOF
```

Rules:

- After ANY bulk publish, read back every artifact: `gh issue view <n> --json body` and `--json comments`. A created issue is not a correct issue.
- Verify by content, not presence. Body exactly `-`, an empty body, or a missing "Agent Brief" comment are all silent publishing failures that only surface later as a bot no-op.
- If a run says "no Agent Brief found", believe it and check the raw body/comment first, before touching the workflow.
- Delete junk artifacts (comments whose body is exactly `-`):
  `gh api repos/{o}/{r}/issues/<n>/comments --jq '.[] | select(.body=="-") | .id'` then `gh api -X DELETE repos/{o}/{r}/issues/comments/<id>`.

## 2. Workflow setup checklist (claude-code-action)

Template: [references/claude-workflow-template.yml](references/claude-workflow-template.yml).

1. **On the default branch.** Issue/comment events only run the workflow version present on the default branch.
2. **Claude GitHub App installed** on the repo, with workflow permissions `contents/pull-requests/issues: write` (`id-token: write` if OIDC).
3. **Auth — exactly one mode:**
   - `anthropic_api_key:` secret for API-key billing;
   - `claude_code_oauth_token:` from `claude setup-token` for Pro/Max;
   - **gateway**: same key input as API key, plus job `env`: `ANTHROPIC_BASE_URL`, optional `ANTHROPIC_CUSTOM_HEADERS`, `API_TIMEOUT_MS`. Confirm the gateway is Anthropic-API-compatible before blaming the action.
4. **Triggers.** `issues: [labeled]` fires for the label named in `label_trigger` (default `claude`) — gate your own label in the job `if:`. `issue_comment` / `pull_request_review*` fire only when the body contains `trigger_phrase` (default `@claude`). **Automation mode comes from the `prompt` input**; without it the action waits for interactive instructions.
5. **Guards** (job-level, cheap, readable):
   - spec/reference issues: skip by label;
   - frontier discipline: skip when native blockers exist — `gh api repos/{o}/{r}/issues/<n> --jq '.issue_dependencies_summary.blocked_by // 0'`;
   - concurrency: a **per-ticket** group, e.g. `group: claude-${{ github.event.issue.number || github.run_id }}` with `cancel-in-progress: false`. Duplicate runs for one ticket serialize; independent tickets run in parallel. A single global group keeps only one pending run and silently cancels the rest.
6. **The brief is the contract.** The `prompt` must say "work from the Agent Brief comment; if absent, stop and say so". A good agent then fails loudly instead of guessing — but that only works if the brief exists (§1).
7. **Model + effort.** Pass an explicit model id the gateway serves (copy it from the provider's model picker; a guessed alias may 404 or map to something unexpected), optionally with `--effort low|medium|high|xhigh|max` (verify the flag exists in your CLI version). The action runs **one model for the whole session** — planning, editing, and the PR write-up included. There is no per-phase rotation unless you configure one (`--fallback-model`, or a subagent model env var on the runner); verify the action honors such an env before relying on it.

### YAML pitfall that masquerades as a broken action

An unquoted scalar containing `: ` (colon + space) is invalid YAML. The push run fails in **~0 seconds** with "invalid workflow file", zero steps:

```yaml
# WRONG — parses as a nested mapping, workflow rejected
ANTHROPIC_CUSTOM_HEADERS: x-opencode-plugin: opencode-console/0.1.16
# RIGHT
ANTHROPIC_CUSTOM_HEADERS: "x-opencode-plugin: opencode-console/0.1.16"
```

Quote every env value containing a colon (headers especially). If a run dies in 0s, suspect this before anything else.

## 3. Run forensics: "it ran and did nothing"

Commands and payloads: [references/run-debugging.md](references/run-debugging.md). Symptom → first check:

| Symptom | First check | Usual cause |
|---|---|---|
| Run failed in ~0s, no steps | `gh run view <id>` | invalid workflow YAML (unquoted `: `) |
| Job "skipped", no steps/logs/annotations | job `if:` vs event payload | trigger gate didn't match: label name, missing `@claude`, spec label, open blockers |
| Run title is a foreign issue's title | `display_title` semantics | `issue_comment` runs are titled after the attached issue — the event belonged to that issue (maybe bot-created); find it before assuming the wrong issue fired |
| Run green, no PR, no comment | read the bot's issue comment; `gh pr list --search "Closes #<n>"` | no-op success: agent was blocked (e.g. empty brief), or stopped for a real reason |
| Failed in ~3 min; result JSON shows `num_turns: 1`, `total_cost_usd: 0`, `modelUsage: {}` | key/gateway validity at that moment | first API call rejected: deleted/expired key or unserved model id. The error text is hidden when `show_full_output: false` — enable it before re-running |
| Two runs, one cancelled | concurrency group / `cancel-in-progress` | expected if `false`? then it wasn't cancellation — check annotations |
| No runs at all, workflow not in UI | default branch? App? Actions enabled? | workflow never registered |

Hard rules:

- **`success` ≠ work done.** claude-code-action exits 0 when the agent declines gracefully — including "Blocked: no Agent Brief found". Always verify the outcome artifact: a PR (`gh pr list --search "Closes #N"`), a comment, or nothing.
- **Skipped jobs carry no steps, logs, or annotations.** Don't hunt for logs that cannot exist; evaluate the `if:` expression against the event instead.
- **event → payload:** `issues[labeled]` → `github.event.issue` + `github.event.label.name`; `issue_comment[created]` → `github.event.issue` + `github.event.comment.body`. There is no `github.event.issue` on `pull_request_review*`.
- A finish under ~1 minute for a coding agent is suspicious: read the agent's final comment first; it usually names the blocker in one sentence.

## 4. Definition of verified

Before telling anyone the pipeline works:

- [ ] `gh issue view` shows real bodies (not `-`) and every ticket has an Agent Brief comment.
- [ ] `gh run list --workflow <file>` shows a completed run whose job was **not** skipped.
- [ ] The run produced the expected artifact (PR with `Closes #N`, or a comment naming a real blocker).
- [ ] Guards proven both ways: spec issue skipped, blocked ticket skipped, unblocked ticket proceeds.
