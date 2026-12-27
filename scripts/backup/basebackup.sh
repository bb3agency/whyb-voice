#!/usr/bin/env bash
# Nightly wal-g base backup + retention prune. Runs on the database host as `postgres`.
#
# WHY A BASE BACKUP AT ALL, GIVEN CONTINUOUS WAL ARCHIVING. WAL is a *delta*. Replay has
# to start from a base, and it has to replay every segment written since that base — so
# with no recent base, RTO grows linearly with the age of the oldest one, and a 4-hour RTO
# (OPERATIONS §5) becomes a day of replay. A nightly base bounds replay at ~24h of WAL.
#
# WHAT THIS IS NOT. It is not an offsite copy. This lands in Cloudflare R2, the same
# vendor and account as our edge (DEPLOYMENT §7's vendor-concentration warning). The copy
# that would survive a Cloudflare account event is `dump-offsite.sh`, on a different
# provider, which production does not run (D-927): this chain is the only one.
#
# Exit non-zero on any failure: systemd's OnFailure= turns that into an alert
# (infra/backup/systemd/). Do not add `|| true` anywhere in this file.

set -euo pipefail

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
notify="$here/notify.sh"

WALG_CONFIG_PATH=${WALG_CONFIG_PATH:-/etc/wal-g/walg.json}
export WALG_CONFIG_PATH
PGDATA=${PGDATA:-/var/lib/postgresql/16/main}

# How many full backups to keep. `delete retain FULL N` keeps N fulls "and everything in
# the middle" — with one full per night that is N days of PITR reach, and it is also what
# prunes the WAL segments older than the oldest retained backup. Changing this number
# changes our data-retention posture, not just our storage bill: see infra/backup/README.md
# §6 (retention) and §7 (DPDP). It is not a tuning knob.
KEEP_FULL_BACKUPS=${KEEP_FULL_BACKUPS:-35}

fail() {
  "$notify" "$1" "$2" "${@:3}"
  exit 1
}

command -v wal-g >/dev/null || fail basebackup_walg_missing "wal-g is not on PATH for the postgres user"
[[ -r "$WALG_CONFIG_PATH" ]] || fail basebackup_config_unreadable "wal-g config not readable" "path=$WALG_CONFIG_PATH"
[[ -d "$PGDATA" ]] || fail basebackup_pgdata_missing "PGDATA is not a directory" "path=$PGDATA"

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# --verify reads and checks the checksum of every page as it is backed up
# (WALG_VERIFY_PAGE_CHECKSUMS). WHY IT IS ON DESPITE COSTING IO: silent page corruption in
# a cold table is invisible to a running database — nobody queries it — and gets copied
# faithfully into every backup until the day you restore. This is the only routine read of
# the whole heap we perform, so it is also our only corruption detector. It requires
# `data_checksums = on` on the cluster (infra/backup/README.md §3); on a cluster without
# checksums the flag has nothing to verify, which is a reason to fix the cluster, not to
# drop the flag.
#
# A damaged page does not fail the push: wal-g 3.0.9 prints `Corruption found in <file>`, copies
# the page as it is and exits 0 (seen on a damaged page of a throwaway cluster, 27 Dec 2026). So
# its words are read here, while the backups of the nights before the damage still exist.
push_log=$(mktemp)
trap 'rm -f -- "$push_log"' EXIT
if ! wal-g backup-push "$PGDATA" --verify 2>&1 | tee "$push_log" >&2; then
  fail basebackup_failed "wal-g backup-push exited non-zero — no new base backup exists tonight" \
    "started_at=$started"
fi
if damaged_files=$(grep -c 'Corruption found in' "$push_log"); then
  "$notify" backup_page_damage \
    "tonight's backup found damaged pages in the live database; each night's copy now carries them, and the clean copies are the ones taken before" \
    "damaged_files=$damaged_files"
fi

