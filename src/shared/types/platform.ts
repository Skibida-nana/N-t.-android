export type PlatformRuntimeKind =
  | 'WINDOWS_ELECTRON'
  | 'WEB_PREVIEW'
  | 'ANDROID_NATIVE';

export type AuthoritativePlaybackOwner =
  | 'renderer-audio-engine'
  | 'android-media3-service';

export const ANDROID_BRIDGE_PROTOCOL_VERSION = 1 as const;
export const ANDROID_TRUSTED_ASSET_ORIGIN = 'https://appassets.androidplatform.net' as const;
export const ANDROID_BRIDGE_MAX_MESSAGE_CHARS = 16_384;

export type AndroidBridgeMethod =
  | 'ping'
  | 'getRuntimeInfo'
  | 'getPlatformCapabilities'
  | 'getInsets'
  | 'setBackState'
  | 'notifyPlaybackUnavailable';

export interface AndroidBridgeRequest<
  P extends Record<string, unknown> | undefined = Record<string, unknown> | undefined,
> {
  id: string;
  method: AndroidBridgeMethod;
  payload?: P;
}

export interface AndroidBridgeError {
  code: string;
  message: string;
}

export interface AndroidBridgeResponse<T = unknown> {
  id: string;
  ok: boolean;
  result?: T;
  error?: AndroidBridgeError;
}

export interface AndroidWindowInsets {
  topDp: number;
  rightDp: number;
  bottomDp: number;
  leftDp: number;
}

export interface AndroidPingResult {
  pong: true;
  protocolVersion: number;
  hostTimeMs: number;
}

export interface AndroidRuntimeInfo {
  platform: 'ANDROID_NATIVE';
  packageName: string;
  versionName: string;
  versionCode: number;
  protocolVersion: number;
  assetOrigin: string;
  debugBuild: boolean;
  webViewVersion: string | null;
  androidSdkInt: number;
  deviceModel: string;
}

export interface PlatformCapabilities {
  runtime: PlatformRuntimeKind;
  protocolVersion: number;
  authoritativePlaybackOwner: AuthoritativePlaybackOwner;
  nativeAudioSupported: boolean;
  nativeAudioBackend: 'electron-html-audio' | 'web-preview-audio' | 'android-media3-pending';
  nativeLibraryImportSupported: boolean;
  desktopMiniPlayerSupported: boolean;
  optionalCodecProbeSupported: boolean;
  connectClientSupported: boolean;
  safeAreaInsetsSupported: boolean;
}

export type AndroidHostEvent =
  | {
      type: 'host:event';
      event: 'insetsChanged';
      payload: AndroidWindowInsets;
    }
  | {
      type: 'host:event';
      event: 'backPressed';
      payload?: Record<string, never>;
    }
  | {
      type: 'host:event';
      event: 'appLifecycle';
      payload: { state: 'foreground' | 'background' };
    };

export interface AndroidWebMessageTransport {
  postMessage(message: string): void;
  addEventListener?: (
    type: 'message',
    listener: (event: { data: unknown }) => void,
  ) => void;
  removeEventListener?: (
    type: 'message',
    listener: (event: { data: unknown }) => void,
  ) => void;
  onmessage?: ((event: { data: unknown }) => void) | null;
}

export interface RuntimeDetectionGlobals {
  losslessApi?: unknown;
  notAndroidBridge?: Partial<AndroidWebMessageTransport> | null;
}

/**
 * Pure runtime classifier.
 * Never relies on navigator.userAgent spoofing; requires either the Electron preload API
 * or AndroidX WebViewCompat's origin-locked WebMessage object.
 */
export function detectPlatformRuntimeFromGlobals(
  globals: RuntimeDetectionGlobals | null | undefined,
): PlatformRuntimeKind {
  if (!globals) {
    return 'WEB_PREVIEW';
  }
  if (globals.losslessApi) {
    return 'WINDOWS_ELECTRON';
  }
  if (globals.notAndroidBridge && typeof globals.notAndroidBridge.postMessage === 'function') {
    return 'ANDROID_NATIVE';
  }
  return 'WEB_PREVIEW';
}

export function getDefaultCapabilitiesForRuntime(
  runtime: PlatformRuntimeKind,
): PlatformCapabilities {
  if (runtime === 'WINDOWS_ELECTRON') {
    return {
      runtime,
      protocolVersion: 1,
      authoritativePlaybackOwner: 'renderer-audio-engine',
      nativeAudioSupported: true,
      nativeAudioBackend: 'electron-html-audio',
      nativeLibraryImportSupported: true,
      desktopMiniPlayerSupported: true,
      optionalCodecProbeSupported: true,
      connectClientSupported: true,
      safeAreaInsetsSupported: false,
    };
  }
  if (runtime === 'ANDROID_NATIVE') {
    return {
      runtime,
      protocolVersion: ANDROID_BRIDGE_PROTOCOL_VERSION,
      authoritativePlaybackOwner: 'android-media3-service',
      nativeAudioSupported: false,
      nativeAudioBackend: 'android-media3-pending',
      nativeLibraryImportSupported: false,
      desktopMiniPlayerSupported: false,
      optionalCodecProbeSupported: false,
      connectClientSupported: false,
      safeAreaInsetsSupported: true,
    };
  }
  return {
    runtime: 'WEB_PREVIEW',
    protocolVersion: 1,
    authoritativePlaybackOwner: 'renderer-audio-engine',
    nativeAudioSupported: true,
    nativeAudioBackend: 'web-preview-audio',
    nativeLibraryImportSupported: true,
    desktopMiniPlayerSupported: false,
    optionalCodecProbeSupported: false,
    connectClientSupported: false,
    safeAreaInsetsSupported: false,
  };
}
