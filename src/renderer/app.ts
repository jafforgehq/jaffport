import type { Api } from '../preload';
import type { ViewState } from '../shared/types';
import { h } from './dom';
import { matchRecent, matchServer, matchSite } from './filter';
import { button, recentItem, serverItem, siteItem, type Send } from './rows';
import { settingsView } from './settings';

interface UiState {
  query: string;
  view: 'list' | 'settings';
  expanded: Set<string>;
  showHidden: boolean;
  showSites: boolean;
}

function banner(kind: string, text: string, ...actions: HTMLElement[]): HTMLElement {
  return h('div', { className: `banner ${kind}` }, h('p', {}, text), ...actions);
}

export function createApp(root: HTMLElement, api: Api, now: () => number = Date.now) {
  const ui: UiState = {
    query: '',
    view: 'list',
    expanded: new Set(),
    showHidden: false,
    showSites: false,
  };
  let state: ViewState | undefined;
  let shown = '';

  const send: Send = (action) => void api.dispatch(action);

  const search = h('input', {
    type: 'search',
    id: 'filter',
    placeholder: 'Filter by name, port or app',
    spellcheck: false,
    autofocus: true,
    aria: { label: 'Filter servers' },
    oninput: () => {
      ui.query = search.value.trim();
      ui.view = 'list';
      render();
    },
  });
  const settingsButton = button(
    '⚙',
    () => {
      ui.view = ui.view === 'settings' ? 'list' : 'settings';
      render();
    },
    { kind: 'quiet gear', title: 'Settings' },
  );
  const content = h('main');
  root.replaceChildren(h('header', {}, search, settingsButton), content);

  function section(title: string, items: HTMLElement[], extra?: HTMLElement): HTMLElement {
    return h(
      'section',
      {},
      h('div', { className: 'heading' }, h('h2', {}, `${title} (${items.length})`), extra),
      h('ul', {}, ...items),
    );
  }

  function banners(current: ViewState): HTMLElement[] {
    const result: HTMLElement[] = [];
    if (current.error) result.push(banner('error', current.error));
    for (const warning of current.warnings) result.push(banner('warning', warning));
    if (current.askLaunchAtLogin) {
      result.push(
        banner(
          'info',
          'Launch Jaffport at login? It remembers what started each server only while it runs.',
          button('Launch at Login', () => send({ type: 'loginItem', enabled: true }), {
            key: 'login:yes',
            kind: 'primary',
          }),
          button('Not Now', () => send({ type: 'loginItem', enabled: false }), { key: 'login:no' }),
        ),
      );
    }
    if (current.leftover) {
      const { name, pid } = current.leftover;
      result.push(
        banner(
          'warning',
          `${name} (pid ${pid}) started that server and has nothing left to run.`,
          button('Stop It Too', () => send({ type: 'stopLeftover' }), {
            key: 'leftover:stop',
            kind: 'primary',
          }),
          button('Leave It', () => send({ type: 'dismissLeftover' }), { key: 'leftover:keep' }),
        ),
      );
    }
    if (current.message) {
      result.push(
        banner(
          'info',
          current.message,
          button('✕', () => send({ type: 'dismissMessage' }), {
            key: 'message:close',
            kind: 'quiet',
            title: 'Dismiss',
          }),
        ),
      );
    }
    return result;
  }

  function list(current: ViewState): HTMLElement[] {
    const { query } = ui;
    const hide = current.settings.hideNoise && !ui.showHidden && !query;
    const matching = current.servers.filter((s) => !query || matchServer(query, s));
    const visible = matching.filter((s) => !hide || !s.noise);
    const hidden = current.servers.filter((s) => s.noise).length;
    const sites = current.sites.filter((s) => !query || matchSite(query, s));
    const recent = current.recent.filter((e) => !query || matchRecent(query, e));
    const result: HTMLElement[] = [];

    const rows = visible.map((row) =>
      serverItem(
        row,
        current,
        ui.expanded.has(row.id),
        () => {
          if (!ui.expanded.delete(row.id)) ui.expanded.add(row.id);
          render();
        },
        send,
      ),
    );
    if (rows.length) result.push(section('Running', rows));

    if (sites.length) {
      const open = ui.showSites || !!query;
      const items = sites.map((s) => siteItem(s, send));
      const sitesSection = section(
        'Sites',
        items,
        button(
          open ? 'Hide' : 'Show',
          () => {
            ui.showSites = !ui.showSites;
            render();
          },
          { key: 'sites:toggle', kind: 'quiet' },
        ),
      );
      if (!open) sitesSection.querySelector('ul')?.remove();
      result.push(sitesSection);
    }
    if (recent.length) {
      result.push(
        section(
          'Recently stopped',
          recent.map((e) => recentItem(e, current.busy.includes(e.key), now(), send)),
        ),
      );
    }

    if (!rows.length && (!query || (!sites.length && !recent.length))) {
      const text = !current.loaded
        ? 'Looking for servers…'
        : query
          ? `Nothing matches “${query}”.`
          : 'No servers are running.';
      result.unshift(h('p', { className: 'empty' }, text));
    }
    if (hidden && current.settings.hideNoise && !query) {
      result.push(
        h(
          'footer',
          {},
          `${hidden} system and app ${hidden === 1 ? 'listener' : 'listeners'}`,
          button(
            ui.showHidden ? 'Hide' : 'Show',
            () => {
              ui.showHidden = !ui.showHidden;
              render();
            },
            { key: 'hidden:toggle', kind: 'quiet' },
          ),
        ),
      );
    }
    return result;
  }

  /** Rebuilds the panel, keeping focus and scroll position. */
  function render(): void {
    if (!state) return;
    // Linux has no window blur behind the panel, so the styles differ.
    document.body.dataset.os = state.os;
    const children = [
      ...banners(state),
      ...(ui.view === 'settings'
        ? [
            settingsView(state, send, () => {
              ui.view = 'list';
              render();
            }),
          ]
        : list(state)),
    ];
    const next = h('main', {}, ...children);
    // Replacing identical content would only disturb hover and screen readers.
    if (next.innerHTML === shown) return;
    const active = document.activeElement as HTMLElement | null;
    // Do not wipe a field that is being typed into.
    if (ui.view === 'settings' && active?.matches('main input[type="text"]')) return;
    shown = next.innerHTML;
    const key = content.contains(active) ? active?.dataset.key : undefined;
    const { scrollTop } = content;
    content.replaceChildren(...children);
    content.scrollTop = scrollTop;
    if (key) content.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (ui.view === 'settings') ui.view = 'list';
      else if (search.value) {
        search.value = '';
        ui.query = '';
      } else return send({ type: 'hide' });
      search.focus();
      return render();
    }
    if (event.key === 'Enter' && event.target === search && state) {
      // A single matching site opens straight from the filter.
      const sites = state.sites.filter((s) => matchSite(ui.query, s));
      const [only] = sites;
      if (ui.query && only && sites.length === 1) send({ type: 'openSite', name: only.name });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const items = [...content.querySelectorAll<HTMLElement>('[data-nav]')];
      if (!items.length) return;
      event.preventDefault();
      const index = items.indexOf(document.activeElement as HTMLElement);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (index + step < 0) search.focus();
      else items[Math.min(index + step, items.length - 1)]?.focus();
    }
  }

  document.addEventListener('keydown', onKeyDown);

  const update = (next: ViewState) => {
    state = next;
    render();
  };
  api.onState(update);
  void api.getState().then((initial) => {
    if (!state) update(initial);
  });

  return {
    dispose: () => document.removeEventListener('keydown', onKeyDown),
  };
}
