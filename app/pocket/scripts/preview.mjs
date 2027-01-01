import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve('gen/demo');
const html = await readFile(join(root, 'index.html'), 'utf8');
const css = await readFile(join(root, html.match(/href="(\.?\/assets\/[^"]+\.css)"/)[1]), 'utf8');
const js = await readFile(join(root, html.match(/src="(\.?\/assets\/[^"]+\.js)"/)[1]), 'utf8');
// Make the exported demo self-contained and explicitly disable network access.
const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:">`;
const page = html
  .replace('<meta charset="UTF-8">', match => match + policy)
  .replace(/<script type="module".*?<\/script>/, '')
  .replace(/<link rel="stylesheet".*?>/, () => '<style>' + css + '</style>')
  .replace('</body>', () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script></body>');
await writeFile(join(root, 'preview.html'), page);
