# Runbook — restoring the production database

When: the database is corrupt, a migration or a bad deploy destroyed data, someone
dropped or truncated something, or the VPS is gone. Also: the quarterly drill, which runs
this document verbatim against a scratch host (`runbooks/backup-restore-drill.md`).

**Targets from OPERATIONS §5–6: RTO 4 hours, RPO 30 minutes (D-928).** RPO is bounded by
`archive_timeout` (1800 s) plus upload time, so on a quiet stretch expect to lose up to ~30
minutes of writes; a busy database fills segments sooner and loses less. If you find
yourself losing more, that is the finding, and it goes in the postmortem.

> **Tried on 27 Dec 2026 on two throwaway clusters, not yet on a real server.** §2 to §9 were run
> with PostgreSQL 16.16 and wal-g 3.0.9, configuration outside the data directory as on ours, and
> the archive in a folder. Not tried: Cloudflare R2, the real database's size, §1 and §10 to §12.
> Fix what is wrong here as you go; the quarterly drill (`runbooks/backup-restore-drill.md`) is
> where that should happen.

**Who types what.** You sign in as `d_user`. `sudo` alone is for the system and PostgreSQL,
`sudo -u postgres` for the database's own files, `sudo -iu whyb` for the application.

---

## Ground rules — read these before typing anything

1. **Never restore onto the broken cluster's data directory.** Move it aside; do not
   delete it. It is the forensic record, it is where the pre-restore erasure list lives
   (§8), and twice in this document it is the only copy of something.

   **Nothing but this sentence protects it, and the thing it protects is not recoverable.**
   `/var/lib/postgresql/16/main.broken-<stamp>` is a directory the size of the database,
   sitting on a host somebody is about to be told is low on disk, holding the ONLY record of
   which DPDP erasures completed after the recovery target (§8) — a restore un-erases those
   people, and their certificates say their data is gone. One `rm -rf` and the re-erasure
   list cannot be reconstructed from anywhere: not from the restored cluster (the requests
   post-date its target), not from a backup (same target), not from the audit chain in the
   restored copy. So: **do not reclaim disk by deleting it, and do not let the disk alarm
   talk you into it.** If space is genuinely the problem, `pg_dump` the preserved cluster's
   `deletion_requests` and `dnc_list` tables to a file off this host FIRST, verify
   the file reads back, and only then reclaim. Delete the preserved directory when §8 is
   recorded as done in the incident record, and not before.
2. **Restore to a new directory, and where you can, to a different port or host.** A
   restore that boots in an alternate location is a restore you can inspect before anyone
   depends on it. Cutting over is a separate, later decision.
3. **Nothing of ours writes until §8 is done.** A restored cluster that starts accepting writes before
   it has been verified cannot be redone: new writes make it impossible to try a different
   recovery target.
4. **No PII in tickets, terminals you screenshot, or the incident channel** (hard rule 6).
   Everything below selects ids, counts and timestamps. Where you must confirm a specific
   record, confirm it by id.
5. **Say the time in a format PostgreSQL accepts.** See §2 — this is the single most
   common way a PITR silently lands on the wrong instant.

---

## 0. Which of the three restores is this?

| Symptom | Go to | Chain |
|---|---|---|
| Corruption, bad migration, bad deploy — "put the cluster back to just before 14:32" | §1 onwards | A (wal-g PITR) |
| "Someone dropped `leads` on Tuesday, everything since is fine" | §1 onwards, to a scratch host, then copy the table back (§10 needs chain B, not installed, D-927) | A |
| VPS is gone | §11 | A |
| Cloudflare account is gone | — | **no backup survives it (D-927)** |

Choosing wrong is recoverable but expensive. If a single object was lost and the rest of
the database has three days of good work in it, **do not** whole-cluster PITR to Tuesday —
that discards the three days. Restore to a scratch host (§2 to §7 there) and copy that object back.

## 1. Stop the bleeding

Writes arriving during the restore are writes you will lose or have to reconcile.

First press **Halt all outgoing calls** on the console (Operations, or `runbooks/campaign-stall.md` §1).
It keeps campaigns quiet until the stop below. The restored database will not remember it: §8 stops
them again.

