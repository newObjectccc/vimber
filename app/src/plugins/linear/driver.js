import { sessionPairs } from './projection.js';
import { contribution } from './contribution.js';
import { LinearStation } from './station.js';
import { helpRows } from './keys.js';
import './station.css';

export default {
  ...contribution,
  create(h) {
    const view = new LinearStation(h);
    return {
      open: ({ launch }) => view.open(launch),
      close: () => view.close(),
      paint: scroll => view.paint(scroll),
      update: data => view.update(data),
      tick: () => view.tick(),
      count: () => view.count,
      caption: count => count + ' 条 Issue 有变化',
      inspect: () => view,
      project: data => sessionPairs(data.launches),
      launch: (id, data) => data.launches?.find(l => l.id === id),
      back: () => view.back(),
      leave() {
        if (!view.edit) return false;
        view.action('exit');
        return true;
      },
      editing: () => !!view.edit,
      ownsButton: e => view.picking && e.key === 'Enter',
      key: e => view.key(e),
      action: (op, data) => view.action(op, data),
      dialogClosed: () => h.host.render(),
      guide: () => view.guide(),
      where: () => view.where,
      help: () => helpRows,
      helpWhenHidden: true,
    };
  },
};
