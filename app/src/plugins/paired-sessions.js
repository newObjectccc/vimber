import { tr } from '../i18n.js';
// Each launch owns its labels, role(s) and optional relationship. The canvas only
// receives ordinary card metadata. Existing links survive disabling the entry.
import { brief } from './inbox.js';
import { station as contribution } from './contributions.js';

// The canvas remains available even when the signed workflow view is absent.
function connection(launch) {
  const f = launch.flow;
  if (!f || !launch.check.startedAt) return { relation:tr('Monitoring') };
  const work = f.role === 'work';
  const role = work ? tr('Implementation') : tr('Review session');
  const active = f.round === 1 ? role : work ? tr('Fix') : tr('Retest');
  const pickup = f.stage === 'waiting' && f.recovery?.role;
  const label = pickup ? tr('Waiting for {0} to connect', pickup === 'work' ? tr('Implementation') : tr('Review session')) : ({
    queued:tr('Queued for {0}', role), sending:tr('Handing off'), uncertain:tr('Check terminal'),
    blocked:tr('{0} blocked', role), missing:tr('Needs details'), passed:tr('Review passed'),
    exhausted:tr('Failed · Limit reached'), stopped:tr('Handoff stopped'),
  })[f.stage] || (f.note ? tr('Waiting for {0}', role) : tr('{0} in progress', active));
  const terminal = ['passed','exhausted','stopped'].includes(f.stage);
  const alert = f.note || ['uncertain','blocked','missing','exhausted'].includes(f.stage);
  return {
    relation: `${f.round}/${f.maxRounds} · ${label}`,
    reverse: work && f.round > 1 && !terminal,
    edgeTone: alert ? 'alert' : f.stage === 'passed' ? 'good' : f.stage === 'stopped' ? 'dim' : 'live',
  };
}

export function sessionPairs(launches = [], delegations = []) {
  return [...launches, ...delegations].filter(l => l.work.startedAt).sort((a,b) => b.at - a.at).map(l => {
    const input = { id:l.issue, code:l.code, title:l.title, source:l.source || 'linear.mine' };
    const role = (session, label, detail) => ({
      agent:session.agent, startedAt:session.startedAt,
      title:label + ' · ' + brief(input), badge:label + ' · ' + l.code + ' ↗',
      destination:`${tr('Back')} ` + contribution.title, preview:l.title, detail,
    });
    return {
      id:l.id, plugin:contribution.id, workspace:l.workspace, agent:l.work.agent,
      card:l.work.card, sid:l.work.sid, review:!!l.check?.startedAt,
      reviewCard:l.check?.startedAt ? l.check.card : null, reviewSid:l.check?.sid,
      inputs:[input], phase:'linked', ...(l.check ? connection(l) : {}),
      roles:!l.check ? [role(l.work,tr('Follow up'),tr('One agent follows the task directly'))] : [
        role(l.work,tr('Implementation'),tr('Implement using shared context and acceptance documents')),
        role(l.check,tr('Review session'),tr('Monitor the implementation session and verify test cases after merging to main')),
      ],
    };
  });
}
