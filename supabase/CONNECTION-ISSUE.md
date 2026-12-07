# Supabase CLI — DB Connection Issue

## Symptoms

`supabase db pull` fails with TLS timeout:
```
failed to connect to postgres: failed to connect to `host=aws-1-ap-south-1.pooler.supabase.com user=postgres.bgwzvaprkorvfzxdigpj database=postgres`: tls error (read tcp 10.2.0.2:60539->13.200.110.68:5432: i/o timeout)
```

## What Works

- **REST API is reachable**: `curl https://bgwzvaprkorvfzxdigpj.supabase.co/rest/v1/` returns HTTP 401 (expected — no valid API key in test). Project is **live and healthy**.
- **TCP ports are open**: PowerShell `Test-NetConnection` succeeds on both ports:
  - `aws-1-ap-south-1.pooler.supabase.com:5432` → `TcpTestSucceeded: True`
  - `aws-1-ap-south-1.pooler.supabase.co:6543` → `TcpTestSucceeded: True`

## What Fails

- **TLS handshake times out**: TCP connection establishes but TLS negotiation never completes. The Go runtime inside `supabase CLI` connects, sends `StartupMessage`, waits, retries, then the remote host forcibly closes the connection.
- **Direct DB hostname unresolvable**: `db.bgwzvaprkorvfzxdigpj.supabase.co` returns DNS "no such host". Only the pooler hostname resolves.

## Debug Output

```
Loading project ref from file: supabase\.temp\project-ref
Using connection pooler: postgresql://postgres.bgwzvaprkorvfzxdigpj@aws-1-ap-south-1.pooler.supabase.com:5432/postgres
Using database password from env var...
Connecting to remote database...
PG Send: {"Type":"StartupMessage","ProtocolVersion":196608,"Parameters":{"database":"postgres","user":"postgres.bgwzvaprkorvfzxdigpj"}}
PG Send: {"Type":"StartupMessage","ProtocolVersion":196608,"Parameters":{"database":"postgres","user":"postgres.bgwzvaprkorvfzxdigpj"}}
panic: read tcp 10.2.0.2:62038->3.109.171.244:5432: wsarecv: An existing connection was forcibly closed by the remote host.
```

## Solution

The TLS timeout is intermittent and network-specific. Substantively:

- **Raw `pg` (what `scripts/apply_migrations.mjs` uses)** works on either port. Runners rewrite `:5432` → `:6543` only because the original failure was seen there.
- **Supabase CLI maintenance commands (`migration list`, `db push`)** must use **port 5432**. On 6543 they fail with `prepared statement "lrupsc_1_0" already exists (SQLSTATE 42P05)` — that port pools transactions, so the CLI's prepared statements collide. Verified on this project: `migration list` on 6543 fails, the same command on 5432 returns the full history.

```bash
# CLI commands: force session-mode pooling on 5432
supabase migration list --db-url "postgresql://postgres.<ref>:[YOUR_PASSWORD]@aws-1-ap-south-1.pooler.supabase.com:5432/postgres"
```

*Note: Replace `<ref>` and `[YOUR_PASSWORD]` with the live project's values.*

### Why this works
Port 5432 routes to the **Session Pooler** (prepared statements supported), 6543 to the **Transaction Pooler**. The original TLS drop affected the session path on that network; the 6543 rewrite was the immediate workaround, but it is the wrong port for CLI queries.

## Known environment traps (verified 2026-12-08)

1. **The CLI link points at the wrong project.** `.env` `SUPABASE_DB_URL` is the live project
   (`xflxiilggdxwikndxnwq`), while `supabase/.temp/project-ref` + the CLI link resolve to
   `aizlscbdtsdhvakkqbqq` (`go4bite-demo`). **Never run `--linked` DB operations here** — always
   pass `--db-url` with the live connection string, and confirm the ref before writing.
2. **`supabase/config.toml` uses a v3-only key (`[local_smtp]`) while the installed CLI is
   v2.98.2.** Commands that parse project config abort with
   `'config.config' has invalid keys: local_smtp`. Until the CLI is upgraded, run maintenance
   commands from a scratch directory that contains a copy of `supabase/migrations` (and no
   `config.toml`):

   ```bash
   WD=$(mktemp -d)
   mkdir -p "$WD/supabase/migrations"
   cp supabase/migrations/*.sql "$WD/supabase/migrations/"
   (cd "$WD" && supabase migration list --db-url "$LIVE_DB_URL")
   ```

## Migration Mismatch Note

Legacy history was reconciled on 2026-12-08: all 129 local migrations are recorded in
`supabase_migrations.schema_migrations` (before: 110 rows, 19 unrecorded). Four migrations that
had genuinely never run were executed first, in order, then all 19 versions were recorded with
`supabase migration repair --status applied`. `migration list` now shows zero drift and
`db push --dry-run` reports *"Remote database is up to date."*

`scripts/apply_migrations.mjs` now reads the ledger, skips recorded versions, and inserts the
ledger row in the same transaction as the SQL, so this cannot silently recur. Never run
`supabase db push --include-all` before repairing history — it re-executes unrecorded SQL.

An unreconciled database reports
`The remote database's migration history does not match local files in supabase\migrations directory.`
Record each version you have verified as present with
`supabase migration repair --status applied <VERSION>` (see the port-5432 caveat above).
