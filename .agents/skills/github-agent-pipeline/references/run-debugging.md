# Run debugging runbook

Commands assume `gh` authenticated and `{R}` = `owner/repo` (inside the clone, drop `-R`).

## 1. Find the run

```bash
gh run list --workflow=claude.yml --limit 10 \
  --json databaseId,status,conclusion,displayTitle,event,headBranch,createdAt
```

Read it right:

- `event` — which trigger produced it.
- `displayTitle` — for `issue_comment` runs this is the **attached issue's title**, not
  the comment. A surprising title means the comment belonged to that issue (which may
  have been created by some other tool). Find and read that issue before concluding
  your workflow mis-fired.
- `createdAt` — a run can appear seconds after the comment; a push-event run with the
  same workflow validates the YAML independently.

## 2. Classify the failure

```bash
gh run view <id> --json event,status,conclusion,displayTitle,headSha,path,jobs
```

| Observation | Meaning | Next step |
|---|---|---|
| `conclusion: failure`, `jobs: []` or job with no steps, duration ~0s | workflow file invalid — parse error (unquoted value containing `: `, bad indentation) | fix YAML, replay: push the fix; validate with non-empty env values |
| job `conclusion: skipped`, no steps | job-level `if:` false for this event | dump the event payload and evaluate the expression against it |
| job `conclusion: cancelled` | concurrency group replaced it, or runner lost | check `concurrency.cancel-in-progress`; if `false`, check annotations for runner errors |
| job ran, action step ran, conclusion success | agent executed — verify work (below) | read the agent's final issue comment |
| job failed after ~3 min; result JSON shows `num_turns: 1`, `total_cost_usd: 0`, `modelUsage: {}` | first API call rejected — key deleted/expired, or model id not served | verify the secret/key and the exact `--model` id; `show_full_output: false` hides the API error text |

Job annotations (only exist when the job actually ran):

```bash
gh run view <id> --json jobs --jq '.jobs[] | {name, conclusion, annotations}'
gh api repos/{R}/actions/runs/<id>/jobs --jq '.jobs[] | {name, conclusion, steps: [.steps[]? | {name, conclusion}]}'
```

`gh run view <id> --log` returns nothing for skipped jobs — that is not evidence of a
bug, just of a skip.

## 3. Validate a skip against the payload

The job `if:` gates on:

- `github.event_name` — issues vs issue_comment vs review events;
- `github.event.label.name` for `issues[labeled]`;
- `contains(github.event.comment.body, '@claude')` for `issue_comment`;
- for our own guards: issue labels (`spec`) and `issue_dependencies_summary.blocked_by`.

Check the live issue state the guard would have seen:

```bash
gh api repos/{R}/issues/<n> --jq '{labels: [.labels[].name], blocked_by: .issue_dependencies_summary}'
```

Common mismatches: label spelled differently (`ready-for-agent` vs `ready for agent`);
comment edited after the event (the event payload keeps the original body); bot comments
do not contain `@claude` even if the workflow's own template text does.

## 4. Verify a "successful" run actually worked

The action reports success when the agent completes or declines gracefully. Check the
artifacts, not the conclusion:

```bash
gh pr list --search "Closes #<n>" --state all --json number,title,state
gh issue view <n> --json comments --jq '.comments[-3:][].body'
```

Classic no-op: the agent posts "Blocked: no Agent Brief found …" and exits 0. That is
correct agent behavior and a **publishing** failure upstream — see the SKILL.md §1
`--body-file -` pitfall. Repair the issue content, then re-trigger with a new `@claude`
comment (you cannot re-fire a label event without removing and re-adding the label).

Silent no-op: a run can finish "success" with `num_turns > 1` and real cost but **no
artifact and no comment** — the agent worked and never posted anything (the action only
posts what the agent asks for). Treat "no PR + no comment" as a failed run. Check
`permission_denials_count` in the result JSON (denied tool calls can derail it), and
re-fire with an explicit instruction to post one comment before exiting.

## 5. Sanity checks that rule out infrastructure

- Workflow file exists on the **default branch** (issue/comment events only use that copy).
- Claude GitHub App installed and granted repo access.
- Repo Actions enabled; secrets (`ANTHROPIC_API_KEY`, gateway vars) present at the right scope
  (`gh secret list`).
- Gateway reachable and Anthropic-API-compatible: the same key/env used locally in
  Claude Code settings should work; `API_TIMEOUT_MS` high enough for long runs.
- Trigger phrase matches exactly (default `@claude`; mention inside a bot-posted comment
  still counts only if the body truly contains the string).
