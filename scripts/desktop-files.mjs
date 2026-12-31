// Keep the publisher, Mac release verifier and Linux packager in agreement.
export const linuxArch = {
  amd64: { node: 'x64',   rpm: 'x86_64',  triple: 'x86_64-unknown-linux-gnu' },
  arm64: { node: 'arm64', rpm: 'aarch64', triple: 'aarch64-unknown-linux-gnu' },
};

export function desktopFiles(version, arch) {
  if (!Object.hasOwn(linuxArch, arch)) throw Error('Unsupported architecture');
  const base = 'Vimber-' + version;
  return {
    deb: base + '-linux-' + arch + '.deb',
    rpm: base + '-linux-' + arch + '.rpm',
    tar: base + '-linux-' + arch + '.tar.gz',
    windows: base + '-windows-wsl2-' + arch + '.zip',
  };
}
