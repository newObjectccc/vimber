/** @jsxImportSource preact */
import { tr, feedback, localize } from './i18n.js';
import { Archive, ArchiveRestore, GitBranch, RefreshCw, Settings2, Trash2 } from 'lucide-preact';
import { Option, Sheet } from './sheet.jsx';
import { downloadHint, grantHelp, hasDraft, names, statusText } from './view.js';
import { NEW } from '../../src/mobile/attachments.js';

let manageLabel;
localize(() => {
  manageLabel = tr('Create, archive, view and restore sessions');
});

export function NewSession({ client, s, close }) {
  const draft = hasDraft(s, NEW);
  const unavailable = s.network !== 'online' ? tr('Connect to your Mac before choosing an agent.') :
    !s.permissions.manage ? grantHelp(s, manageLabel) :
      !s.agents.length ? tr('No agents available. Open the shared project on your Mac and check the installed CLIs.') :
        s.pending ? tr('Wait for the current operation to finish.') : downloadHint(s);
  return <Sheet title={draft ? tr('Resume new session draft') : tr('Create session')} close={close}>
    <p>{unavailable || tr('Choose an agent for “{0}”. {1}', s.workspace, draft ? tr('Switching agents keeps text and attachments.') : tr('A card is created when you send the first message.'))}</p>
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
  if (review && review.id === card.id) return <Sheet title={tr('Delete this card?')} close={client.cancelReview}>
    <div class="threadFacts"><b dir="auto">{card.title}</b><p>{s.workspace} · {names[card.agent]}</p></div>
    <p>{tr('This will stop the card’s processes and remove it from your Mac and phone. CLI history stays. You can’t undo deletion.')}</p>
    {(review.draft || hasDraft(s, card.id) || review.links > 0 || review.fork) && <p class="warn">
      {(review.draft || hasDraft(s, card.id)) && tr('Unsent drafts will be lost.')} {' '}
      {review.links > 0 && tr('This will remove {0} context links.', review.links)} {' '}
      {review.fork && tr('The local fork snapshot will also be deleted.')}</p>}
    <div class="buttons">
      <button class="soft" onClick={client.cancelReview}>{tr('Cancel')}</button>
      <button class="danger" disabled={locked || !!card.eraseReason} onClick={() => run('delete', review.token)}>{tr('Confirm deletion')}</button>
    </div>
  </Sheet>;
  if (panel === 'archive') return <Sheet title={tr('Archive and unlink context?')} close={close}>
    <p>{tr('“{0}” will move to Archived. When you restore it to the canvas, reconnect its shared context ({1} links).', card.title, card.links)}</p>
    <div class="buttons"><button class="soft" onClick={close}>{tr('Cancel')}</button>
      <button class="primary" disabled={locked} onClick={() => run('archive')}>{tr('Confirm archive')}</button>
    </div>
  </Sheet>;
  return <Sheet title={tr('Session details')} close={close}>
    <div class="threadFacts">
      <b dir="auto">{card.title}</b>
      <p>{names[card.agent]} · {card.archived ? tr('Archived') : statusText(card)} · {s.name}</p>
      <p>{s.workspace}{card.branch && <span class="branch"><GitBranch size={15}/>{card.branch}</span>}</p>
    </div>
    <div class="optionGroup">
      <Option icon={RefreshCw} disabled={!!s.pending || !!downloadHint(s)} onClick={() => { close(); client.refresh(); }}>{tr('Refresh session')}</Option>
      <Option icon={Settings2} onClick={() => setPanel('settings')}>{tr('Connection and permissions')}</Option>
      {s.permissions.manage && (card.archived
        ? <Option icon={ArchiveRestore} disabled={locked} onClick={() => run('restore')}>{tr('Restore to canvas')}</Option>
        : <Option icon={Archive} disabled={locked}
          onClick={() => card.links ? setPanel('archive') : run('archive')}>{tr('Archive session')}</Option>)}
      {s.permissions.erase && <button class="option destructive" disabled={locked || !!card.eraseReason}
        onClick={() => run('prepareDelete')}><Trash2 size={19}/><span>{tr('Delete card')}</span></button>}
    </div>
    {downloadHint(s) ? <p>{downloadHint(s)}</p> : !s.permissions.manage ? <p>{grantHelp(s, manageLabel)}</p> :
      card.locked || card.eraseReason ? <p>{feedback(card.locked || card.eraseReason)}</p> :
        !s.permissions.erase && <p>{tr('To delete a card,')}{grantHelp(s, tr('Delete card'))}</p>}
  </Sheet>;
}
