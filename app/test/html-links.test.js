import test from 'node:test';
import assert from 'node:assert/strict';
import { htmlLinksAt, labelAt } from '../src/html-links.js';

function terminal(lines, wrapped = [], styled = '') {
  const rows = lines.map((text, i) => {
    const cells = [];
    for (const char of text) {
      const width = /[\u4e00-\u9fff]/.test(char) ? 2 : 1;
      const color = styled.includes(char);
      const cell = { getChars:() => char, getWidth:() => width, isUnderline:() => false,
        isFgDefault:() => !color, getFgColor:() => color ? 7 : 0, getFgColorMode:() => 1 };
      cells.push(cell);
      if (width === 2) cells.push({ ...cell, getChars:() => '', getWidth:() => 0 });
    }
    return { isWrapped:wrapped.includes(i), getCell:x => cells[x],
      translateToString:(_, a, b) => cells.slice(a, b).map(c => c.getChars()).join(''), cols:cells.length };
  });
  return { cols:Math.max(...rows.map(row => row.cols)), rows:rows.length,
    buffer:{ active:{ viewportY:5, getLine:y => rows[y - 5] } } };
}

test('the exact cell range accounts for double width text, wrapped rows and punctuation', () => {
  const t = terminal(['报告 .report/demo/', 'index.HTM。'], [1]);
  assert.deepEqual(htmlLinksAt(t, 0), [{ link:'.report/demo/index.HTM', left:5, right:18 }]);
  assert.deepEqual(htmlLinksAt(t, 1), [{ link:'.report/demo/index.HTM', left:0, right:9 }]);
  assert.deepEqual(htmlLinksAt(terminal(['docs/', 'one.html']), 1), [{ link:'one.html', left:0, right:8 }]);
});

test('both the title and destination of a local Markdown link can open one page', () => {
  const t = terminal(['[Demo](<two words.html>) ./ok.htm?demo=2']);
  assert.deepEqual(htmlLinksAt(t, 0), [
    { link:'two words.html', left:8, right:22 },
    { link:'two words.html', left:1, right:5 },
    { link:'./ok.htm?demo=2', left:25, right:40 },
  ]);
  assert.deepEqual(htmlLinksAt(terminal(['[](ok.html)']), 0), [{ link:'ok.html', left:3, right:10 }]);
});

test('no local link is inferred from an external URL, misleading title or incomplete suffix', () => {
  const t = terminal(['[one.html](https://example.test/else.htm) //host/page.htm ftp://host/file.htm index.html.bak']);
  assert.deepEqual(htmlLinksAt(t, 0), []);
  const link = 'file:///Users/me/view%20here.html#section';
  assert.deepEqual(htmlLinksAt(terminal([link]), 0), [{ link, left:0, right:link.length }]);
});

test('an agent can hide a Markdown target behind an exact styled text label', () => {
  const t = terminal(['Result · 发布检查 OK'], [], '发布检查');
  for (let x = 9; x < 17; x++) assert.equal(labelAt(t, x, 0), '发布检查');
  assert.equal(labelAt(t, 0, 0), undefined);
  assert.equal(labelAt(t, 17, 0), undefined);
});
