#!/bin/sh
# A unique VC_SESSION per launch keeps a late hook from an old process
# from changing the status of a restarted card.
[ -n "$VC_SESSION" ] && [ -n "$VC_STATUS_DIR" ] || exit 0
umask 077
f="$VC_STATUS_DIR/$VC_SESSION"
# An idle notification isn't a turn result. Keep the underlying event intact.
[ "$1" != Notification ] || f="$f.notice"
tmp="$f.tmp.$$"
trap 'rm -f "$tmp"' EXIT
{ printf '%s\n' "$1"; cat; } > "$tmp" || exit 0
# Child agents inherit this environment. Check top-level JSON fields before
# replacing the parent's last event. A tool body may contain the same keys.
if LC_ALL=C /usr/bin/grep -Eq '"(agent_id|calling_session_id)"' "$tmp"; then
  for key in agent_id calling_session_id; do
    if /usr/bin/tail -n +2 "$tmp" | /usr/bin/plutil -extract "$key" raw -expect string -o - - >/dev/null 2>&1; then
      exit 0
    fi
  done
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
mv -f "$tmp" "$f" || exit 0
trap - EXIT
if [ -n "$addr" ] && [ -n "$body" ]; then
  result=$(printf '%s\t%s\t%s\n' "$VC_CARD_ID" "$VC_SESSION" "$body" | /usr/bin/nc -w 40 -U "$addr" 2>/dev/null)
  case "$result" in
    allow|deny) printf '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"%s"}}}\n' "$result" ;;
  esac
fi
if [ "$1" = UserPromptSubmit ] && [ "$VC_CONTEXT_VERSION" = 1 ]; then
  "$VC_STATUS_DIR/../hooks/vc-consensus.sh" </dev/null
fi
exit 0
