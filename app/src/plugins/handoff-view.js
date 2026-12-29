import { tr } from '../i18n.js';
import { esc } from '../ansi.js';
import { cardTitles } from '../canvas.js';
import { agentName } from '../canvas-dom.js';
import { block, button, icon, provider, disable } from './ui.js';
import { choices, sameVersion, statusLabel } from './inbox.js';
import { personalRequest, answered } from './follow-up.js';
import { deadline } from './deadlines.js';
import { validProposal } from './handoff.js';

const line = (glyph,label,body) => `<div class="db-step">
  <span>${icon(glyph,18)} ${label}</span><div>${body}</div></div>`;

function handoffSummary(h,items,card,workspace,quick) {
  const f = h.form;
  const person = card || f;
  const title = card ? cardTitles(h.state.cards)(card) : '';
  const label = card ? tr('Continue “{0}”', esc(title)) : tr('Create session');
  const path = card?.cwd || workspace.path;
  const where = `<strong>${agentName(person)} · ${esc(workspace.name)}</strong>
    <p>${label}${card ? ' · '+esc(statusLabel[h.status(card)] || tr('Needs review')) : ''}</p>
    ${h.demo ? '' : `<small class="vc-path">${esc(h.host.tilde(path))}</small>`}`;
  const sources = items.map(i => `<div class="vc-row">${provider(i.source)}<span>${esc(i.title)}</span></div>`).join('');
  const originals = items.map(i => `<div class="db-input"><strong>${esc(i.title)}</strong>
    <div class="vc-copyable">${esc(i.body || tr('No additional instructions'))}</div></div>`).join('');
  const content = h.demo ? originals : h.proposal?.prompt ? `<pre class="vc-code vc-prompt">${esc(h.proposal.prompt)}</pre>` : '';
  const notes = f.notes ? `<p class="vc-copyable">${esc(f.notes)}</p>` : '';
  const review = !f.review ? tr('You accept the result directly.') :
    h.demo ? tr('A separate session checks first, then you accept.') :
    f.auto ? tr('A new session will review the delivery automatically before you accept.') :
    quick ? tr('Automatic execution opens a separate review session after delivery. You make the final acceptance decision.') :
    tr('Confirm delivery first, then send the review to a new session.');
  const brief = `<div class="db-attachments">${sources}</div>${notes}
    <div class="vc-row vc-wrap db-plan-tools">
      ${content ? block(h.demo ? tr('View full original') : tr('View full content'),content) : ''}
      ${!f.notes && f.suggestion ? button('adopt',tr('See AI suggestions'),'spark','quiet tight') : ''}
      ${button('notes',f.notes ? tr('Edit instructions') : tr('Add a note'),'plus','quiet tight')}
    </div>`;
  const pending = items.filter(i => !answered(h.state,i) && personalRequest(i));
  const remind = pending.map(i => {
    const date = deadline(i,h.demo ? h.sample.now : Date.now());
    const verb = personalRequest(i) === 'reply' ? tr('Reply') : tr('Decide');
    return `<p class="db-keep">${tr('{0} {1}{2} · Needs your {3}', icon('clock',15), date ? esc(date.label)+' · ' : '', esc(i.title), verb)}</p>`;
  }).join('');
  return `<div class="db-steps">
    ${line('terminal',tr('Assign to'),where)}
    ${line('doc',tr('Message'),brief)}
    ${line('shield',tr('After completion'),`<p>${review}</p>${remind}`)}
    </div>`;
}

function effect(h, quick) {
  if (h.demo) return tr('Demo only. No project changes.');
  if (h.proposal?.delivery) return tr('Sends to the original session and may use model credits.');
  if (quick) return tr('Automatic execution uses a separate directory. Confirm authorization next.');
  if (h.form.auto) return tr('Confirm directory and cost next.');
  return tr('Save a draft to send later.');
}

export function proposalView(h,row,other,allowed) {
  const f = h.form, proposal = h.proposal;
  if (!f.workspace && !h.demo && !h.state.workspaces.length) {
    return `<div class="vc-detail-body db-pick-project" data-scroll="detail">
      ${icon('folder',30)}<h2>${tr('Which project should this use?')}</h2>
      <p class="db-mode">${esc(row.item.title)}</p>
      <div class="vc-actions">${button('choose-project',tr('Choose project folder'),'folder','primary arrow')}
        ${button('new-workspace',tr('Enter path'),'edit','quiet')}</div>
      <p class="vc-sub">${tr('Choose an existing folder. No agent will start and no files will change.')}</p>
      </div>`;
  }
  if (f.target === 'new' && !f.agent) {
    return `<div class="vc-detail-body db-pick-project" data-scroll="detail">
      ${icon('terminal',30)}<h2>${tr('No agents available yet')}</h2>
      <p class="db-mode">${tr('This item stays in Today. Install a supported CLI such as Codex and reopen Vimber to continue.')}</p>
      <div class="vc-actions">${button('back',tr('Back to Today'),'back','primary arrow')}
        ${button('adjust',tr('View sessions and agents'),'terminal','quiet')}</div></div>`;
  }
  const card = f.target === 'existing' && choices(h.state,h.data,f.workspace).find(c => c.id === f.card);
  const workspace = h.state.workspaces.find(w => w.path === f.workspace);
  const fresh = f.target === 'new';
  const items = [row.item,...f.related.map(link => other.find(o => sameVersion(o.item,link))?.item)];
  const quick = !h.demo && fresh && !f.auto && f.agent === 'codex' && !!proposal?.quick;
  const blocked = !workspace || !allowed || (!fresh && !card) || items.some(i => !i);
  const ready = !blocked && (h.demo || (proposal?.prompt && validProposal(h,proposal)));
  const message = blocked ? tr('Project, session or source changed. Choose again.') :
    proposal?.error || (proposal && !ready ? tr('The plan changed. Refresh first.') : '');
  const label = h.demo ? tr('Simulate assignment') : f.auto ? tr('Check and authorize') : proposal?.delivery ? tr('Confirm and send') : tr('Save draft');
  const footer = quick ? button('dispatch',tr('Save draft only'),'doc','quiet',disable(!ready)) +
    button('quick-auto',tr('Let Codex run automatically'),'right','primary arrow',disable(!ready)) :
    button('dispatch',!ready && !message ? tr('Preparing…') : label,'right','primary arrow',disable(!ready));
  return `<div class="vc-editor db-proposal">
    <div class="vc-detail-body" data-scroll="detail">
      <h2>${esc(row.item.title)}</h2>
      ${row.prior ? button('compare-accepted',tr('Compare with last acceptance'),'doc','quiet tight') : ''}
      ${message ? `<p class="vc-note warning">${esc(message)}${blocked ? '' : button('retry-preview',tr('Refresh'),'sync','outline')}</p>`
        : handoffSummary(h,items,card,workspace,quick)}
      ${!blocked && card && !h.demo && ready && !proposal.delivery ? `<p class="db-fallback">${tr('{0} This won’t be redirected to another session.', esc(proposal.reason || tr('Can’t confirm whether the original session can receive messages directly.')))}</p>` : ''}
    </div>
    <footer class="vc-footer">${button('adjust',tr('Edit plan'),'edit','outline')}
      <span class="db-effect">${ready ? esc(effect(h,quick)) : ''}</span>${footer}</footer>
  </div>`;
}
