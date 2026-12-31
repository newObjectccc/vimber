#!/bin/bash
# Bundled by linux-release.mjs. Run as a normal WSL user from the extracted ZIP.
set -euo pipefail
cd -- "$(dirname -- "$0")"
fail() { printf 'Vimber: %s\n' "$*" >&2; exit 1; }

package='@PACKAGE@'
digest='@SHA256@'
arch='@ARCH@'
[[ -d /mnt/wslg && -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" && -n "${WSL_DISTRO_NAME:-}" ]] ||
  fail 'A WSL 2 distribution with WSLg is required. Try wsl --update and wsl --shutdown first.'
[[ $EUID != 0 ]] || fail 'Please use a normal Linux user with sudo access.'
[[ -r /etc/os-release ]] || fail 'Cannot identify your Linux distribution.'
. /etc/os-release
case "$ID" in
  debian) min=12 ;;
  ubuntu) min=24 ;;
  *) fail 'Select a Debian or Ubuntu distribution.' ;;
esac
[[ ${VERSION_ID%%.*} =~ ^[0-9]+$ && ${VERSION_ID%%.*} -ge $min ]] ||
  fail 'Use Ubuntu 24.04 or Debian 12 or newer.'
[[ $(dpkg --print-architecture) == "$arch" ]] || fail "Download the $(dpkg --print-architecture) ZIP for this Linux distribution."
[[ -f $package && ! -L $package ]] || fail 'Extract the entire ZIP before installing.'
command -v sudo >/dev/null || fail 'Install sudo or ask your Linux administrator for help.'
# Stage the package on the Linux filesystem, avoiding apt/DrvFS path issues.
stage=$(mktemp -d /tmp/vimber-install.XXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
cp -- "$package" "$stage/vimber.deb"
printf '%s  %s\n' "$digest" "$stage/vimber.deb" | sha256sum -c - || fail 'Checksum mismatch. Download the ZIP again.'
[[ $(dpkg-deb -f "$stage/vimber.deb" Package) == vimber ]] || fail 'Unexpected package.'
chmod 755 "$stage"
chmod 644 "$stage/vimber.deb"
printf 'Installing Vimber in %s. Enter your Linux password if sudo asks.\n' "$WSL_DISTRO_NAME"
sudo apt-get update
sudo apt-get install "$stage/vimber.deb"
[[ -x /usr/bin/vimber ]] || fail 'Vimber was not installed.'
