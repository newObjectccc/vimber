import { esc } from '../ansi.js';
import { sourceName } from './inbox.js';

import { icon } from '../../plugins/driver-sdk/ui.js';
export * from '../../plugins/driver-sdk/ui.js';

export function provider(source, label = true) {
  const key = ({ 'linear.mine': 'linear', 'outlook.flagged': 'mail', 'feishu.my_tasks': 'plane', manual: 'edit' })[source] || 'layers';
  return `<span class="vc-source is-${key}">${icon(key)}${label ? `<span>${esc(sourceName(source))}</span>` : ''}</span>`;
}
