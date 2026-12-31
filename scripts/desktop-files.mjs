import { readFileSync } from 'node:fs';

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

// The ZIP must contain the exact scripts from this tag and its matching DEB.
export function wslInstallers(arch,deb,hash) {
  const template = name => readFileSync(new URL('./windows/'+name,import.meta.url),'utf8').replaceAll('\r\n','\n');
  return {
    'Install-Vimber.cmd': template('Install-Vimber.cmd').replaceAll('\n','\r\n'),
    'Install-Vimber.sh': template('Install-Vimber.sh')
      .replace('@PACKAGE@',deb).replace('@SHA256@',hash).replace('@ARCH@',arch),
  };
}
