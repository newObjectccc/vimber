// One filename can have both an index and a worktree delta. Never conflate
// the session filter with the full contents of Git's shared staging area.
const collator = new Intl.Collator('zh-Hans', { numeric:true });
export const SCOPES = { work: '工作区', session: '本会话', staged: '暂存区', compare:'对比 main' };
export const stateName = { A:'新增', M:'修改', R:'重命名', D:'删除', '?':'未跟踪', U:'冲突', T:'类型变化', C:'复制', '=':'已提交' };

export function groups(status) {
  const rows = Object.entries(status.files).map(([path, f]) => ({ ...f, path }));
  rows.sort((a, b) => Number(b.related) - Number(a.related) || collator.compare(a.path, b.path));
  return {
    work: rows.filter(f => f.work || f.index),
    session: rows.filter(f => f.related || status.private),
    staged: rows.filter(f => f.index),
    compare: rows.filter(f => f.change),
  };
}

export function visibleName(text) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function fileState(file, scope) {
  if (scope === 'compare') return file.change;
  if (file.conflict) return 'U';
  return scope === 'staged' ? file.index : file.work || file.index || '=';
}

export function branchLabel(name, head) {
  return !name || name === '(detached)' ? 'HEAD · '+head.slice(0,8) : visibleName(name);
}

// A checkout has a physical location, a branch may not. A detached tree
// appears only under worktrees. A branch checked out twice still has one ref.
export function locations(entries, trees, query = '') {
  const seen = new Set();
  const terms = query.toLowerCase().trim().split(/\s+/);
  return entries.filter(e => {
    if (trees ? !e.root : !e.name || !e.head || seen.has(e.name)) return false;
    if (!terms.every(term => [e.name,e.root,e.head].some(s => s?.toLowerCase().includes(term)))) return false;
    seen.add(e.name);
    return true;
  });
}

export function undoStage(file, scope) {
  return scope === 'staged' || !!file.index && !file.work;
}

// Parse the hunk itself, never file names or text from the Git header. The
// left and right numbers advance independently. A no-newline marker belongs
// to the preceding line and never consumes another source line.
export function parsePatch(text) {
  const hunks = [], meta = [];
  const result = { hunks, meta, plus:0, minus:0, binary:false, tooLong:false };
  let hunk, old, next, last;
  if (text.split('\n', 6002).length > 6001) return { ...result, tooLong:true };
  for (const line of text.split('\n')) {
    const range = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (range) {
      old = +range[1]; next = +range[2];
      hunk = { header:line, lines:[] };
      hunks.push(hunk);
      last = null;
    } else if (line.startsWith('diff --git ')) {
      hunk = last = null;
    } else if (!hunk) {
      if (/^Binary files /.test(line)) result.binary = true;
      else if (/^(old mode |new mode |new file mode |deleted file mode |similarity index |rename (from|to) )/.test(line)) meta.push(line);
    } else if (line.startsWith('\\') && last) last.noEol = true;
    else if (line && ' +-'.includes(line[0])) {
      const sign = line[0];
      last = { sign, text:line.slice(1).replace(/\r$/, ''), old:sign === '+' ? '' : old++, next:sign === '-' ? '' : next++ };
      hunk.lines.push(last);
      if (sign === '+') result.plus++;
      if (sign === '-') result.minus++;
    }
  }
  return result;
}

// A partially staged file can have opposite changes in its two layers.
// Keep both diffs intact and only flatten the navigation order.
export function parseReview(patch) {
  const work = parsePatch(patch.text);
  if (!patch.cached) return work;
  const staged = parsePatch(patch.cached.text);
  return {
    layers:[work,staged], hunks:[...work.hunks,...staged.hunks],
    tooLong:work.tooLong || staged.tooLong,
  };
}

// For replacement runs pair lines in order. Insert spacers rather than
// advancing the other file's line number. Unicode code points stay intact.
function intraline(a,b) {
  if (!a || !b || a.text.length + b.text.length > 3000) return [a,b];
  const x = Array.from(a.text), y = Array.from(b.text);
  let i=0, n=0;
  while (i < x.length && x[i] === y[i]) i++;
  while (n < Math.min(x.length,y.length)-i && x[x.length-1-n] === y[y.length-1-n]) n++;
  const part = (line, chars) => {
    const focus = chars.slice(i,chars.length-n).join('');
    if (!focus || !(i+n)) return line;
    return { ...line, parts:[chars.slice(0,i).join(''),focus,chars.slice(chars.length-n).join('')] };
  };
  return [part(a,x),part(b,y)];
}

export function rows(lines, split) {
  const out=[];
  let i=0;
  while (i < lines.length) {
    if (lines[i].sign === ' ') {
      out.push(split ? [lines[i],lines[i]] : [lines[i]]);
      i++; continue;
    }
    const minus=[], plus=[];
    while (lines[i]?.sign === '-') minus.push(lines[i++]);
    while (lines[i]?.sign === '+') plus.push(lines[i++]);
    const pairs = Array.from({length: Math.max(minus.length,plus.length)}, (_, k) => intraline(minus[k],plus[k]));
    if (split) out.push(...pairs);
    else for (const col of [0,1]) for (const pair of pairs) if (pair[col]) out.push([pair[col]]);
  }
  return out;
}
