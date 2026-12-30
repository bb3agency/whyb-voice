#!/usr/bin/env bash
# Prove that the production backups can be restored (runbooks/backup-restore-drill.md, in short).
#
#   note    on the production server. Reads only. Prints one line to carry to the test server.
#   test    on a NEW, EMPTY Ubuntu 24.04 server. Restores yesterday's database there and checks it.
#
# `test` refuses a machine that holds a database or the application, and restores with archiving
# off, so it can neither overwrite production nor write into its backups.
set -euo pipefail

PG=16
DATA=/var/lib/postgresql/$PG/main
BIN=/usr/lib/postgresql/$PG/bin
WALG_VERSION=v3.0.9
WALG_SHA256=444ce216230c254edef803e098a59a1746806da3e0d55671d7b0f0082db14ef4
WALG_CONFIG=/etc/wal-g/walg.json

say() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
as_pg() { (cd / && runuser -u postgres -- "$@"); }
ask_db() { as_pg psql -X -v ON_ERROR_STOP=1 -d whyb -Atc "$1"; }

[ "$(id -u)" = 0 ] || stop "start it with sudo."

#: What must be the same before and after. Both are append-only, so an entry made by the moment
#: is there for good; calls and people are told, not judged, because old ones are removed on time.
counts() {
    ask_db "SELECT concat_ws(' ',
        (SELECT count(*) FROM usage_events WHERE created_at <= '$1'),
        (SELECT count(*) FROM audit_log WHERE created_at <= '$1'),
        (SELECT count(*) FROM calls WHERE created_at <= '$1'),
        (SELECT count(*) FROM leads WHERE created_at <= '$1'))"
}

