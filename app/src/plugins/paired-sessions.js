// A paired launch owns its labels, roles and relationship. The canvas only
// receives ordinary card metadata. Existing links survive disabling the entry.
import { brief } from './inbox.js';
import { station as contribution } from './contributions.js';

export function sessionPairs(launches = []) {
  return launches.filter(l => l.work.startedAt).map(l => {
    const input = { id:l.issue, code:l.code, title:l.title, source:'linear.mine' };
    const role = (session, label, detail) => ({
      agent:session.agent, startedAt:session.startedAt,
      title:label + ' · ' + brief(input), badge:label + ' · ' + l.code + ' ↗',
      destination:'返回 ' + contribution.title, preview:l.title, detail,
    });
    return {
      id:l.id, plugin:contribution.id, workspace:l.workspace, agent:l.work.agent,
      card:l.work.card, sid:l.work.sid, review:!!l.check.startedAt,
      reviewCard:l.check.startedAt ? l.check.card : null, reviewSid:l.check.sid,
      inputs:[input], phase:'linked', relation:'监听',
      roles:[
        role(l.work,'执行','按共识和验收文档执行'),
        role(l.check,'验收','监听执行会话，合入主分支后按用例验收'),
      ],
    };
  });
}