Then see that nothing starts the application behind your back: in GitHub, Settings, Secrets and
variables, Actions, Variables, set `VPS_DEPLOY_ENABLED` to `false` (a push would deploy and start
it), and on the server stop the nightly clean, which removes stopped containers:

```sh
sudo systemctl stop whyb-hygiene.timer whyb-autodeploy.timer 2>/dev/null
# Stop the application, not the database. `-f compose.prod.yml` matters: without it compose reads the
# DEV file, which has no `api`.
sudo -iu whyb docker compose -p whyb -f /var/www/whyb/compose.prod.yml stop api workers workers-bulk voice-runtime
sudo -iu whyb pm2 stop whyb-web
```

**From here nobody's phone is answered and no page opens.** Our own call loop asks the API for each
call and Plivo asks `hooks.whybvoice.com` how to answer, its fallback included, and both are
stopped. A call already under way goes on, and what it leaves is lost with it. (On Bolna the calls
go on; the API reads them back from Bolna afterwards.) Tell the clients.

## 2. Pick the recovery target, and write it in a format PostgreSQL accepts

Get the instant from the incident timeline: the last moment you believe the data was
good. Prefer a few minutes *before* the suspect event, not after — you can always replay
further forward with a second attempt, but you cannot un-replay.

**The trap.** `recovery_target_time` takes `timestamp with time zone` syntax but
**rejects timezone abbreviations**. `'2026-08-12 14:32:00 IST'` is not accepted, and IST is
ambiguous worldwide anyway. Use a numeric offset or a full zone name:

```
recovery_target_time = '2026-08-12 14:32:00+05:30'      # good — IST as an offset
recovery_target_time = '2026-08-12 14:32:00 Asia/Kolkata' # good — full zone name
recovery_target_time = '2026-08-12 09:02:00+00'          # good — the same instant in UTC
recovery_target_time = '2026-08-12 14:32:00 IST'         # REJECTED at startup
```

Stored instants have no zone, and IST is the platform's standard time (D-709). Incident timelines are
usually written in IST. Convert once, deliberately, and paste the same string everywhere
below.

**The newest moment there is** (the server is lost, or the files are damaged and nobody deleted
anything) is NOT written as "now". A target later than the last change in the archive ends in
`FATAL: recovery ended before configured recovery target was reached` and the server stops. Leave
the target out instead (§5 says how): the database then takes everything there is and opens.

Confirm the target is inside the retained window before you start:

```sh
sudo -u postgres wal-g --config /etc/wal-g/walg.json backup-list --pretty
```

If the oldest base backup is *after* your target, the target is unreachable — retention is
35 days (`infra/backup/README.md` §6). Stop and say so; do not restore to the wrong
instant and call it done.

## 3. Preserve what is there now

```sh
sudo systemctl stop whyb-basebackup.timer whyb-backup-health.timer   # §12 starts them again
sudo systemctl stop postgresql      # an orderly stop also sends the last changes to the archive
sudo mv /var/lib/postgresql/16/main /var/lib/postgresql/16/main.broken-$(date -u +%Y%m%dT%H%M%SZ)
sudo install -d -m 0700 -o postgres -g postgres /var/lib/postgresql/16/main
sudo ls -d /var/lib/postgresql/16/main*      # write the name ending in a date down: §8 needs it
```

**Do not delete `main.broken-*` until the postmortem is written and §8 is done.** It is the
only place the post-target erasure list exists.

Check free space first — you need room for both copies:

```sh
df -h /var/lib/postgresql
```

If there is not room, restore to a scratch host instead. Deleting the broken cluster to
make space for its own replacement is how a recoverable incident becomes a permanent one.

## 4. Fetch the base backup

```sh
sudo -u postgres wal-g --config /etc/wal-g/walg.json backup-fetch /var/lib/postgresql/16/main LATEST
```

`LATEST` is right when the target is later than the newest copy, and when there is no target. For an
older target give the name of the newest copy that was made BEFORE it, from the `backup-list` output
above: recovery goes forward from a copy, never back.

