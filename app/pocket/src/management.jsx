/** @jsxImportSource preact */
import { Archive, ArchiveRestore, GitBranch, RefreshCw, Settings2, Trash2 } from 'lucide-preact';
import { Option, Sheet } from './sheet.jsx';
import { downloadHint, grantHelp, hasDraft, names, statusText } from './view.js';
import { NEW } from '../../src/mobile/attachments.js';

const manageLabel = '新建、收起、查看和恢复已收起的会话';

export function NewSession({ client, s, close }) {
  const draft = hasDraft(s, NEW);
  const unavailable = s.network !== 'online' ? '请先连接 Mac，再选择 Agent。' :
    !s.permissions.manage ? grantHelp(s, manageLabel) :
      !s.agents.length ? '未找到可用 Agent。请在 Mac 上打开共享项目，检查已安装的 CLI。' :
        s.pending ? '请等待当前操作完成。' : downloadHint(s);
  return <Sheet title={draft ? '继续新会话草稿' : '新建会话'} close={close}>
    <p>{unavailable || `在「${s.workspace}」选择 Agent。${draft ? '切换 Agent 会保留文字和附件。' : '发送第一条消息时才会创建卡片。'}`}</p>
    {!unavailable && <div class="optionGroup">
      {s.agents.map(agent => <Option key={agent} picked={agent === s.newAgent}
        onClick={() => { close(); client.begin(agent); }}>{names[agent] || agent}</Option>)}
    </div>}
  </Sheet>;
}

export function Management({ s, client, card, panel, setPanel }) {
  const close = () => setPanel(null);
  const disabled = s.network !== 'online' || s.pending || s.issues[card.id]?.uncertain || s.outgoing[card.id] || downloadHint(s);
  const locked = !!(disabled || card.locked);
  const run = (type, token) => {
    close();
    client.manage(type, token);
  };
  const review = s.deleteReview;
  if (review && review.id === card.id) return <Sheet title="删除这张卡片？" close={client.cancelReview}>
    <div class="threadFacts"><b dir="auto">{card.title}</b><p>{s.workspace} · {names[card.agent]}</p></div>
    <p>将停止这张卡片的进程，从 Mac 和手机移除卡片。CLI 历史会保留，删除后无法撤销。</p>
    {(review.draft || hasDraft(s, card.id) || review.links > 0 || review.fork) && <p class="warn">
      {(review.draft || hasDraft(s, card.id)) && '未发送的草稿会丢失。'}
      {review.links > 0 && `将断开 ${review.links} 条共识连线。`}
      {review.fork && '本地分叉快照也会被移除。'}</p>}
    <div class="buttons">
      <button class="soft" onClick={client.cancelReview}>取消</button>
      <button class="danger" disabled={locked || !!card.eraseReason} onClick={() => run('delete', review.token)}>确认删除</button>
    </div>
  </Sheet>;
  if (panel === 'archive') return <Sheet title="收起并断开共识连线？" close={close}>
    <p>「{card.title}」将移到「已收起」。恢复到画布后，原来的 {card.links} 条共识连线需要重新连接。</p>
    <div class="buttons"><button class="soft" onClick={close}>取消</button>
      <button class="primary" disabled={locked} onClick={() => run('archive')}>确认收起</button>
    </div>
  </Sheet>;
  return <Sheet title="会话详情" close={close}>
    <div class="threadFacts">
      <b dir="auto">{card.title}</b>
      <p>{names[card.agent]} · {card.archived ? '已收起' : statusText(card)} · {s.name}</p>
      <p>{s.workspace}{card.branch && <span class="branch"><GitBranch size={15}/>{card.branch}</span>}</p>
    </div>
    <div class="optionGroup">
      <Option icon={RefreshCw} disabled={!!s.pending || !!downloadHint(s)} onClick={() => { close(); client.refresh(); }}>刷新会话</Option>
      <Option icon={Settings2} onClick={() => setPanel('settings')}>连接与权限</Option>
      {s.permissions.manage && (card.archived
        ? <Option icon={ArchiveRestore} disabled={locked} onClick={() => run('restore')}>恢复到画布</Option>
        : <Option icon={Archive} disabled={locked}
          onClick={() => card.links ? setPanel('archive') : run('archive')}>收起会话</Option>)}
      {s.permissions.erase && <button class="option destructive" disabled={locked || !!card.eraseReason}
        onClick={() => run('prepareDelete')}><Trash2 size={19}/><span>删除卡片</span></button>}
    </div>
    {downloadHint(s) ? <p>{downloadHint(s)}</p> : !s.permissions.manage ? <p>{grantHelp(s, manageLabel)}</p> :
      card.locked || card.eraseReason ? <p>{card.locked || card.eraseReason}</p> :
        !s.permissions.erase && <p>需要删除卡片时，{grantHelp(s, '删除卡片')}</p>}
  </Sheet>;
}
