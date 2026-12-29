#!/bin/sh
# A discovered CLI pulls each turn from inside its existing interactive session.
# The app never executes this script or types into an unknown terminal.
set -eu
umask 077
cd -P "$(dirname "$0")"
role='__ROLE__'
message() {
  if [ '__LANGUAGE__' = 'zh-CN' ]; then printf '%s\n' "$2"; else printf '%s\n' "$1"; fi
}
case "${VC_SESSION:-}" in
  '__CARD__-'*) ;;
  *) message 'Use this command in the original Vimber session. Check that the CLI preserves VC_SESSION.' '此命令仅供原 Vimber 会话使用。请检查 CLI 是否保留 VC_SESSION。'  >&2; exit 1 ;;
esac
valid() {
  case "$1" in ''|*[!a-f0-9]*) exit 2 ;; esac
  [ "${#1}" = 16 ] || exit 2
}
case "$1" in
  wait)
    # A listener can be ready long before its first assignment.
    (set -C; : > "$role.online") 2>/dev/null || :
    n=0
    while [ "$n" -lt 30 ]; do
      if [ -f closed ]; then cat closed; exit 0; fi
      key=$(cat "$role.current" 2>/dev/null || :)
      if [ -n "$key" ] && [ "$key" != "${2:-}" ] && [ ! -f "mail-$key" ]; then
        valid "$key"
        # An acknowledgement informs the UI only. It can never advance a round.
        (set -C; : > "read-$key") 2>/dev/null || :
        cat "$key.md"
        exit 0
      fi
      n=$((n+1))
      sleep 1
    done
    message 'WAIT · Repeat the same wait command' 'WAIT · 继续使用相同的 wait 命令等待'
    ;;
  report)
    valid "$2"
    [ ! -f closed ] && [ "$2" = "$(cat "$role.current")" ] || exit 3
    case "$role.$3" in work.READY|check.REWORK|check.PASS|*.BLOCKED) ;; *) exit 4 ;; esac
    tmp=$(mktemp .reply.XXXXXXXX)
    trap 'rm -f "$tmp"' EXIT
    {
      printf '%s\n' "$VC_SESSION"
      cat
      printf '\nVIMBER %s %s\n' "$2" "$3"
    } > "$tmp"
    [ "$(wc -c < "$tmp")" -le 131072 ] || { message 'Shorten the report to 128 KiB or less' '请缩短报告至 128 KiB 以内'; exit 5; }
    # Publish once, only after the entire body is on disk.
    ln "$tmp" "mail-$2"
    message 'Handoff complete. Use wait for the next message or end notice.' '已交接。继续用 wait 等待下一条消息或结束通知。'
    ;;
  *) exit 2 ;;
esac
