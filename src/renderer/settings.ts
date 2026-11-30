import { catalog, isPort, isShortcut, REFRESH_CHOICES } from '../core/settings';
import type { Settings, ViewState } from '../shared/types';
import { h } from './dom';
import { button, type Send } from './rows';

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  return h(
    'label',
    { className: 'field' },
    h('span', {}, label),
    control,
    !!hint && h('small', {}, hint),
  );
}

function select(
  key: string,
  value: string,
  options: [string, string][],
  onChange: (value: string) => void,
): HTMLSelectElement {
  const element = h(
    'select',
    { data: { key }, onchange: () => onChange(element.value) },
    ...options.map(([id, label]) => h('option', { value: id }, label)),
  );
  element.value = value;
  return element;
}

function checkbox(key: string, checked: boolean, onChange: (v: boolean) => void) {
  const element = h('input', {
    type: 'checkbox',
    checked,
    data: { key },
    onchange: () => onChange(element.checked),
  });
  return element;
}

export function settingsView(state: ViewState, send: Send, close: () => void): HTMLElement {
  const { settings } = state;
  const { editors, terminals, shortcut: example } = catalog(state.os);
  const patch = (value: Partial<Settings>) => send({ type: 'settings', patch: value });

  const shortcut = h('input', {
    type: 'text',
    value: settings.shortcut,
    spellcheck: false,
    data: { key: 'shortcut' },
    onchange: () => {
      const value = shortcut.value.trim();
      shortcut.setCustomValidity(isShortcut(value) ? '' : 'Use modifiers and a key');
      if (shortcut.reportValidity()) patch({ shortcut: value });
    },
  });

  const port = h('input', {
    type: 'text',
    inputMode: 'numeric',
    placeholder: 'Port number',
    data: { key: 'port' },
    aria: { label: 'Port to watch' },
  });
  const addPort = h(
    'form',
    {
      className: 'inline',
      onsubmit: (event: Event) => {
        event.preventDefault();
        const value = Number(port.value);
        if (!isPort(value)) return;
        port.value = '';
        send({ type: 'watch', port: value, on: true });
      },
    },
    port,
    h('button', { type: 'submit' }, 'Watch'),
  );

  return h(
    'section',
    { className: 'settings' },
    h('h2', {}, 'Settings'),
    field(
      'Hide system and app listeners',
      checkbox('hideNoise', settings.hideNoise, (hideNoise) => patch({ hideNoise })),
    ),
    field(
      'Launch at login',
      checkbox('login', state.launchAtLogin, (enabled) => send({ type: 'loginItem', enabled })),
    ),
    field(
      'Check every (panel closed)',
      select(
        'refresh',
        String(settings.refreshSeconds),
        REFRESH_CHOICES.map((s) => [String(s), `${s} seconds`]),
        (v) => patch({ refreshSeconds: Number(v) }),
      ),
    ),
    field(
      'Editor',
      select(
        'editor',
        settings.editor,
        Object.entries(editors).map(([id, e]) => [id, e.label]),
        (v) => patch({ editor: v as Settings['editor'] }),
      ),
    ),
    field(
      'Terminal',
      select(
        'terminal',
        settings.terminal,
        Object.entries(terminals).map(([id, t]) => [id, t.label]),
        (v) => patch({ terminal: v as Settings['terminal'] }),
      ),
      terminals[settings.terminal]?.runsScripts === false
        ? '“Start” uses Terminal instead.'
        : undefined,
    ),
    field('Shortcut', shortcut, `For example ${example}. Empty turns it off.`),
    h('h2', {}, 'Watched ports'),
    h(
      'ul',
      { className: 'chips' },
      ...settings.watchedPorts.map((p) =>
        h(
          'li',
          {},
          button(`${p} ✕`, () => send({ type: 'watch', port: p, on: false }), {
            key: `unwatch:${p}`,
            title: `Stop watching port ${p}`,
          }),
        ),
      ),
    ),
    addPort,
    h('p', { className: 'about' }, `Jaffport ${state.version}. No analytics, no network requests.`),
    h(
      'div',
      { className: 'actions' },
      button('Done', close, { key: 'done', kind: 'primary' }),
      button('Quit Jaffport', () => send({ type: 'quit' }), { key: 'quit' }),
    ),
  );
}
