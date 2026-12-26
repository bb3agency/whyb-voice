#!/usr/bin/env bash
# Prune the pg_dump files whyb-predeploy-backup takes before each deploy.
#
# Only names that script writes are touched (OWN_DUMP below, the same glob it prunes by), so
# a dump made by hand in the same directory, such as runbooks/backup-setup-vps.md's
# move.dump, is never deleted. Which of the two retention rules governs is stated once, in
# docs/DEPLOYMENT.md §7 "Pre-deploy dumps".
#
# They exist to undo one bad deploy, not to be a backup chain: recovery is wal-g to R2
# (D-927). Each one is a full copy of every client's data, and the privacy notice says a copy
# outlives an erasure by 35 days at most. So a dump goes when it is
#   older than MAX_DAYS, whatever its place, or
#   BOTH outside the newest KEEP_LAST and older than KEEP_DAYS (a busy day never deletes
#   yesterday's).
# The newest dump with anything in it is kept at any age, so there is always one to go back to.
#
# PREDEPLOY_DUMP_OLD_DIR names one more folder to prune by the same rules, as one list with the
# first: /var/backups/calevate, where the dumps before the 18 Dec 2026 rename are. Unset, that
# folder is not touched. It is set in /etc/whyb/alerts.env by a person, after reading
#   sudo -u postgres env PREDEPLOY_DUMP_OLD_DIR=/var/backups/calevate \
#     /var/www/whyb/scripts/backup/prune-predeploy-dumps.sh --dry-run
# `--dry-run` deletes nothing: it prints each dump a run now would delete, then every other dump
# in those folders older than MAX_DAYS, which no run ever deletes because its name is not ours.
#
# Called by basebackup.sh after a successful push, as `postgres` (the directory is
# postgres 0700). Exit 0 with nothing to do is normal.
set -euo pipefail

DUMP_DIR=${PREDEPLOY_DUMP_DIR:-/var/backups/whyb}
OLD_DIR=${PREDEPLOY_DUMP_OLD_DIR:-}
KEEP_LAST=${PREDEPLOY_DUMP_KEEP_LAST:-5}
KEEP_DAYS=${PREDEPLOY_DUMP_KEEP_DAYS:-14}
# `BACKUP_WINDOW_DAYS` (apps/api/compliance/deletion.py), the figure clients are told;
# tests/predeploy_dump_prune_test.py holds the two equal.
MAX_DAYS=${PREDEPLOY_DUMP_MAX_DAYS:-35}
# pre-deploy-<UTC %Y%m%dT%H%M%SZ>.dump; must equal OWN_DUMP in
# infra/privileged/sbin/whyb-predeploy-backup (tests/predeploy_dump_prune_test.py).
OWN_DUMP='pre-deploy-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.dump'

dry_run=0
case "${1:-}" in
  "") ;;
  --dry-run) dry_run=1 ;;
  *) echo "prune-predeploy-dumps: unknown option: $1 (only --dry-run)" >&2; exit 2 ;;
esac

dirs=()
for dir in "$DUMP_DIR" "$OLD_DIR"; do
  if [[ -n "$dir" && -d "$dir" ]]; then dirs+=("$dir"); fi
done
(( ${#dirs[@]} )) || exit 0
[[ "$KEEP_LAST" =~ ^[0-9]+$ && "$KEEP_DAYS" =~ ^[0-9]+$ && "$MAX_DAYS" =~ ^[0-9]+$ ]] || {
  echo "prune-predeploy-dumps: KEEP_LAST, KEEP_DAYS and MAX_DAYS must be whole numbers" >&2
  exit 2
}
# Base 10 explicitly: bash reads a leading zero as octal, and `08` is then an arithmetic
# error that `((...))` reports and carries on past, so the keep-newest guard would vanish.
KEEP_LAST=$(( 10#$KEEP_LAST ))
KEEP_DAYS=$(( 10#$KEEP_DAYS ))
MAX_DAYS=$(( 10#$MAX_DAYS ))

now=$(date +%s)
cutoff=$(( now - KEEP_DAYS * 86400 ))
limit=$(( now - MAX_DAYS * 86400 ))
deleted=0
index=0
newest_kept=0
# Newest first by modification time; our names carry no newline, but -print0 keeps a stray
# name from splitting.
while IFS= read -r -d '' entry; do
  mtime=${entry%% *}
  path=${entry#* }
  index=$(( index + 1 ))
  if (( ! newest_kept )) && [[ -s "$path" ]]; then
    newest_kept=1
    continue
  fi
  if (( ${mtime%.*} >= limit )); then
    (( index <= KEEP_LAST )) && continue
    (( ${mtime%.*} < cutoff )) || continue
  fi
  if (( dry_run )); then echo "would delete: $path"; else rm -f -- "$path"; fi
  deleted=$(( deleted + 1 ))
done < <(find "${dirs[@]}" -maxdepth 1 -type f -name "$OWN_DUMP" -printf '%T@ %p\0' | sort -z -rn)

# A dump whose run was killed, or whose host went down, is left as `<name>.partial`: most of every
# client's data under a name neither rule above matches. A day is far longer than any dump takes.
partial=(find "${dirs[@]}" -maxdepth 1 -type f -name "$OWN_DUMP.partial" -mmin +1440)
if (( dry_run )); then "${partial[@]}" -printf 'would delete, never finished: %p\n'; else "${partial[@]}" -delete; fi

if (( dry_run )); then
  find "${dirs[@]}" -maxdepth 1 -type f -name '*.dump' ! -name "$OWN_DUMP" \
    ! -newermt "@$limit" -printf 'not ours to delete, past the limit: %p\n'
  echo "dry run: $deleted would be deleted, nothing was"
  exit 0
fi

logger -t whyb.backup -p daemon.info -- \
  "pre-deploy dumps pruned deleted=$deleted kept_last=$KEEP_LAST kept_days=$KEEP_DAYS max_days=$MAX_DAYS" || true
echo "pre-deploy dumps pruned: deleted=$deleted"
