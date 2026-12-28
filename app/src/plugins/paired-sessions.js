// Each launch owns its labels, role(s) and optional relationship. The canvas only
// receives ordinary card metadata. Existing links survive disabling the entry.
import { brief } from './inbox.js';
import { station as contribution } from './contributions.js';

// The canvas remains available even when the signed workflow view is absent.
function connection(launch) {
  const f = launch.flow;
  if (!f || !launch.check.startedAt) return { relation:'监听' };
  const work = f.role === 'work';
  const role = work ? '执行' : '验收';
  const active = f.round === 1 ? role : work ? '修复' : '复验';
  const pickup = f.stage === 'waiting' && f.recovery?.role;
  const label = pickup ? '等待' + (pickup === 'work' ? '执行' : '验收') + '接入' : ({
    queued:'待交给' + role, sending:'交接中', uncertain:'核对终端',
    blocked:role + '受阻', missing:'待补充', passed:'验收通过',
    exhausted:'未通过 · 已达上限', stopped:'已停止交接',
  })[f.stage] || (f.note ? '等待' + role : active + '中');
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
      destination:'返回 ' + contribution.title, preview:l.title, detail,
    });
    return {
      id:l.id, plugin:contribution.id, workspace:l.workspace, agent:l.work.agent,
      card:l.work.card, sid:l.work.sid, review:!!l.check?.startedAt,
      reviewCard:l.check?.startedAt ? l.check.card : null, reviewSid:l.check?.sid,
      inputs:[input], phase:'linked', ...(l.check ? connection(l) : {}),
      roles:!l.check ? [role(l.work,'跟进','由一个 Agent 直接跟进任务')] : [
        role(l.work,'执行','按共识和验收文档执行'),
        role(l.check,'验收','监听执行会话，合入主分支后按用例验收'),
      ],
    };
  });
}
