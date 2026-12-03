/// <reference types="vite/client" />
import type { LosslessDesktopApi } from '../../shared/types/ipc';
import type { AndroidWebMessageTransport } from '../../shared/types/platform';

declare global {
  interface Window {
    losslessApi?: LosslessDesktopApi;
    notAndroidBridge?: AndroidWebMessageTransport;
  }
}

export {};
