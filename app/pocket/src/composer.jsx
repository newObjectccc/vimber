/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  ArchiveRestore, ArrowUp, CircleAlert, Clock3, CodeXml, FileText, GitBranch, Image, LoaderCircle, Package, Plus, Quote, X,
} from 'lucide-preact';
import { Option, Sheet } from './sheet.jsx';
import { draftIssue, grantHelp, insertText, names } from './view.js';
import { Files, Transfer } from './files.jsx';
import { filesIssue, limitText } from '../../src/mobile/attachments.js';

export function Issue({ issue, client }) {
  return <div class="issue" role="alert"><CircleAlert size={17}/><p>{issue.message}</p>
    {issue.uncertain ? <button class="textButton" onClick={client.acknowledge}>我已核对</button> :
      <button class="icon" aria-label="关闭提示" onClick={client.acknowledge}><X size={17}/></button>}
  </div>;
}

export function Composer({ s, card, client, panel, setPanel, onSubmit }) {
  const id = card.id, draft = s.drafts[id] || '', issue = s.issues[id];
  const input = useRef(), caretAfterInsert = useRef(null);
  const pictures = useRef(), documents = useRef();
  const files = s.attachments[id] || [];
  const [fileIssue, setFileIssue] = useState('');
  const pending = s.pending?.id === id;
  const transfer = pending && s.transfer;
  const [stalled, setStalled] = useState(false);
  const sent = s.outgoing[id];
  const error = draftIssue(draft) || (files.length ? filesIssue(files, s.uploadLimits) : '');
  const reason = s.network !== 'online' ? '离线期间，草稿留在当前设备' :
    issue?.uncertain ? '请先核对上次发送结果' : pending ? '正在提交给 Mac' : s.pending ? '正在提交另一个会话的操作' :
    sent ? '已提交，等待同步对话' : !s.permissions.reply ? '此设备仅可查看对话' :
    card.fresh ? (!s.agents.includes(card.agent) ? '当前 Agent 不可用，请重新选择' : '') :
      card.reason || (!s.revision ? '等待同步原会话' : '');
  const enabled = !s.pending && !reason && (!!draft.trim() || !!files.length) && !error;
  const agent = names[card.agent];
  const working = card.status === 'working' && s.network === 'online' && s.permissions.reply;
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    };
    fit();
    if (caretAfterInsert.current !== null && panel === null) {
      el.focus({ preventScroll: true });
      el.setSelectionRange(caretAfterInsert.current, caretAfterInsert.current);
      caretAfterInsert.current = null;
    }
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [draft, id, s.permissions.reply, panel, card.archived, !!transfer, files.length, !!fileIssue, !!issue]);
  useEffect(() => {
    setStalled(false);
    if (!sent) return;
    const timer = setTimeout(() => setStalled(true), 18000);
    return () => clearTimeout(timer);
  }, [sent, id]);

  function submit() {
    if (enabled && client.send()) onSubmit();
  }
  function add(items) {
    if (client.state.id !== id || !items.length) return;
    setFileIssue(client.attach([...(client.state.attachments[id] || []), ...items], id));
  }
  function picked(e) {
    const el = e.currentTarget;
    add(Array.from(el.files || []));
    el.value = '';
  }
  function pick(ref) {
    setPanel(null);
    ref.current.click();
  }
  function insert(kind, reply) {
    const el = input.current;
    if (!el || id !== client.state.id) return;
    if (kind === 'apk' && !s.permissions.download) {
      setPanel(null);
      setFileIssue(s.permissions.download === false ? grantHelp(s, '下载 Agent 回复中的 APK') : '请先更新 Mac 上的 Vimber。');
      return;
    }
    const { text, caret } = insertText(draft, el.selectionStart, el.selectionEnd, kind, reply);
    // Restore focus after the modal has released the underlying editor.
    caretAfterInsert.current = caret;
    setPanel(null);
    client.draft(text);
  }
  const last = panel === 'insert' ? [...s.messages].reverse().find(m => !m.user)?.text : null;
  if (card.archived) return <div class="composer">
    {issue && <Issue issue={issue} client={client}/>}
    <p class="reason">{card.locked || '会话已收起，恢复后可以继续回复'}</p>
    <button class="soft block" disabled={!!(s.pending || card.locked || issue?.uncertain) || s.network !== 'online'}
      onClick={() => client.manage('restore')}><ArchiveRestore size={18}/>恢复到画布</button>
  </div>;
  return <div class="composer">
    {issue && <Issue issue={issue} client={client}/>}
    {fileIssue && <div class="issue" role="alert"><CircleAlert size={17}/><p>{fileIssue}</p>
      <button class="icon" aria-label="关闭附件提示" onClick={() => setFileIssue('')}><X size={17}/></button>
    </div>}
    {transfer && <Transfer transfer={transfer} cancel={client.cancelUpload}/>}
    {stalled && <div class="issue" role="status"><Clock3 size={18}/><p>Mac 已收到提交，尚未看到新记录。请先核对原会话。</p><button class="textButton" onClick={client.acknowledge}>我已核对</button></div>}
    {!transfer && !stalled && !issue?.uncertain && (error || (reason && !working)) &&
      (card.connectionFailed && !error && reason === card.reason
        ? <div class="issue" role="status"><CircleAlert size={17}/><p>{reason}</p></div>
        : <p class={'reason' + (error ? ' warn' : '')} role="status">{error || reason}</p>)}
    {s.permissions.reply && <div class="inputBar">
      <input type="file" hidden multiple accept="image/*" ref={pictures} aria-label="选择图片" onChange={picked}/>
      <input type="file" hidden multiple ref={documents} aria-label="选择文件" onChange={picked}/>
      {!transfer && <Files files={files} disabled={!!s.pending} remove={i => setFileIssue(client.attach(files.filter((_, j) => j !== i), id))}/>}
      <textarea ref={input} aria-label="回复消息" autoCapitalize="sentences" autoComplete="off" enterKeyHint="enter"
        rows={1} value={draft} placeholder={working ? '先写下下一条消息' : card.fresh ? '描述你的任务' : '继续对话'}
        onPaste={e => {
          const items = Array.from(e.clipboardData?.files || []);
          if (!items.length) return;
          e.preventDefault();
          if (s.permissions.upload) add(items);
          else setFileIssue(grantHelp(s, '发送图片和文件到 Mac'));
        }}
        onInput={e => client.draft(e.currentTarget.value)}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
        }}/>
      <div class="composeTools">
        <button class="icon add" onClick={() => setPanel('insert')} aria-label="插入内容"><Plus size={22}/></button>
        {card.branch && <button class="composerBranch" onClick={() => setPanel('thread')} aria-label={'查看分支 ' + card.branch}>
          <GitBranch size={15}/><span>{card.branch}</span>
        </button>}
        <button class="agentName" onClick={() => setPanel(card.fresh ? 'new' : 'thread')}
          aria-label={card.fresh ? '切换 Agent' : '查看 ' + agent + ' 会话详情'}>{agent}</button>
        <button aria-label="发送" class="send" disabled={!enabled}
          onMouseDown={e => e.preventDefault()} onClick={submit}>
          <span>{pending ? <LoaderCircle size={18} class="spin"/> : <ArrowUp size={20} strokeWidth={2.5}/>}</span>
        </button>
      </div>
    </div>}
    {panel === 'insert' && <Sheet title="插入内容" close={() => setPanel(null)}>
      <div class="optionGroup">
        <Option icon={Image} disabled={!s.permissions.upload || !!s.pending} onClick={() => pick(pictures)}>图片</Option>
        <Option icon={FileText} disabled={!s.permissions.upload || !!s.pending} onClick={() => pick(documents)}>文件</Option>
        <Option icon={Package} disabled={!!s.pending} onClick={() => insert('apk')}
          count={s.permissions.download ? '插入请求' : '如何开启'}>向 {agent} 索取 APK</Option>
        <Option icon={CodeXml} onClick={() => insert('code')}>插入代码块</Option>
        <Option icon={Quote} disabled={!last} onClick={() => insert('quote', last)}>引用上一条回复</Option>
      </div>
      <p>{!s.permissions.upload ? grantHelp(s, '发送图片和文件到 Mac') :
        `${limitText(s.uploadLimits)}。${s.demo ? '示例只展示文件信息。' : '发送后文件会保存在 Mac 上，供 Agent 读取。'}`}</p>
    </Sheet>}
  </div>;
}