## 5. Configure recovery

```sh
sudo -u postgres tee -a /var/lib/postgresql/16/main/postgresql.auto.conf >/dev/null <<'EOF'
restore_command = '/usr/local/bin/wal-g --config /etc/wal-g/walg.json wal-fetch "%f" "%p"'
recovery_target_time = '<<the string from §2>>'
recovery_target_action = 'pause'
recovery_target_inclusive = on
EOF

# PostgreSQL 12+ enters archive recovery because this file exists. Without it the server
# starts normally, ignores every setting above, and you have restored a stale base backup
# with no replay — which looks like a successful restore until someone checks the data.
sudo -u postgres touch /var/lib/postgresql/16/main/recovery.signal
```

For **the newest moment there is**, leave out the three `recovery_target_…` lines and keep
`restore_command` and `recovery.signal`. There is no pause then: the database opens for writing by
itself at the end. Nothing writes to it while the application is stopped.

**`recovery_target_action = 'pause'` is not a default and not optional here.** It stops the
cluster at the target in a read-only state so §7 can inspect it *before* anything is
irreversible. `'promote'` makes the server writable at the target — at which point choosing
a different target means starting this runbook again from §3.

## 6. Start it and watch the log

```sh
sudo systemctl start postgresql
sudo -u postgres tail -f /var/log/postgresql/postgresql-16-main.log
```

What you are looking for, in order: `starting point-in-time recovery to <target>`,
`restored log file ... from archive` repeating, then `recovery stopping before/after ...`
and `pausing at the end of recovery`. (`ERROR: ... Archive '00000002.history' does not exist` and
the same for the piece after the last one are wal-g saying that there is no more: normal.)

Failure modes and what they mean:

- **`restore_command` fails on a segment (exit 74 from wal-g = archive unavailable).**
  A missing tail is the end of the chain, and normal when there is no target. A gap
  in the *middle* is not, and it means the target is unreachable — `wal-g wal-verify
  integrity` would have told you this before you started, and `backup-health.sh` should
  have alerted when the gap appeared.
- **`FATAL: requested recovery stop point is before consistent recovery point`.** Your
  target is earlier than the base backup you fetched. Go back to §4 and fetch an older base.
- **`FATAL: recovery ended before configured recovery target was reached`.** The archive ends before
  the target, and the line above it says when: `last completed transaction was at log time ...`.
  Begin again from §3 (delete the new `main`, never the `main.broken-…`) with an earlier target, or
  with none.
- **The server starts and is immediately writable, with a target set.** You forgot `recovery.signal` (§5).
  Stop, go back to §3 — this cluster is now a stale base backup with unknown writes on it.
- **`invalid value for parameter "recovery_target_time"`.** §2's timezone trap.

Confirm where you are:

```sql
SELECT pg_is_in_recovery(), pg_last_wal_replay_lsn(), pg_last_xact_replay_timestamp();
```

`pg_is_in_recovery()` must be `t`, and `pg_last_xact_replay_timestamp()` must be at or just
before your target.

## 7. Prove the restore actually worked

**An unverified restore is a hope.** Do not skip this because the log said "recovery has
paused"; that sentence means WAL was replayed, not that the data is right.

Run 7.1 to 7.4 now and 7.5 and 7.6 after §8's first step, which makes the database writable. Any
failure means do not cut over.

**7.1 — The cluster is structurally sound.**

```sql
SELECT count(*) FROM pg_database WHERE datname = 'whyb';   -- 1
\c whyb
SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';
```

**7.2 — The schema is at the version the application expects.** A restore to a target
before a migration ran leaves the code ahead of the database, which fails in ways that
look like application bugs.

```sql
SELECT version_num FROM alembic_version;
```

Compare against the deployed release. If they differ, the application must be pinned to
the matching commit *before* cutover, or the migration re-run — decide that here, not
after traffic arrives.

To re-run the migration: `scripts/vps-deploy.sh --all --no-pull` migrates the restored database to
the release in the checkout before it starts any container. A later ordinary deploy does it too: it
skips migrations only while the running api says the database is up to date.

