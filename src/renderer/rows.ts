import type { Action } from '../shared/ipc';
import type { RecentView, ServerRow, Site, ViewState } from '../shared/types';
import { h } from './dom';
import { ago, shortPath } from './filter';

export type Send = (action: Action) => void;

export function button(
  label: string,
  onClick: () => void,
  options: { key?: string; kind?: string; title?: string; disabled?: boolean } = {},
): HTMLButtonElement {
  const { key, kind, title, disabled = false } = options;
  return h(
    'button',
    {
      type: 'button',
      className: kind ?? '',
      disabled,
      onclick: onClick,
      ...(title ? { title, aria: { label: title } } : {}),
      ...(key ? { data: { key } } : {}),
    },
    label,
  );
}

export function launcherLabel(row: ServerRow): string {
  const { guessed, kind, name } = row.launcher;
  if (kind === 'unknown') return name === 'Unknown' ? 'Unknown launcher' : `via ${name}`;
  return guessed ? `Probably ${name}` : name;
}

function stopButton(row: ServerRow, state: ViewState, send: Send): HTMLButtonElement | false {
  if (!row.canStop) return false;
  const busy = state.busy.includes(row.id);
  const force = state.stubborn.includes(row.id);
  return button(
    busy ? 'Stopping…' : force ? 'Force Stop' : 'Stop',
    () => send({ type: 'stop', id: row.id, force }),
    {
      key: `stop:${row.id}`,
      kind: force ? 'stop force' : 'stop',
      title: `${force ? 'Force stop' : 'Stop'} ${row.name}`,
      disabled: busy,
    },
  );
}

function detail(term: string, ...values: (Node | string)[]): Node[] {
  return [h('dt', {}, term), h('dd', {}, ...values)];
}

function details(row: ServerRow, state: ViewState, send: Send): HTMLElement {
  const { id, launcher, docker, cwd } = row;
  const addresses = row.ports.flatMap((p) =>
    p.addresses.map((a) => `${a.includes(':') ? `[${a}]` : a}:${p.port}`),
  );
  const chain = launcher.chain.map((link) =>
    h(
      'span',
      { className: link.alive ? 'link' : 'link exited', title: link.alive ? '' : 'has exited' },
      link.name,
    ),
  );
  const lan =
    row.exposure === 'network' && state.lanHost
      ? row.ports.map((p) => `http://${state.lanHost}:${p.port}`).join(', ')
      : undefined;
  const folder = cwd ?? row.project?.root;

  return h(
    'div',
    { className: 'details' },
    h(
      'dl',
      {},
      ...detail('Listening', addresses.join(', ')),
      ...(lan ? detail('On your network', lan) : []),
      ...(folder ? detail('Folder', shortPath(folder)) : []),
      ...(row.command ? detail('Command', h('code', {}, row.command)) : []),
      ...(chain.length ? detail('Started by', ...chain) : []),
      ...(launcher.guessed && launcher.kind !== 'unknown'
        ? detail('Note', 'Best guess: the process that started it had already exited.')
        : []),
      ...(docker ? detail('Image', docker.image) : []),
      ...(row.pid ? detail('PID', String(row.pid)) : []),
      ...(row.canStop ? [] : detail('Owner', 'Another user. Jaffport cannot stop it.')),
    ),
    h(
      'div',
      { className: 'actions' },
      row.framework?.category !== 'database' &&
        button('Open', () => send({ type: 'open', id }), { key: `open:${id}` }),
      !!folder && button('Editor', () => send({ type: 'editor', id }), { key: `editor:${id}` }),
      !!cwd && button('Terminal', () => send({ type: 'terminal', id }), { key: `term:${id}` }),
      !!row.command &&
        button('Copy command', () => send({ type: 'copy', id, withFolder: !!cwd }), {
          key: `copy:${id}`,
        }),
      !!docker &&
        button('Restart', () => send({ type: 'restartContainer', id }), {
          key: `restart:${id}`,
          disabled: state.busy.includes(id),
        }),
      ...row.ports.map(({ port }) => {
        const watched = state.settings.watchedPorts.includes(port);
        return button(
          watched ? `Unwatch ${port}` : `Watch ${port}`,
          () => send({ type: 'watch', port, on: !watched }),
          { key: `watch:${id}:${port}` },
        );
      }),
    ),
  );
}

export function serverItem(
  row: ServerRow,
  state: ViewState,
  expanded: boolean,
  toggle: () => void,
  send: Send,
): HTMLLIElement {
  const watched = row.ports.some((p) => state.settings.watchedPorts.includes(p.port));
  const summary = h(
    'button',
    {
      type: 'button',
      className: 'summary',
      onclick: toggle,
      data: { key: `row:${row.id}`, nav: '' },
      aria: { expanded: String(expanded) },
    },
    h('span', { className: 'ports' }, row.ports.map((p) => p.port).join(' ')),
    h(
      'span',
      { className: 'text' },
      h(
        'span',
        { className: 'title' },
        h('span', { className: 'name' }, row.name),
        !!row.project?.branch && h('span', { className: 'branch' }, row.project.branch),
        row.exposure === 'network' &&
          h(
            'span',
            { className: 'badge lan', title: 'Other devices on your network can connect' },
            'LAN',
          ),
        watched && h('span', { className: 'badge', title: 'Watched' }, 'Watched'),
      ),
      h(
        'span',
        { className: 'sub' },
        [row.framework?.name, launcherLabel(row)].filter(Boolean).join(' · '),
      ),
    ),
  );
  return h(
    'li',
    {
      className: 'row',
      data: { id: row.id },
      oncontextmenu: (event: Event) => {
        event.preventDefault();
        send({ type: 'menu', id: row.id });
      },
    },
    h('div', { className: 'head' }, summary, stopButton(row, state, send)),
    expanded && details(row, state, send),
  );
}

export function siteItem(site: Site, send: Send): HTMLLIElement {
  return h(
    'li',
    { className: 'row' },
    h(
      'button',
      {
        type: 'button',
        className: 'summary',
        onclick: () => send({ type: 'openSite', name: site.name }),
        data: { key: `site:${site.name}`, nav: '' },
      },
      h(
        'span',
        { className: 'text' },
        h('span', { className: 'name' }, site.name),
        h('span', { className: 'sub' }, shortPath(site.path)),
      ),
    ),
  );
}

export function recentItem(
  entry: RecentView,
  busy: boolean,
  now: number,
  send: Send,
): HTMLLIElement {
  const { key, name } = entry;
  return h(
    'li',
    { className: 'row recent' },
    h(
      'div',
      { className: 'head' },
      h(
        'div',
        { className: 'summary', title: entry.command ?? '' },
        h('span', { className: 'ports' }, entry.ports.join(' ')),
        h(
          'span',
          { className: 'text' },
          h('span', { className: 'name' }, name),
          h(
            'span',
            { className: 'sub' },
            [ago(entry.stoppedAt, now), entry.cwd && shortPath(entry.cwd)]
              .filter(Boolean)
              .join(' · '),
          ),
        ),
      ),
      entry.canStart &&
        button(busy ? 'Starting…' : 'Start', () => send({ type: 'startAgain', key }), {
          key: `start:${key}`,
          title: `Start ${name} again`,
          disabled: busy,
        }),
      button('✕', () => send({ type: 'forget', key }), {
        key: `forget:${key}`,
        kind: 'quiet',
        title: `Remove ${name} from the list`,
      }),
    ),
  );
}
