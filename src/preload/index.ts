import { contextBridge, ipcRenderer } from 'electron';
import { CHANNEL, type Action } from '../shared/ipc';
import type { ViewState } from '../shared/types';

const api = {
  getState: () => ipcRenderer.invoke(CHANNEL.state) as Promise<ViewState>,
  onState: (listener: (state: ViewState) => void) => {
    ipcRenderer.on(CHANNEL.state, (_event, state: ViewState) => listener(state));
  },
  dispatch: (action: Action) => ipcRenderer.invoke(CHANNEL.action, action) as Promise<void>,
};

export type Api = typeof api;

contextBridge.exposeInMainWorld('jaffport', api);
