#!/bin/bash
# Linux-side rehearsal. Use a disposable Debian/Ubuntu test user with Vimber
# already installed. This does not exercise wsl.exe, WSLg or the Start menu.
set -euo pipefail
[[ $EUID != 0 && $# == 1 && -x /usr/bin/vimber ]] ||
  { echo 'As a non-root user after installing Vimber, run test-wsl-package.sh <Linux release directory>.' >&2; exit 1; }
dir=$(realpath "$1")
arch=$(dpkg --print-architecture)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/Installer with spaces" "$tmp/bin"
cd "$tmp/Installer with spaces"
unzip -q "$dir"/*-windows-wsl2-"$arch".zip
deb=(*.deb)
[[ ${#deb[@]} == 1 && -f $deb && -f Install-Vimber.cmd && -f Install-Vimber.sh ]]
cmp "$deb" "$dir/$deb"
! grep -q $'\r' Install-Vimber.sh || exit 1
awk '!/\r$/ { exit 1 }' Install-Vimber.cmd
grep -Fq -- '--cd "%~dp0." --exec /bin/bash ./Install-Vimber.sh' Install-Vimber.cmd
bash -n Install-Vimber.sh
export PATH="$tmp/bin:/usr/bin:/bin" LOG="$tmp/calls"
# Never call sudo. Check how apt would handle the staged input instead.
cat >"$tmp/bin/sudo" <<'MOCK'
#!/bin/bash
set -euo pipefail
printf '%s\n' "$*" >>"$LOG"
[[ $1 == apt-get ]]
case "$2" in
  update) [[ $# == 2 ]] ;;
  install) [[ $# == 3 && $3 == /tmp/vimber-install.*/vimber.deb && -r $3 ]]
           /usr/bin/apt-get -s install "$3" ;;
  *) exit 1 ;;
esac
MOCK
chmod +x "$tmp/bin/sudo"
reject() {
  : >"$LOG"
  if /bin/bash "$1" >"$tmp/last" 2>&1; then echo "Unexpected success: $2"; exit 1; fi
  grep -Fq "$2" "$tmp/last" || { cat "$tmp/last"; exit 1; }
  [[ ! -s $LOG ]]
  echo "PASS rejected before sudo: $2"
}
unset DISPLAY WAYLAND_DISPLAY WSL_DISTRO_NAME
reject Install-Vimber.sh 'WSLg is required'
# Only the scratch copy sees a mock WSLg directory. Production has no override.
sed 's|-d /mnt/wslg|-d .|' Install-Vimber.sh >test.sh
export DISPLAY=:99 WSL_DISTRO_NAME=test
sed "s/^arch=.*/arch=wrong/" test.sh >wrong.sh
reject wrong.sh "Download the $arch ZIP"
mv "$deb" "$tmp/original"
reject test.sh 'Extract the entire ZIP'
ln -s "$tmp/original" "$deb"
reject test.sh 'Extract the entire ZIP'
unlink "$deb"
echo 'damaged archive' >"$deb"
reject test.sh 'Checksum mismatch'
mv "$tmp/original" "$deb"
/bin/bash test.sh
[[ $(wc -l <"$LOG") == 2 && $(head -1 "$LOG") == 'apt-get update' ]]
stage=$(tail -1 "$LOG" | cut -d' ' -f3)
[[ $stage == /tmp/vimber-install.*/vimber.deb && ! -e $(dirname "$stage") ]]
echo "PASS $arch installer, digest, apt simulation and staging cleanup"
