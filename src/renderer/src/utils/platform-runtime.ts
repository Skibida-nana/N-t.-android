import { useSyncExternalStore } from 'react';
import {
  detectPlatformRuntimeFromGlobals,
  getDefaultCapabilitiesForRuntime,
  type AndroidRuntimeInfo,
  type AndroidWindowInsets,
  type PlatformCapabilities,
  type PlatformRuntimeKind,
} from '../../../shared/types/platform';
import {
  createAndroidBridgeClient,
  type AndroidBridgeClient,
} from './android-bridge';

export interface PlatformRuntimeSnapshot {
  kind: PlatformRuntimeKind;
  isWindowsElectron: boolean;
  isWebPreview: boolean;
  isAndroidNative: boolean;
  bridgeConnected: boolean;
  protocolVersion: number | null;
  androidInfo: AndroidRuntimeInfo | null;
  capabilities: PlatformCapabilities;
  insets: AndroidWindowInsets;
  lastPingOk: boolean | null;
  lastPingLatencyMs: number | null;
  lastError: string | null;
}

const ZERO_INSETS: AndroidWindowInsets = {
  topDp: 0,
  rightDp: 0,
  bottomDp: 0,
  leftDp: 0,
};

function resolveCurrentRuntimeKind(): PlatformRuntimeKind {
  if (typeof window === 'undefined') {
    return 'WEB_PREVIEW';
  }
  return detectPlatformRuntimeFromGlobals({
    losslessApi: window.losslessApi,
    notAndroidBridge: window.notAndroidBridge,
  });
}

function buildInitialSnapshot(): PlatformRuntimeSnapshot {
  const kind = resolveCurrentRuntimeKind();
  return {
    kind,
    isWindowsElectron: kind === 'WINDOWS_ELECTRON',
    isWebPreview: kind === 'WEB_PREVIEW',
    isAndroidNative: kind === 'ANDROID_NATIVE',
    bridgeConnected: false,
    protocolVersion: null,
    androidInfo: null,
    capabilities: getDefaultCapabilitiesForRuntime(kind),
    insets: ZERO_INSETS,
    lastPingOk: null,
    lastPingLatencyMs: null,
    lastError: null,
  };
}

let snapshot: PlatformRuntimeSnapshot = buildInitialSnapshot();
const listeners = new Set<() => void>();
const backListeners = new Set<() => void>();
let androidClient: AndroidBridgeClient | null = null;
let initPromise: Promise<PlatformRuntimeSnapshot> | null = null;

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function updateSnapshot(partial: Partial<PlatformRuntimeSnapshot>): void {
  snapshot = { ...snapshot, ...partial };
  emit();
}

function applyAndroidInsetsToDocument(insets: AndroidWindowInsets): void {
  if (typeof document === 'undefined') return;
  const style = document.documentElement.style;
  style.setProperty('--safe-area-top', `${insets.topDp}px`);
  style.setProperty('--safe-area-right', `${insets.rightDp}px`);
  style.setProperty('--safe-area-bottom', `${insets.bottomDp}px`);
  style.setProperty('--safe-area-left', `${insets.leftDp}px`);
}

export function getPlatformRuntimeSnapshot(): PlatformRuntimeSnapshot {
  const detectedKind = resolveCurrentRuntimeKind();
  if (detectedKind !== snapshot.kind) {
    snapshot = {
      ...snapshot,
      kind: detectedKind,
      isWindowsElectron: detectedKind === 'WINDOWS_ELECTRON',
      isWebPreview: detectedKind === 'WEB_PREVIEW',
      isAndroidNative: detectedKind === 'ANDROID_NATIVE',
      capabilities: getDefaultCapabilitiesForRuntime(detectedKind),
    };
  }
  return snapshot;
}

export function isAndroidNativeRuntime(): boolean {
  return getPlatformRuntimeSnapshot().isAndroidNative;
}