**7.3 — The data stops where you asked it to.** This is the check that catches a restore
that landed on the wrong instant, and it is the one people skip.

```sql
SELECT max(started_at) AS last_call,
       max(created_at) AS last_call_row
FROM calls;

SELECT max(occurred_at) FROM usage_events;   -- append-only ledger, hard rule 4
SELECT max(created_at)  FROM audit_log;      -- append-only ledger, hard rule 4
```

Every one of these must be **at or just before your recovery target, and none after**. A
timestamp after the target means recovery did not stop where you think it did. A timestamp
much *before* it means replay stopped early — check §6's log for a gap.

**7.4 — A record you know about is there, by id.** Take a call or lead id from the incident
timeline that you know existed before the target:

```sql
SELECT id, tenant_id, status, started_at FROM calls WHERE id = '<<known id>>';
```

Present, and the row looks right. This is the only check that tests *content* rather than
shape, so do not substitute a count for it.

**7.5 — Tenancy still holds.** Restores rebuild tables from WAL; policies come along, but
"came along" is an assumption and hard rule 1 is not a thing to assume.

```sql
SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name = c.relname AND column_name = 'tenant_id')
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
  AND c.relname NOT IN ('audit_log', 'heal_actions', 'heal_incidents', 'live_apply_runs');
```

**This must return zero rows.** The four named are open on purpose
(`apps/api/db/registry.py`, `RLS_EXEMPT_TENANT_COLUMNS`). Any other tenant-scoped table without FORCEd RLS is a
cross-tenant leak the moment the application connects.

Then the repository's own check, which is stronger. It only reads. Never run the test suite here: it
writes its own clients into the database it is given.

```sh
sudo -u whyb env WHYB_IMAGE_TAG="$(sudo -u whyb git -C /var/www/whyb rev-parse HEAD | cut -c1-12)" docker compose -p whyb -f /var/www/whyb/compose.prod.yml run --rm --no-deps --entrypoint python workers -m scripts.check_rls_coverage
```

**7.6 — Physical integrity, when corruption is the reason you are here.** Skip on a clean
DR restore; do not skip if a page error is what started this.

```sh
sudo -u postgres /usr/lib/postgresql/16/bin/pg_amcheck -d whyb --install-missing --heapallindexed; echo "exit $?"
```

`exit 0` and no other word: sound. It writes (it installs its extension), so it cannot run while
recovery is paused. It takes long on a large database and takes locks.

## 8. Do again what the restore undid — BEFORE the application starts

**A restore brings people back.** Whoever was erased after the target has their data in this
database again while their certificate says it is gone; whoever asked not to be called after it is
off the do-not-call list; and the halt of §1 is forgotten, so every campaign that ran at the target
would dial again, people it has already reached included. The first two are the law's
(`infra/backup/README.md` §7), and none can be read from the restored database: only the cluster
kept in §3 knows them.

First let the database out of its pause (skip this when there was no target):

```sh
sudo -u postgres psql -c 'SELECT pg_wal_replay_resume()'; sleep 5
sudo -u postgres psql -Atc 'SELECT pg_is_in_recovery()'     # must print f
```

Run 7.5 and 7.6 now. Then open the kept cluster beside it, read-only, on port 5433. Its settings are
in /etc/postgresql, not in its directory, and `archive_mode=off` keeps it from writing into the
backups:

```sh
KEPT=/var/lib/postgresql/16/main.broken-<<the date of §3>>
sudo -u postgres /usr/lib/postgresql/16/bin/pg_ctl -D /etc/postgresql/16/main -w -l /tmp/kept.log -o "-p 5433 -c data_directory=$KEPT -c archive_mode=off -c external_pid_file=/tmp/kept.pid -c default_transaction_read_only=on" start
```

If it does not start, `/tmp/kept.log` says why. A damaged one may start with
`-c ignore_invalid_pages=on` or `-c zero_damaged_pages=on` added; if nothing works, go on without it,
write that down, and tell the founder that erasures and stop requests since the target are unknown.

