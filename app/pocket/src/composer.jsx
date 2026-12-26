/** @jsxImportSource preact */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  ArrowUp, CircleAlert, Clock3, CodeXml, GitBranch, LoaderCircle, Plus, Quote, X,
} from 'lucide-preact';
import { Option, Sheet } from './sheet.jsx';
import { draftIssue, insertText, names } from './view.js';

export function Issue({ issue, client }) {
  return <div class="issue" role="alert"><CircleAlert size={17}/><p>{issue.message}</p>
    {issue.uncertain ? <button class="textButton" onClick={client.acknowledge}>我已核对</button> :
      <button class="icon" aria-label="关闭提示" onClick={client.acknowledge}><X size={17}/></button>}
  </div>;
}

export function Composer({ s, card, client, panel, setPanel }) {
  const id = card.id, draft = s.drafts[id] || '', issue = s.issues[id];
  const input = useRef(), caretAfterInsert = useRef(null);
  const pending = s.pending?.id === id;
  const [stalled, setStalled] = useState(false);
  const sent = s.outgoing[id];
  const error = draftIssue(draft);
  const reason = s.network !== 'online' ? '离线期间，草稿留在当前设备' :
    issue?.uncertain ? '请先核对上次发送结果' : pending ? '正在提交给 Mac' : s.pending ? '正在提交另一个会话的操作' :
    sent ? '已提交，等待同步对话' : !s.permissions.reply ? '此设备仅可查看对话' :
    card.reason || (!s.revision ? '等待同步原会话' : '');
  const enabled = !s.pending && !reason && !!draft.trim() && !error;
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
  }, [draft, id, s.permissions.reply, panel]);
  useEffect(() => {
    setStalled(false);
    if (!sent) return;
    const timer = setTimeout(() => setStalled(true), 18000);
    return () => clearTimeout(timer);
  }, [sent, id]);

  function submit() {
    if (enabled) client.send();
  }
  function insert(kind, reply) {
    const el = input.current;
    if (!el || id !== client.state.id) return;
    const { text, caret } = insertText(draft, el.selectionStart, el.selectionEnd, kind, reply);
    // Restore focus after the modal has released the underlying editor.
    caretAfterInsert.current = caret;
    setPanel(null);
    client.draft(text);
  }
  const last = panel === 'insert' ? [...s.messages].reverse().find(m => !m.user)?.text : null;
  return <div class="composer">
    {issue && <Issue issue={issue} client={client}/>}
    {stalled && <div class="issue" role="status"><Clock3 size={18}/><p>Mac 已收到提交，尚未看到新记录。请先核对原会话。</p><button class="textButton" onClick={client.acknowledge}>我已核对</button></div>}
    {!stalled && !issue?.uncertain && (error || (reason && !working)) &&
      <p class={'reason' + (error ? ' warn' : '')} role="status">{error || reason}</p>}
    {s.permissions.reply && <div class="inputBar">
      <textarea ref={input} aria-label="回复消息" autoCapitalize="sentences" autoComplete="off" enterKeyHint="enter"
        rows={1} value={draft} placeholder={working ? '先写下下一条消息' : '继续对话'}
        onInput={e => client.draft(e.currentTarget.value)}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); }
        }}/>
      <div class="composeTools">
        <button class="icon add" onClick={() => setPanel('insert')} aria-label="插入内容"><Plus size={22}/></button>
        {card.branch && <button class="composerBranch" onClick={() => setPanel('thread')} aria-label={'查看分支 ' + card.branch}>
          <GitBranch size={15}/><span>{card.branch}</span>
        </button>}
        <button class="agentName" onClick={() => setPanel('thread')} aria-label={'查看 ' + agent + ' 会话详情'}>{agent}</button>
        <button aria-label="发送" class="send" disabled={!enabled}
          onMouseDown={e => e.preventDefault()} onClick={submit}>
          <span>{pending ? <LoaderCircle size={18} class="spin"/> : <ArrowUp size={20} strokeWidth={2.5}/>}</span>
        </button>
      </div>
    </div>}
    {panel === 'insert' && <Sheet title="插入内容" close={() => setPanel(null)}>
      <div class="optionGroup">
        <Option icon={CodeXml} onClick={() => insert('code')}>插入代码块</Option>
        <Option icon={Quote} disabled={!last} onClick={() => insert('quote', last)}>引用上一条回复</Option>
      </div>
    </Sheet>}
  </div>;
}