export function subscribePlatformRuntime(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePlatformRuntime(): PlatformRuntimeSnapshot {
  return useSyncExternalStore(subscribePlatformRuntime, getPlatformRuntimeSnapshot);
}

export function subscribeAndroidBackPressed(listener: () => void): () => void {
  backListeners.add(listener);
  return () => {
    backListeners.delete(listener);
  };
}

export function reportAndroidBackState(canGoBackInApp: boolean): void {
  if (!androidClient || !getPlatformRuntimeSnapshot().isAndroidNative) {
    return;
  }
  void androidClient.setBackState(canGoBackInApp).catch(() => {
    // Non-fatal if host activity is closing
  });
}

export function notifyAndroidPlaybackUnavailable(reason: string): void {
  if (!androidClient || !getPlatformRuntimeSnapshot().isAndroidNative) {
    return;
  }
  void androidClient.notifyPlaybackUnavailable(reason).catch(() => {
    // Non-fatal in shell phase
  });
}

export async function refreshAndroidBridgePing(): Promise<boolean> {
  if (!androidClient || !getPlatformRuntimeSnapshot().isAndroidNative) {
    return false;
  }
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const res = await androidClient.ping();
    const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latency = Math.max(0, Math.round(endedAt - startedAt));
    updateSnapshot({
      bridgeConnected: Boolean(res.pong),
      protocolVersion: res.protocolVersion,
      lastPingOk: Boolean(res.pong),
      lastPingLatencyMs: latency,
      lastError: null,
    });
    return Boolean(res.pong);
  } catch (error) {
    updateSnapshot({
      lastPingOk: false,
      lastError: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

export async function initializePlatformRuntime(): Promise<PlatformRuntimeSnapshot> {
  const current = getPlatformRuntimeSnapshot();
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.platformRuntime = current.kind.toLowerCase();
  }

  if (!current.isAndroidNative) {
    return current;
  }

  if (initPromise) {
    return initPromise;
  }

  const transport = typeof window !== 'undefined' ? window.notAndroidBridge : undefined;
  if (!transport || typeof transport.postMessage !== 'function') {
    return current;
  }

  initPromise = (async () => {
    if (!androidClient) {
      androidClient = createAndroidBridgeClient(transport);
      androidClient.onHostEvent((event) => {
        if (event.event === 'insetsChanged') {
          applyAndroidInsetsToDocument(event.payload);
          updateSnapshot({ insets: event.payload });
        } else if (event.event === 'backPressed') {
          for (const listener of backListeners) {
            listener();
          }
        }
      });
    }

    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const [pingRes, info, capabilities, insets] = await Promise.all([
        androidClient.ping(),
        androidClient.getRuntimeInfo(),
        androidClient.getPlatformCapabilities(),
        androidClient.getInsets(),
      ]);
      const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const verifiedAndroid = info.platform === 'ANDROID_NATIVE';
      applyAndroidInsetsToDocument(insets);
      updateSnapshot({
        kind: verifiedAndroid ? 'ANDROID_NATIVE' : 'WEB_PREVIEW',
        isAndroidNative: verifiedAndroid,
        isWebPreview: !verifiedAndroid,
        bridgeConnected: verifiedAndroid && Boolean(pingRes.pong),
        protocolVersion: info.protocolVersion,
        androidInfo: verifiedAndroid ? info : null,
        capabilities,
        insets,
        lastPingOk: Boolean(pingRes.pong),
        lastPingLatencyMs: Math.max(0, Math.round(endedAt - startedAt)),
        lastError: null,
      });
    } catch (error) {
      updateSnapshot({
        bridgeConnected: false,
        lastPingOk: false,
        lastError: error instanceof Error ? error.message : String(error),
      });
    }
    return getPlatformRuntimeSnapshot();
  })();

  return initPromise;
}

export function resetPlatformRuntimeForTests(): void {
  if (androidClient) {
    androidClient.dispose();
    androidClient = null;
  }
  initPromise = null;
  backListeners.clear();
  listeners.clear();
  snapshot = buildInitialSnapshot();
}