# Prune AFTER a successful push, never before. Pruning first would, on a night when the
# push then fails, leave us with fewer backups than we believe we have — the failure mode
# where the backup system itself destroys the recovery window.
#
# `delete` is a dry run unless --confirm is passed; --confirm is what makes it delete.
if ! wal-g delete retain FULL "$KEEP_FULL_BACKUPS" --confirm; then
  # A prune failure is NOT a backup failure — tonight's backup exists. It is still an
  # alert, because unpruned WAL grows the bill silently and, on a bucket with a lock
  # rule, a prune that fails every night is how you find out the lock window is longer
  # than the retention window (README §6).
  "$notify" basebackup_prune_failed \
    "backup-push succeeded but retention prune failed; storage will grow until this is fixed" \
    "keep_full=$KEEP_FULL_BACKUPS"
fi

# Old pre-deploy dumps go only after tonight's push succeeded, for the same reason the
# wal-g prune waits for it. Failing to prune them is not a backup failure.
if ! "$here/prune-predeploy-dumps.sh"; then
  "$notify" predeploy_dump_prune_failed \
    "base backup succeeded but old pre-deploy dumps were not pruned; they keep client data longer than needed"
fi

# READ IT BACK. Every other check asks the bucket for NAMES: a backup encrypted with a key nobody
# holds, or whose objects were cut short, lists and verifies like a good one. Fetching it is the
# only proof on this host that it can be fetched, decrypted and unpacked. Whether the result
# starts is the quarterly drill's question (runbooks/backup-restore-drill.md).
#
# The copy is every client's data, so it lives in a 0700 directory beside the cluster, goes on
# every exit, and one left by a killed run goes before the next begins.
READBACK_DIR=${READBACK_DIR:-/var/lib/postgresql/.whyb-readback}
READBACK_MIN_FREE_KB=${READBACK_MIN_FREE_KB:-4194304}
READBACK_TIMEOUT_S=${READBACK_TIMEOUT_S:-1800}
read_back() {
  local newest name wal_file bytes free_kb
  rm -rf -- "$READBACK_DIR"
  mkdir -m 0700 -- "$READBACK_DIR" || return 1
  newest=$(wal-g backup-list --detail --json) || return 1
  newest=$(jq -c 'sort_by(.finish_time // .time) | last' <<< "$newest") || return 1
  name=$(jq -r '.backup_name // empty' <<< "$newest")
  wal_file=$(jq -r '.wal_file_name // empty' <<< "$newest")
  bytes=$(jq -r '.uncompressed_size // empty' <<< "$newest")
  [[ -n "$name" && -n "$wal_file" && "$bytes" =~ ^[0-9]+$ ]] || return 1

  # The segment the copy cannot be started without. One download at a time: with more, wal-g
  # leaves a process behind that goes on fetching the segments after it.
  WALG_DOWNLOAD_CONCURRENCY=1 timeout -k 10 "$READBACK_TIMEOUT_S" \
    wal-g wal-fetch "$wal_file" "$READBACK_DIR/wal" || return 1
  [[ -s "$READBACK_DIR/wal" ]] || return 1

  free_kb=$(df --output=avail -k "$READBACK_DIR" | tail -n 1 | tr -d ' ')
  if (( free_kb - bytes / 1024 < READBACK_MIN_FREE_KB )); then
    logger -t whyb.backup -p daemon.warning -- \
      "base backup $name not read back: ${free_kb} KB free is too little beside a copy of $(( bytes / 1024 )) KB; only its WAL was"
    return 0
  fi
  # Two tries a file, a minute apart (its own default is 15, and more for each halving of the
  # downloads at once). `-k`, because a fetch that waits for its next try ignores a TERM.
  WALG_DOWNLOAD_CONCURRENCY=1 WALG_DOWNLOAD_FILE_RETRIES=1 timeout -k 10 "$READBACK_TIMEOUT_S" \
    wal-g backup-fetch "$READBACK_DIR/base" "$name" || return 1
  [[ -s "$READBACK_DIR/base/global/pg_control" ]]
}
trap 'rm -f -- "$push_log"; rm -rf -- "$READBACK_DIR"' EXIT
if ! read_back; then
  fail backup_unreadable \
    "tonight's backup was written and cannot be read back: do not count on it, or on the ones before it, until this is understood" \
    "started_at=$started"
fi
rm -rf -- "$READBACK_DIR"

"$here/backup-health.sh" || fail basebackup_health_failed \
  "the post-backup health check refused the archive; treat the new backup as unproven"

logger -t whyb.backup -p daemon.info -- \
  "base backup complete started_at=$started keep_full=$KEEP_FULL_BACKUPS"
