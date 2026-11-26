#!/usr/bin/env bash
set -euo pipefail

if [[ ${PGDATABASE:-} != *_acceptance ]]; then
  echo "Concurrency tests require a separately owner-approved *_acceptance database."
  exit 2
fi

if [[ $# -ne 8 ]]; then
  echo "Usage: $0 schedule-a schedule-b room-id caller-admission caller-user callee-admission callee-user quota-owner-id"
  exit 2
fi

schedule_a=$1
schedule_b=$2
room_id=$3
caller_admission=$4
caller_user=$5
callee_admission=$6
callee_user=$7
quota_owner=$8

uuid_re='^[0-9a-fA-F-]{36}$'
for value in "$schedule_a" "$schedule_b" "$room_id" "$caller_admission" \
  "$caller_user" "$callee_admission" "$callee_user" "$quota_owner"; do
  if [[ ! $value =~ $uuid_re ]]; then
    echo "All supplied identifiers must be UUIDs."
    exit 2
  fi
done

if [[ $schedule_a == "$schedule_b" || $caller_user == "$callee_user" ]]; then
  echo "Use two distinct schedules and two distinct call participants."
  exit 2
fi

tmp_dir=$(mktemp -d)
same_a="$tmp_dir/same-a"
same_b="$tmp_dir/same-b"
compete_a="$tmp_dir/compete-a"
compete_b="$tmp_dir/compete-b"
call_a="$tmp_dir/call-a"
call_b="$tmp_dir/call-b"
quota_a="$tmp_dir/quota-a"
quota_b="$tmp_dir/quota-b"
cleanup_files() {
  rm -f "$same_a" "$same_b" "$compete_a" "$compete_b" \
    "$call_a" "$call_b" "$quota_a" "$quota_b"
  rmdir "$tmp_dir"
}
trap cleanup_files EXIT

psql_worker() {
  psql -X -qAt -v ON_ERROR_STOP=1 -U bcc_playout_worker "$@"
}
psql_app() {
  psql -X -qAt -v ON_ERROR_STOP=1 -U bridecity_connect_app "$@"
}

key_same="073e3-same-$(cat /proc/sys/kernel/random/uuid)"
psql_worker -c "SELECT public.bcc_claim_playout_run('$schedule_a','$key_same')" >"$same_a" &
pid_a=$!
psql_worker -c "SELECT public.bcc_claim_playout_run('$schedule_a','$key_same')" >"$same_b" &
pid_b=$!
wait "$pid_a"
wait "$pid_b"
run_a=$(tail -n 1 "$same_a")
run_b=$(tail -n 1 "$same_b")
if [[ ! $run_a =~ $uuid_re || $run_a != "$run_b" ]]; then
  echo "Same-key playout claims did not return one shared run identity."
  exit 1
fi
psql_worker -c "SELECT public.bcc_transition_playout_run('$run_a','failed',NULL,'acceptance_cleanup')" >/dev/null

key_a="073e3-a-$(cat /proc/sys/kernel/random/uuid)"
key_b="073e3-b-$(cat /proc/sys/kernel/random/uuid)"
psql_worker -c "SELECT public.bcc_claim_playout_run('$schedule_a','$key_a')" >"$compete_a" 2>&1 &
pid_a=$!
psql_worker -c "SELECT public.bcc_claim_playout_run('$schedule_b','$key_b')" >"$compete_b" 2>&1 &
pid_b=$!
set +e
wait "$pid_a"
result_a=$?
wait "$pid_b"
result_b=$?
set -e
if [[ $result_a -eq $result_b ]]; then
  echo "Different-key claims must produce exactly one coordinated output owner."
  exit 1
fi
winner_file=$compete_a
if [[ $result_a -ne 0 ]]; then winner_file=$compete_b; fi
winner_run=$(grep -Eo "$uuid_re" "$winner_file" | tail -n 1 || true)
if [[ ! $winner_run =~ $uuid_re ]]; then
  echo "The winning playout claim did not return a run identifier."
  exit 1
fi
psql_worker -c "SELECT public.bcc_transition_playout_run('$winner_run','failed',NULL,'acceptance_cleanup')" >/dev/null

new_call_a=$(cat /proc/sys/kernel/random/uuid)
new_call_b=$(cat /proc/sys/kernel/random/uuid)
call_sql() {
  local call_id=$1
  psql_app -c "DO \$\$ BEGIN
    PERFORM set_config('bcc.conference_admission_id','$caller_admission',true);
    PERFORM set_config('bcc.conference_user_id','$caller_user',true);
    INSERT INTO public.conference_call_sessions(
      id,room_id,caller_admission_id,callee_admission_id,caller_user_id,
      callee_user_id,media_mode,status,expires_at
    ) VALUES(
      '$call_id','$room_id','$caller_admission','$callee_admission',
      '$caller_user','$callee_user','audio','ringing',now()+interval '1 minute'
    );
  END \$\$"
}
call_sql "$new_call_a" >"$call_a" 2>&1 &
pid_a=$!
call_sql "$new_call_b" >"$call_b" 2>&1 &
pid_b=$!
set +e
wait "$pid_a"
result_a=$?
wait "$pid_b"
result_b=$?
set -e
if [[ $result_a -eq $result_b ]]; then
  echo "Concurrent canonical-participant calls did not produce exactly one success."
  exit 1
fi
surviving_call=$new_call_a
if [[ $result_a -ne 0 ]]; then surviving_call=$new_call_b; fi
psql_app -c "DO \$\$ BEGIN
  PERFORM set_config('bcc.conference_admission_id','$caller_admission',true);
  PERFORM set_config('bcc.conference_user_id','$caller_user',true);
  PERFORM public.bcc_transition_conference_call('$surviving_call','$room_id','cancelled');
END \$\$" >/dev/null

baseline=$(psql_app -c "BEGIN;
  SELECT set_config('bcc.conference_admission_id','',true);
  SELECT set_config('bcc.conference_user_id','$quota_owner',true);
  SELECT COALESCE(sum(byte_size),0) FROM public.media_assets
  WHERE owner_user_id='$quota_owner' AND deleted_at IS NULL;
  ROLLBACK" | tail -n 1)
if [[ ! $baseline =~ ^[0-9]+$ ]] || (( baseline >= 4294967296 )); then
  echo "Quota fixture owner must have less than 4 GiB of active media."
  exit 2
fi

media_a=$(cat /proc/sys/kernel/random/uuid)
media_b=$(cat /proc/sys/kernel/random/uuid)
media_sql() {
  local media_id=$1
  psql_app -c "DO \$\$ BEGIN
    PERFORM set_config('bcc.conference_admission_id','',true);
    PERFORM set_config('bcc.conference_user_id','$quota_owner',true);
    INSERT INTO public.media_assets(
      id,owner_user_id,media_kind,original_name,protected_path,content_type,
      byte_size,title
    ) VALUES(
      '$media_id','$quota_owner','video','$media_id.mp4',
      '__073e3_quota_acceptance__/$media_id','video/mp4',
      6442450944,'073e3 quota acceptance'
    );
  END \$\$"
}
media_sql "$media_a" >"$quota_a" 2>&1 &
pid_a=$!
media_sql "$media_b" >"$quota_b" 2>&1 &
pid_b=$!
set +e
wait "$pid_a"
result_a=$?
wait "$pid_b"
result_b=$?
set -e

psql_app -c "BEGIN;
  SELECT set_config('bcc.conference_admission_id','',true);
  SELECT set_config('bcc.conference_user_id','$quota_owner',true);
  DELETE FROM public.media_assets WHERE id IN ('$media_a','$media_b');
  COMMIT" >/dev/null

if [[ $result_a -eq $result_b ]]; then
  echo "Concurrent quota reservations did not permit exactly one 6 GiB test asset."
  exit 1
fi

echo "PASS: same-key playout idempotency, coordinated output, canonical call locking, and media quota serialization."
