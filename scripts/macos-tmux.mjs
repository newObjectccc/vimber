// Only the full Mac distribution needs a private tmux client. Release builds
// compile pinned upstream sources, never a copy of the maintainer's Homebrew.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const packages = [
  {
    name: 'tmux-3.7c', license: 'COPYING',
    url: 'https://github.com/tmux/tmux/releases/download/3.7c/tmux-3.7c.tar.gz',
    sha: '7c60cae9a0e25288e2e24750aafc9e8800fc7fd4555e447e1b29ee4201cfb3bf',
    notice: '2116115d46eeb1e736acfa562eed14fe6c34760794bc5b484642fe694adde0fd',
  },
  {
    name: 'libevent-2.1.13-stable', license: 'LICENSE',
    url: 'https://github.com/libevent/libevent/releases/download/release-2.1.13-stable/libevent-2.1.13-stable.tar.gz',
    sha: 'f7e9383b8c0baa81b687e5b5eecc01beefaf1b19b64151d95ed61647fe7a315c',
    notice: 'ff02effc9b331edcdac387d198691bfa3e575e7d244ad10cb826aa51ef085670',
  },
  {
    name: 'utf8proc-2.11.3', license: 'LICENSE.md',
    url: 'https://github.com/JuliaStrings/utf8proc/archive/refs/tags/v2.11.3.tar.gz',
    sha: 'abfed50b6d4da51345713661370290f4f4747263ee73dc90356299dfc7990c78',
    notice: '3b510150d34f248a221bb88e1d811238d6c6c18b51231822c42974c39bb07256',
  },
  {
    name: 'jemalloc-5.3.1', license: 'COPYING',
    url: 'https://github.com/jemalloc/jemalloc/releases/download/5.3.1/jemalloc-5.3.1.tar.bz2',
    sha: '3826bc80232f22ed5c4662f3034f799ca316e819103bdc7bb99018a421706f92',
    notice: '94aa2caa98c25d942f58b956c71dba6a99ff98fc3a31cbc669fe2a4cd0268b53',
  },
];

export const runtime = packages.map(p => p.name);
const allocator = 'libjemalloc.2.dylib';
const loadPath = '@executable_path/../Frameworks/' + allocator;
const files = contents => [join(contents, 'Frameworks', allocator), join(contents, 'Helpers/tmux')];
const licenseFile = (contents, p) => join(contents, 'Resources/Licenses', p.name + '.txt');
const checksum = file => createHash('sha256').update(readFileSync(file)).digest('hex');

