import type { Api } from '../preload';
import { createApp } from './app';

createApp(document.body, (window as unknown as { jaffport: Api }).jaffport);