note() {
    local moment id size
    moment=$(ask_db "SELECT to_char(date_trunc('minute', now() - interval '24 hours')
        AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS+00')")
    id=$(ask_db "SELECT id FROM audit_log WHERE created_at <= timestamptz '$moment'
        - interval '1 hour' ORDER BY created_at DESC LIMIT 1")
    size=$(ask_db "SELECT pg_database_size('whyb') / 1048576")
    # A restored copy pauses unless these are at least production's own.
    local limits
    limits=$(ask_db "SELECT string_agg(name || '=' || setting, ',' ORDER BY name) FROM pg_settings
        WHERE name IN ('max_connections', 'max_worker_processes', 'max_wal_senders',
                       'max_prepared_transactions', 'max_locks_per_transaction')")
    # The database does not open on a machine that lacks the language it was made in.
    local language
    language=$(ask_db "SELECT datcollate || ',' || datctype FROM pg_database WHERE datname = 'whyb'")
    [ -n "$id" ] || stop "the database has no entry older than a day to look for."
    [ "$(uname -m)" = x86_64 ] || stop "this server is $(uname -m); send me this line."
    say "The database is $size MB. The test server needs $((size * 3 / 1024 + 15)) GB of disk or more."
    say "Copy the next line whole. It holds counts and one id, no names and no numbers."
    # shellcheck disable=SC2046
    echo "WHYB-NOTE|$moment|$(counts "$moment" | tr ' ' ',')|$id|$size|$limits|$language"
}

ask() { # ask <variable> <question> [hidden]
    local answer
    if [ "${3:-}" = hidden ]; then
        read -r -s -p "$2 (nothing shows while you paste): " answer </dev/tty; echo
    else
        read -r -p "$2: " answer </dev/tty
    fi
    answer=${answer//[[:space:]]/}
    [ -n "$answer" ] || stop "that was empty. Start again."
    printf -v "$1" '%s' "$answer"
}

failed=0
check() { # check <what> <0 when right> [more]
    if [ "$2" = 0 ]; then echo "  RIGHT  $1${3:+ ($3)}"; else echo "  WRONG  $1${3:+ ($3)}"; failed=1; fi
}
same() { if [ "$1" = "$2" ]; then echo 0; else echo 1; fi; }

test_restore() {
    [ ! -e /var/www/whyb ] && [ ! -e "$WALG_CONFIG" ] && [ ! -e "$DATA" ] ||
        stop "this machine already holds a database or our application. Use a new, empty server."
    # shellcheck disable=SC1091
    . /etc/os-release
    [ "$ID $VERSION_ID $(uname -m)" = "ubuntu 24.04 x86_64" ] ||
        stop "this is $ID $VERSION_ID on $(uname -m). It has to be Ubuntu 24.04 on x86."

    local line tag moment were id size limits language account bucket key secret crypt
    read -r -p "Paste the WHYB-NOTE line: " line </dev/tty
    IFS='|' read -r tag moment were id size limits language <<<"$line"
    [[ "$tag" = WHYB-NOTE && "$moment" =~ ^[0-9T:+-]+$ && "$were" =~ ^[0-9,]+$ &&
        "$id" =~ ^[0-9a-f-]{36}$ && "$size" =~ ^[0-9]+$ && "$limits" =~ ^[a-z_=,0-9]+$ &&
        "$language" =~ ^[A-Za-z0-9_.@-]+,[A-Za-z0-9_.@-]+$ ]] ||
        stop "that is not the whole line. Start again."
    local free
    free=$(df -Pm /var/lib | awk 'NR==2 {print $4}')
    [ "$free" -gt $((size * 3 + 4096)) ] || stop "only $free MB of disk are free here."
    ask account "Cloudflare account id"
    ask bucket "Backup bucket name"
    ask key "Access Key ID of the read-only key"
    ask secret "Secret Access Key of the read-only key" hidden
    ask crypt "Backup encryption key, from your password manager" hidden
    [ "$(printf %s "$crypt" | base64 -d 2>/dev/null | wc -c)" = 32 ] ||
        stop "that is not the encryption key (it is 44 characters long and ends in =)."

    say "Installing the database (a few minutes)"
    export DEBIAN_FRONTEND=noninteractive
    # A new server is often still updating itself, and holds these for some minutes.
    local tries=0
    until apt-get -qq update; do
        tries=$((tries + 1))
        [ $tries -lt 40 ] || stop "the server is still updating itself. Start again in half an hour."
        sleep 15
    done
    NEEDRESTART_MODE=a apt-get -qq -o DPkg::Lock::Timeout=900 install -y "postgresql-$PG" "postgresql-$PG-pgvector" jq curl locales >/dev/null
    # shellcheck disable=SC2046
    locale-gen $(tr ',' '\n' <<<"$language" | sed 's/utf8$/UTF-8/' | grep -vE '^(C|POSIX)' | sort -u) >/dev/null
    pg_ctlcluster "$PG" main stop >/dev/null 2>&1 || true
    [ -d "$DATA" ] || stop "the database did not install."

    local work
    work=$(mktemp -d)
    curl -fsSL -o "$work/wal-g.tar.gz" \
        "https://github.com/wal-g/wal-g/releases/download/$WALG_VERSION/wal-g-pg-24.04-amd64.tar.gz"
    echo "$WALG_SHA256  $work/wal-g.tar.gz" | sha256sum -c --quiet || stop "wal-g is not the file we know."
    tar -xzf "$work/wal-g.tar.gz" -C "$work"
    install -o root -g root -m 0755 "$work/wal-g-pg-24.04-amd64" /usr/local/bin/wal-g

    install -d -o postgres -g postgres -m 0700 "$(dirname "$WALG_CONFIG")"
    install -o postgres -g postgres -m 0600 /dev/null "$WALG_CONFIG"
    ACCOUNT=$account BUCKET=$bucket KEY=$key SECRET=$secret CRYPT=$crypt \
        ENDPOINT=${RESTORE_TEST_ENDPOINT:-https://$account.r2.cloudflarestorage.com} \
        jq -n '{WALG_S3_PREFIX: "s3://\(env.BUCKET)/postgres", AWS_ACCESS_KEY_ID: env.KEY,
            AWS_SECRET_ACCESS_KEY: env.SECRET, AWS_ENDPOINT: env.ENDPOINT, AWS_REGION: "auto",
            AWS_S3_FORCE_PATH_STYLE: "true", WALG_LIBSODIUM_KEY: env.CRYPT,
            WALG_LIBSODIUM_KEY_TRANSFORM: "base64"}' >"$WALG_CONFIG"
    local walg=(as_pg /usr/local/bin/wal-g --config "$WALG_CONFIG")

    say "Reading the list of backups"
    local base
    base=$("${walg[@]}" backup-list --detail --json 2>"$work/list") || {
        tail -3 "$work/list" >&2
        stop "the backups cannot be read: the account id, the bucket or the read-only key is wrong."
    }
    base=$(jq -r --arg moment "${moment/+00/Z}" \
        '[.[] | select((.finish_time | sub("\\.[0-9]+";"")) < $moment)] | max_by(.finish_time)
         | .backup_name // empty' <<<"$base")
    [ -n "$base" ] || stop "no backup is older than the moment in the note."
    echo "  Using $base"

    say "Restoring. The clock runs from here"
    local began=$SECONDS
    find "$DATA" -mindepth 1 -delete
    "${walg[@]}" backup-fetch "$DATA" "$base" >"$work/fetch" 2>&1 &
    local fetching=$!
    while kill -0 "$fetching" 2>/dev/null; do
        sleep 2
        # wal-g tries a file it cannot decrypt again for a quarter of an hour.
        if grep -q "corrupted chunk" "$work/fetch"; then
            pkill -u postgres -x wal-g || true
            stop "this encryption key does not open the backups. Look for another one in your
password manager, then tell me: without the right one no backup can be used."
        fi
    done
    wait "$fetching" || {
        tail -5 "$work/fetch" >&2
        stop "the backup did not come back. Send me the lines above."
    }
    # The whole file is replaced: what production set there (archiving, addresses) must not act here.
    {
        echo "archive_mode = off"
        echo "listen_addresses = ''"
        echo "restore_command = '/usr/local/bin/wal-g --config $WALG_CONFIG wal-fetch \"%f\" \"%p\"'"
        echo "recovery_target_time = '${moment/T/ }'"
        echo "recovery_target_action = 'pause'"
        tr ',' '\n' <<<"$limits" | sed 's/=/ = /'
    } | as_pg tee "$DATA/postgresql.auto.conf" >/dev/null
    as_pg touch "$DATA/recovery.signal"
    local log=/var/log/postgresql/postgresql-$PG-main.log
    : >"$log"
    pg_ctlcluster "$PG" main start >/dev/null 2>&1 || true
    local state=
    while [ "$state" != paused ]; do
        sleep 3
        state=$(ask_db "SELECT pg_get_wal_replay_pause_state()" 2>/dev/null || true)
        [ $((SECONDS - began)) -lt 14400 ] || stop "four hours have passed. Send me: tail -40 $log"
        if grep -q "locale is incompatible" "$log" ||
            ! as_pg "$BIN/pg_ctl" -D "$DATA" status >/dev/null; then
            grep -E "FATAL|PANIC|DETAIL" "$log" | tail -5 >&2
            stop "the database did not come back. Send me the lines above."
        fi
    done

    say "Checking"
    local now last forced took
    [ "$(ask_db "SHOW archive_mode")" = off ] || stop "archiving is on here."
    now=$(counts "$moment" | tr ' ' ',')
    check "every charge and audit entry of that moment is there" \
        "$(same "$(cut -d, -f1,2 <<<"$were")" "$(cut -d, -f1,2 <<<"$now")")" \
        "expected $(cut -d, -f1,2 <<<"$were"), found $(cut -d, -f1,2 <<<"$now")"
    echo "  NOTED  calls and people: $(cut -d, -f3,4 <<<"$were") then, $(cut -d, -f3,4 <<<"$now") restored"
    check "nothing later than that moment" "$(ask_db "SELECT count(*) FROM (
        SELECT created_at FROM usage_events UNION ALL SELECT created_at FROM audit_log
        UNION ALL SELECT created_at FROM calls) x WHERE created_at > '$moment'")"
    check "the entry we wrote down is there" \
        "$(same 1 "$(ask_db "SELECT count(*) FROM audit_log WHERE id = '$id'")")"
    last=$(ask_db "SELECT pg_last_xact_replay_timestamp()")
    took=$(((SECONDS - began) / 60))
    ask_db "SELECT pg_wal_replay_resume()" >/dev/null
    until [ "$(ask_db "SELECT pg_is_in_recovery()")" = f ]; do sleep 2; done

    # The four named hold our own platform's records, or are opened by a grant and not by a client
    # (`db/registry.RLS_EXEMPT_TENANT_COLUMNS`).
    forced=$(ask_db "SELECT string_agg(c.relname, ' ') FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
        AND a.attname = 'tenant_id' AND NOT a.attisdropped
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
        AND NOT (c.relrowsecurity AND c.relforcerowsecurity) AND c.relname NOT IN
        ('audit_log', 'heal_actions', 'heal_incidents', 'live_apply_runs')")
    check "each client's records are still walled off" "$(same "" "$forced")" "$forced"
    check "the application's own login sees nothing without a client" \
        "$(as_pg psql -X -q -d whyb -Atc "SET ROLE whyb_app; SELECT count(*) FROM calls")"
    local damaged=0
    as_pg "$BIN/pg_amcheck" -d whyb --install-missing --no-dependent-indexes \
        >"$work/amcheck" 2>&1 || damaged=1
    check "no table is damaged" "$damaged"
    [ $damaged = 0 ] || tail -3 "$work/amcheck"
    damaged=0
    as_pg "$BIN/pg_dump" -d whyb >/dev/null 2>"$work/dump" || damaged=1
    check "every row can be read" "$damaged"
    [ $damaged = 0 ] || tail -3 "$work/dump"

    say "RESULT: $([ $failed = 0 ] && echo "THE BACKUPS WORK" || echo "SOMETHING IS WRONG")"
    echo "  Moment restored: $moment; last change: $last"
    echo "  Backup used: $base; database version: $(ask_db "SELECT version_num FROM alembic_version")"
    echo "  Time until the data was checked: $took minutes; database: $size MB"
    echo
    echo "Send me everything from == Checking down. Then delete this server: it holds a full copy"
    echo "of your clients' data."
    rm -rf "$work"
    return $failed
}

case "${1:-}" in
note) note ;;
test) test_restore ;;
*) stop "say which: note (on our server) or test (on the empty test server)." ;;
esac
