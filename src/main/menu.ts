import type { Action } from '../shared/ipc';
import type { ServerRow, Settings } from '../shared/types';

export type MenuItem = { label: string; action: Action } | 'separator';

/** The right-click menu for a row. */
export function rowMenu(
  row: ServerRow,
  context: { settings: Settings; editor: string; terminal: string; stubborn: boolean },
): MenuItem[] {
  const { id } = row;
  const folder = row.cwd !== undefined || row.project !== undefined;
  const items: MenuItem[] = [];
  if (row.framework?.category !== 'database') {
    items.push({ label: 'Open in Browser', action: { type: 'open', id } });
  }
  if (row.command) {
    items.push({ label: 'Copy Command', action: { type: 'copy', id, withFolder: false } });
    if (row.cwd) {
      items.push({
        label: 'Copy Command with Folder',
        action: { type: 'copy', id, withFolder: true },
      });
    }
  }
  if (folder) {
    items.push(
      { label: `Open in ${context.editor}`, action: { type: 'editor', id } },
      { label: `Open in ${context.terminal}`, action: { type: 'terminal', id } },
    );
  }
  items.push('separator');
  for (const { port } of row.ports) {
    const on = !context.settings.watchedPorts.includes(port);
    items.push({
      label: `${on ? 'Watch' : 'Stop Watching'} Port ${port}`,
      action: { type: 'watch', port, on },
    });
  }
  if (row.canStop) {
    items.push('separator');
    if (row.docker) {
      items.push({ label: 'Restart Container', action: { type: 'restartContainer', id } });
    }
    items.push({
      label: context.stubborn ? 'Force Stop' : 'Stop',
      action: { type: 'stop', id, force: context.stubborn },
    });
  }
  return items;
}