```sh
again() { sudo -u whyb env WHYB_IMAGE_TAG="$(sudo -u whyb git -C /var/www/whyb rev-parse HEAD | cut -c1-12)" docker compose -p whyb -f /var/www/whyb/compose.prod.yml run --rm --no-deps --entrypoint python workers -m scripts.after_restore --preserved-port 5433 "$@"; }
again              # says what it would do, changes nothing
again --apply      # halts outbound calls, puts back what is missing, files the erasures again, and
                   # has the next nightly clean-up look through every call
```

"Connection refused" or a time-out: the firewall lets containers reach 5432 only. Open 5433 for them
with `sudo ufw allow from 172.16.0.0/12 to any port 5433 proto tcp`, and take it away afterwards
with the same line and `delete` before `allow`.

- It prints counts and client ids. Write them in the incident record; zeros are a finding too.
- The erasures run when the workers start, and each makes a new certificate.
- **"NOT DONE, Redis did not answer"**: start Redis and run `again --apply` once more. Twice is safe.
- **"ERASED ACCOUNT IS BACK"**: close and erase that client again on the console once it is up.
- **"client that signed up after the moment you restored to, lost"**: that business has to sign up
  again; its name is in the kept cluster.

What else went back to the target, for a person to put right on the console afterwards:

- **Settings, Platform configuration, Keys**: a vendor key changed since is the old one again. Save the new one again.
- An API key switched off since works again, and a person taken off a client's team is on it again:

  ```sh
  sudo -u postgres psql -p 5433 -d whyb -xc "SELECT tenant_id, name, revoked_at FROM api_keys WHERE revoked_at > '<<target>>'"
  ```
- **Bank transfers** recorded by hand since. Online payments come back by themselves (the daily
  check asks Razorpay). The list:

  ```sh
  sudo -u postgres psql -p 5433 -d whyb -c "SELECT tenant_id, delta, reason, ref, occurred_at FROM credit_ledger WHERE occurred_at > '<<target>>' AND delta > 0 ORDER BY 5"
  ```

Close the kept cluster: `sudo -u postgres /usr/lib/postgresql/16/bin/pg_ctl -D $KEPT -m fast stop`.
Keep its directory until the incident record is written.

Whether a person whose data was back for a while must be told is the founder's decision
(`runbooks/data-breach-notification.md`), not that of whoever runs this at 3am: flag it.

## 9. Start the application

Only after §7 passed and §8 is done.

```sh
# `start`, not `up -d`: §1 stopped these containers, so each comes back on the image it had.
sudo -iu whyb docker compose -p whyb -f /var/www/whyb/compose.prod.yml start workers workers-bulk api voice-runtime
sudo -iu whyb pm2 start whyb-web
```

"no container found": something removed them meanwhile. Then start the release in the checkout
instead, with the line for a rollback by hand in `runbooks/deploy-failed.md` §4 and `--no-pull` in
place of `--checkout <sha>`. If pm2 does not know `whyb-web` (the server was rebooted):
`sudo -iu whyb bash -lc 'cd /var/www/whyb && pm2 start apps/web/ecosystem.config.cjs && pm2 save'`.

```sh
curl -fsS https://api.whybvoice.com/healthz && curl -fsS http://127.0.0.1:8100/healthz
```

(`hooks.whybvoice.com` has no health page, so voice-runtime is asked on the server.)

The erasures of §8 are done when this prints 0:

```sh
sudo -u postgres psql -d whyb -Atc 'SELECT count(*) FROM deletion_requests WHERE completed_at IS NULL'
```

Ring one of our own numbers and hear it answered. **Outbound calls are still halted. Lift the halt on
the console last**, after looking at each campaign that is running: what it dialled between the
target and the stop is forgotten, so it would call those people again. Pause or archive it instead
where that matters.

## 10. Restoring one table from last night's dump (chain B)

> **Not available in production (D-927): chain B is not installed.** Restore to a scratch
> host by point-in-time recovery (§1 onwards) and copy the table across instead.

For "someone dropped `leads` on Tuesday" — no cluster restore, no lost days.

