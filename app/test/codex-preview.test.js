import test from 'node:test';
import assert from 'node:assert/strict';
import { codexDocumentPane } from '../src/codex-preview.js';

const unavailable = 'Image preview unavailable in this terminal';

// xterm's columns count cells, including the second half of wide glyphs.
function terminal({ tabs = 'exec-aa…1de.png ×', active = 0, meta = 'PNG · 1536 × 1024',
  message = [unavailable], footer = ['esc close · c copy path · p show path'], cols = 180, edge = 110 } = {}) {
  const rows = 32;
  function line(text, header = false) {
    const cells = [];
    let tab = 0;
    for (const char of text) {
      const selected = header && tab === active;
      const wide = /[\u4e00-\u9fff]/.test(char);
      cells.push({ getChars: () => char, isBold: () => selected, isInverse: () => false, getWidth: () => wide ? 2 : 1 });
      if (wide) cells.push({ getChars: () => '', getWidth: () => 0 });
      if (char === '×') tab++;
    }
    return {
      getCell: x => cells[x],
      translateToString: (_, start, end) => cells.slice(start, end).map(c => c.getChars()).join('').trimEnd(),
    };
  }
  const lines = Array.from({ length: rows }, (_, i) => {
    const right = i === 0 ? tabs + '    +  ›' : i === 1 ? meta : message[i - 4] || footer[i - (rows - footer.length)] || '';
    const left = edge < 0 ? '' : '你好' + ' '.repeat(edge - 4) + '│';
    return line((left + ' ' + right).padEnd(cols + 2) + '024', i === 0);
  });
  return { cols, rows, buffer: { active: { viewportY: 3, getLine: y => lines[y - 3] } } };
}

test('uses the actual cell divider, source dimensions and abbreviated tab from Codex', () => {
  assert.deepEqual(codexDocumentPane(terminal()), {
    tab: { label: 'exec-aa…1de.png', format: 'PNG', width: 1536, height: 1024 },
    edge: 110, end: 5, bottom: 31,
  });
});

test('respects selected tabs, wrapped messages and desktop actions below the image', () => {
  const tabs = 'first.png ×   设计 图.webp ×';
  const pane = codexDocumentPane(terminal({ tabs, active: 1, meta: 'WEBP · 80 × 120',
    message: ['Image preview unavailable', 'in this terminal', '', 'Open in Preview', 'Show in Finder'] }));
  assert.deepEqual(pane.tab, { label: '设计 图.webp', format: 'WEBP', width: 80, height: 120 });
  assert.equal(pane.end, 6);
  assert.equal(pane.bottom, 7);
  assert.equal(codexDocumentPane(terminal({ tabs, active: 0 })).tab.label, 'first.png');
  assert.equal(codexDocumentPane(terminal({ tabs, active: -1 })), undefined);
});

test('supports a full-width document on a narrow terminal and ignores stale cells after resize', () => {
  const pane = codexDocumentPane(terminal({ cols: 65, edge: -1 }));
  assert.equal(pane.edge, -1);
  assert.equal(pane.tab.height, 1024);
  assert.equal(pane.bottom, 31);
});

test('does not cover a native image, a path popover, ordinary output or unsupported documents', () => {
  for (const change of [
    { message: [] }, { message: ['Image preview unavailable', 'see notes'] },
    { meta: 'File path' }, { meta: 'PNG · 0 × 80' }, { meta: 'SVG · 80 × 80' },
    { tabs: 'README.md ×' }, { tabs: 'exec-…ab.png' }, { tabs: 'exec-…ab.png ×', cols: 117 },
  ]) assert.equal(codexDocumentPane(terminal(change)), undefined);
});

test('identifies a Codex HTML tab by selected cells, visible source and two-line footer', () => {
  const pane = codexDocumentPane(terminal({
    tabs: 'test/i….html ×  bo…rag/in…ml ×', active: 1, meta: '1 <!doctype html>',
    message: ['4 <title>看板 · 方案</title>', '5   <style>', '   body{color:blue}'],
    footer: ['esc close · c copy path · p show path · ↑/↓ read', 'f3 find · Tab link · ⌃x [ select'],
  }));
  assert.deepEqual(pane, {
    html: true, edge: 110, bottom: 30,
    tab: { label: 'bo…rag/in…ml', lines: [[1, '<!doctype html>'], [4, '<title>看板 · 方案</title>'], [5, '<style>']] },
  });
});

test('retains text samples in a wrapped gutterless HTML reader and uses only the visible tab', () => {
  const options = { tabs: '项目.HTM ×', meta: '<html lang="zh-CN"><meta   ↑',
    message: ['charset="utf-8">'], cols: 112, edge: 74,
    footer: ['esc close · c copy path', 'p show path · ↑/↓ read · f3 find …'] };
  assert.deepEqual(codexDocumentPane(terminal(options)).tab, {
    label: '项目.HTM', lines: [[0, '<html lang="zh-CN"><meta'], [0, 'charset="utf-8">']],
  });
  assert.equal(codexDocumentPane(terminal({ ...options, cols: 93, edge: -1 })).edge, -1);
  for (const change of [
    { tabs: 'index.html.txt ×' }, { tabs: 'index.html ×  readme.md ×', active: 1 },
    { footer: ['p/esc hide path · c copy path'] }, { footer: ['Find in file'] },
    { meta: '', message: [] }, { tabs: 'x.html ×   y.htm ×', active: -1 },
  ]) assert.equal(codexDocumentPane(terminal({ ...options, ...change })), undefined);
});
