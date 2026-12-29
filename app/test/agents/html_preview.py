"""python3 -B test/agents/html_preview.py <artifacts>"""

import shutil

from preview import run_preview
from run import APP


def prepare(home, cwd, config):
    # The main checkout's report may be outside the active worktree.
    report = home / "main" / ".report/board-drag/index.html"
    assets = report.parent / "assets"
    assets.mkdir(parents=True)
    shutil.copyfile(APP / "src-tauri/icons/128x128.png", assets / "sample picture.png")
    (assets / "board.css").write_text("h1{color:rgb(22, 96, 82)} body{background:#f5f6f7;padding:20px;height:2000px}")
    (assets / "board.js").write_text("""
      document.querySelector('h1').textContent = 'Live board';
      addEventListener('scroll', () => parent.postMessage({ top:scrollY }, '*'));
      let escaped = false;
      document.addEventListener('keydown', e => { if (e.key === 'Escape') escaped = true; });
      addEventListener('message', async e => {
        if (e.data !== 'test-photo') return;
        document.querySelector('a').click();
        const dialog = document.querySelector('dialog');
        await dialog.querySelector('img').decode();
        const width = dialog.querySelector('img').naturalWidth;
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }));
        parent.postMessage({ photo:width, escaped, open:dialog.open }, '*');
      });
      addEventListener('load', async () => {
        let parentAccess = false, network = false;
        try { parentAccess = !!parent.document; } catch {}
        const blocked = [];
        addEventListener('securitypolicyviolation', e => blocked.push(e.effectiveDirective));
        try { network = !!await fetch('http://127.0.0.1:1/blocked'); } catch {}
        setTimeout(() => parent.postMessage({ proof:true,
          width:document.images[0].naturalWidth, color:getComputedStyle(document.querySelector('h1')).color,
          parentAccess, ipc:!!window.__TAURI_INTERNALS__, network, blocked
        }, '*'), 100);
      });
    """)
    header = '<!doctype html>\n<html lang="zh-CN"><meta charset="utf-8">\n'
    report.write_text(header + """<title>Interactive example</title>
<link rel="stylesheet" href="assets/board.css">
<h1>项目看板</h1>
<a href="assets/sample%20picture.png" target="_blank"><img src="assets/sample%20picture.png"></a>
<p>拖动任务时，详情与评论草稿保留在页面中。</p>
<script>parent.postMessage('page script', '*')</script>
<script src="assets/board.js"></script>
</html>""")
    other = cwd / ".report/test/index.html"
    other.parent.mkdir(parents=True)
    other.write_text(header + "<title>Second report</title>\n<h1>验收结果</h1>\n" + "<p>通过</p>\n" * 80)
    (cwd / "unlinked.html").write_text(report.read_text())
    return lambda: f"两份文档。\n\n[项目验收报告](.report/test/index.html) · [交互原型]({report})"


if __name__ == "__main__":
    run_preview("html_preview.js", prepare)