export function buildTmux(contents, sign) {
  // Short, space-free path for autotools and the private test socket.
  const root = mkdtempSync('/private/tmp/vimber-runtime-');
  const env = { PATH:'/usr/bin:/bin:/usr/sbin:/sbin', HOME:root, SHELL:'/bin/sh', LANG:'en_US.UTF-8',
    MACOSX_DEPLOYMENT_TARGET:'11.0', CC:'clang', CFLAGS:'-Os -ffile-prefix-map=' + root + '=/build -Werror=unguarded-availability-new' };
  const run = (cwd, file, args, extra = {}) => execFileSync(file, args, {
    cwd, env:{...env, ...extra}, stdio:'inherit',
  });
  const make = (cwd, target) => run(cwd, 'make', ['-s', '-j4', target]);
  const [lib, binary] = files(contents);
  try {
    for (const p of packages) {
      const filename = p.name + (p.url.endsWith('.bz2') ? '.tar.bz2' : '.tar.gz');
      const archive = join(root, filename);
      if (process.env.VIMBER_RUNTIME_SOURCES) {
        copyFileSync(resolve(process.env.VIMBER_RUNTIME_SOURCES, filename), archive);
      } else {
        execFileSync('/usr/bin/curl', ['-q', '--fail', '--silent', '--show-error', '--location',
          '--proto', '=https', '--proto-redir', '=https', '--retry', '2', '--max-time', '120',
          '--output', archive, p.url], {stdio:'inherit'});
      }
      assert.equal(checksum(archive), p.sha, 'Unexpected archive digest for ' + filename);
      run(root, 'tar', ['-xf', archive]);
      copyFileSync(join(root, p.name, p.license), licenseFile(contents, p));
    }
    const [tmux, event, utf8, jem] = runtime.map(name => join(root, name));
    run(event, './configure', ['--quiet', '--disable-shared', '--enable-static', '--disable-openssl',
      '--disable-libevent-regress', '--disable-samples']);
    make(event, 'include/event2/event-config.h');
    make(event, 'libevent_core.la');
    make(utf8, 'libutf8proc.a');

    // Darwin's allocator must participate in malloc zone registration. Keep
    // jemalloc dynamic and address it relative to the signed helper.
    run(jem, './configure', ['--quiet', '--disable-static', '--enable-shared', '--with-jemalloc-prefix=',
      '--disable-cxx', '--disable-doc'], {LDFLAGS:'-Wl,-headerpad_max_install_names'});
    make(jem, 'build_lib_shared');
    mkdirSync(join(contents, 'Frameworks'), {recursive:true});
    mkdirSync(join(contents, 'Helpers'), {recursive:true});
    copyFileSync(join(jem, 'lib', allocator), lib);
    run(root, 'install_name_tool', ['-id', loadPath, lib]);
    run(root, 'strip', ['-x', lib]);
    sign(lib);
    // Link using a simple filename even when the output path contains spaces.
    const linked = join(root, allocator);
    copyFileSync(lib, linked);
    run(tmux, './configure', ['--quiet', '--enable-sixel', '--enable-utf8proc', '--enable-jemalloc'], {
      CPPFLAGS:'-I' + event + '/include -I' + utf8, LDFLAGS:'-L' + event + '/.libs -L' + utf8,
      JEMALLOC_CFLAGS:'-I' + jem + '/include', JEMALLOC_LIBS:linked,
    });
    make(tmux, 'tmux');
    copyFileSync(join(tmux, 'tmux'), binary);
    run(root, 'strip', ['-x', binary]);
    sign(binary);
    // Exercise only a freshly built client, never one from a downloaded ZIP.
    assert.equal(execFileSync(binary, ['-V'], {env, encoding:'utf8'}).trim(), 'tmux 3.7c');
    const args = ['-u', '-S', join(root, 'probe'), '-f', '/dev/null'];
    try {
      run(root, binary, [...args, 'new-session', '-d', '-s', 'probe', '/bin/sleep 20']);
      run(root, binary, [...args, 'has-session', '-t', '=probe:']);
    } finally {
      run(root, binary, [...args, 'kill-server']);
    }
  } finally {
    rmSync(root, {recursive:true, force:true});
  }
}

export function verifyTmux(contents, full, verifyCode) {
  for (const p of packages) {
    const path = licenseFile(contents, p);
    if (full) assert.equal(checksum(path), p.notice, 'Incorrect notice for ' + p.name);
    else assert.ok(!existsSync(path));
  }
  for (const path of files(contents)) {
    if (!full) { assert.ok(!existsSync(path)); continue; }
    const stat = lstatSync(path);
    assert.ok(stat.isFile() && stat.mode & 0o111);
    const get = (tool, args) => execFileSync(tool, [...args, path], {encoding:'utf8'}).trim();
    assert.equal(get('lipo', ['-archs']), 'arm64');
    const dependencies = get('otool', ['-L']).split('\n').slice(1).map(line => line.trim().split(' ')[0]);
    assert.ok(dependencies.includes(loadPath));
    for (const dep of dependencies)
      assert.ok(dep === loadPath || /^\/usr\/lib\/[\w.-]+\.dylib$/.test(dep), 'Non-portable library ' + dep);
    assert.ok(!readFileSync(path).includes(Buffer.from('/Users/')), 'Personal path in the terminal runtime');
    verifyCode(path);
  }
}
