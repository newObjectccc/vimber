// This privileged surface is supplied by the application. A manifest can
// customize its entry but can never give another plugin access to Git.
export const contribution = {
  id: 'codediff', kind: 'codeDiff', panel: 'codediff', title: 'Codediff',
  reserved: true, dialogScope: 'gitDialog',
  session: {
    command: 'codediff', label: '查看代码改动', hint: '代码改动', icon: 'diff',
    key: 'g', shortcut: '<D-S-g>', display: '⇧⌘G',
  },
};
