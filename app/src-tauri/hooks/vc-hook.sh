#!/bin/sh
# A unique VC_SESSION per launch keeps a late hook from an old process
# from changing the status of a restarted card.
[ -n "$VC_SESSION" ] && [ -n "$VC_STATUS_DIR" ] || exit 0
umask 077
# Droid shows even an empty successful hook in the main chat. Keep the row
# in its detailed transcript, including for intentionally ignored child events.
done_without_context() {
  if [ "$VC_AGENT" = droid ]; then
    printf '%s\n' '{"suppressOutput":true}'
  fi
  exit 0
}
hook_error() {
  # Report a non-blocking failure without sending a success payload.
  [ "$VC_AGENT" != droid ] || exit 1
  exit 0
}
f="$VC_STATUS_DIR/$VC_SESSION"
# An idle notification isn't a turn result. Keep the underlying event intact.
[ "$1" != Notification ] || f="$f.notice"
tmp="$f.tmp.$$"
trap 'rm -f "$tmp"' EXIT
{ printf '%s\n' "$1"; cat; } > "$tmp" || hook_error
# Child agents inherit this environment. Check top-level JSON fields before
# replacing the parent's last event. A tool body may contain the same keys.
if LC_ALL=C /usr/bin/grep -Eq '"(agent_id|calling_session_id)"' "$tmp"; then
  if [ -x /usr/bin/plutil ]; then
    for key in agent_id calling_session_id; do
      if /usr/bin/tail -n +2 "$tmp" | /usr/bin/plutil -extract "$key" raw -expect string -o - - >/dev/null 2>&1; then
        done_without_context
      fi
    done
  else
    [ -x /usr/bin/jq ] || hook_error
    if /usr/bin/tail -n +2 "$tmp" | /usr/bin/jq -e '(.agent_id | type == "string") or (.calling_session_id | type == "string")' >/dev/null 2>&1; then
      done_without_context
    fi
  fi
fi
if [ "$1" = UserPromptSubmit ] && [ ! -e "$f.prompt" ]; then
  ln "$tmp" "$f.prompt" 2>/dev/null || :
fi
# A phone can answer only a current Claude PermissionRequest on its own
# connection. No broker, timeout or invalid response means normal CLI handling.
addr=
body=
socket="$VC_STATUS_DIR/.pocket-socket"
if [ "$1" = PermissionRequest ] && [ "$VC_AGENT" = claude ] && [ -S "$socket" ]; then
  addr=$(/usr/bin/readlink "$socket") || addr=
  body=$(/usr/bin/tail -n +2 "$tmp" | /usr/bin/tr -d '\n')
fi
mv -f "$tmp" "$f" || hook_error
trap - EXIT
if [ -n "$addr" ] && [ -n "$body" ]; then
  result=$(printf '%s\t%s\t%s\n' "$VC_CARD_ID" "$VC_SESSION" "$body" | /usr/bin/nc -w 110 -U "$addr" 2>/dev/null)
  case "$result" in
    answer:*) printf '%s\n' "${result#answer:}" ;;
    allow|deny) printf '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"%s"}}}\n' "$result" ;;
  esac
fi
if [ "$1" = UserPromptSubmit ] && [ "$VC_CONTEXT_VERSION" = 1 ]; then
  # The worker emits a single JSON object with both context and display flags.
  "$VC_STATUS_DIR/../hooks/vc-consensus.sh" </dev/null || hook_error
  exit 0
fi
done_without_context