```sh
# Pull the night you want. Path layout is postgres/YYYY/MM/DD/ (dump-offsite.sh).
rclone copy whyb-offsite:<remote>/postgres/2026/08/11/ ./restore/ --include '*.dump.age'
rclone copy whyb-offsite:<remote>/postgres/2026/08/11/ ./restore/ --include '*.evidence.json'

# Verify the artifact against its evidence file BEFORE using it.
sha256sum -c <(jq -r '"\(.sha256)  \(.artifact)"' ./restore/*.evidence.json)

# Decrypt with the age identity from the secrets manager. It is NOT on the VPS by design.
age --decrypt --identity <(pass_or_secret_manager_fetch) -o ./restore/whyb.dump ./restore/*.dump.age
```

Restore into a **scratch database**, never over production, then move what you need:

```sh
createdb whyb_restore
pg_restore --dbname=whyb_restore --jobs=2 ./restore/whyb.dump
pg_restore --dbname=whyb_restore --table=leads --data-only ./restore/whyb.dump
```

Copy rows across deliberately, tenant by tenant, with `tenant_id` in every predicate. A
bulk `INSERT … SELECT` across the whole table is how one client's rows land in another
client's account. Then delete the scratch database — it is a full unredacted copy of the
platform's personal data.

## 11. The VPS or the Cloudflare account is gone

1. Stand up a new host per DEPLOYMENT §2 (baseline) and §9 steps 1–5: **the same Ubuntu release**
   (another one sorts text differently, and copied indexes are then wrong), PostgreSQL 16 and
   `postgresql-16-pgvector`. Before the restored database starts there, make the language it was made
   in (`sudo locale-gen en_US.UTF-8`, or what the old server's `datcollate` was): without it every
   connection fails with `database locale is incompatible with operating system`. And set
   `max_connections` to at least the old server's: below it the replay stops and waits. Do not install `postgresql-archiving.conf` yet: the new, empty database
   would write into the old one's backups.
2. **The server is gone and Cloudflare is not:** install wal-g and /etc/wal-g/walg.json
   (`runbooks/backup-setup-vps.md`, Phases 2 and 3) with the storage key and **the encryption key
   from the password manager**. Then §3 to §9 with no target. There is no kept cluster, so §8's
   script cannot run: tell the founder that erasures and stop requests of the last half hour before
   the loss are unknown. Install the archiving settings and the timers after §9 (Phases 4 and 8).
3. **The Cloudflare account is gone too:** production keeps no copy anywhere else (D-927). What may
   still exist is the last pre-deploy dump in /var/backups/whyb on the old server's disk; ask the
   hosting company for the disk. Where chain B is installed: §10's fetch and decrypt, then
   `pg_restore` into a fresh `whyb` database, which is last night's state.
4. Rotate every credential before the application starts. If this is an account-compromise
   scenario, the old R2 token, the old wal-g key and the old rclone credential are all
   suspect, and a restore that reuses them re-opens the door you are closing.

## 12. Afterwards — do not stop here

- **Put back what §1 and §3 switched off**: `sudo systemctl start whyb-basebackup.timer whyb-backup-health.timer whyb-hygiene.timer`,
  and `VPS_DEPLOY_ENABLED` to `true` in GitHub.
- **Take a new base backup immediately.** Recovery started a new timeline; the archive now
  contains one history you restored from and one you are living in.
  `sudo systemctl start whyb-basebackup.service` and watch it succeed.
- **Confirm archiving resumed**: `SELECT * FROM pg_stat_archiver;` — `archived_count`
  moving, `last_failed_time` not after `last_archived_time`. Or just
  `sudo -u postgres /var/www/whyb/scripts/backup/backup-health.sh` and expect exit 0.
- **Calls since the target are gone from the dashboard** on our own loop: their transcripts, leads
  and charges existed only in the lost half of the database. Plivo's console still lists them, and
  the daily comparison with Plivo says how many (`plivo_call_unrecorded`): expected once. On
  Bolna the poller reads them back whole (`runbooks/webhook-delivery-failures.md`).
- **Record actual RTO and RPO**, measured, in the postmortem. Not the target — the number
  you got. If it missed OPERATIONS §5, that is the finding.
- **Fix this runbook** where it was wrong.
