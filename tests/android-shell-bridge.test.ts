import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ANDROID_BRIDGE_MAX_MESSAGE_CHARS,
  ANDROID_BRIDGE_PROTOCOL_VERSION,
  ANDROID_TRUSTED_ASSET_ORIGIN,
  detectPlatformRuntimeFromGlobals,
  getDefaultCapabilitiesForRuntime,
  type AndroidWebMessageTransport,
} from '../src/shared/types/platform';
import {
  AndroidBridgeClientError,
  createAndroidBridgeClient,
} from '../src/renderer/src/utils/android-bridge';
import {
  getPlatformRuntimeSnapshot,
  initializePlatformRuntime,
  resetPlatformRuntimeForTests,
} from '../src/renderer/src/utils/platform-runtime';

class FakeAndroidTransport implements AndroidWebMessageTransport {
  sentMessages: string[] = [];
  private listeners = new Set<(event: { data: unknown }) => void>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  handler: ((parsed: { id: string; method: string; payload?: Record<string, unknown> }) => string | null) | null = null;

  postMessage(message: string): void {
    this.sentMessages.push(message);
    const parsed = JSON.parse(message) as {
      id: string;
      method: string;
      payload?: Record<string, unknown>;
    };
    const reply = this.handler?.(parsed);
    if (reply !== null && reply !== undefined) {
      queueMicrotask(() => this.emitIncoming(reply));
    }
  }

  emitIncoming(data: unknown): void {
    const evt = { data };
    for (const listener of this.listeners) {
      listener(evt);
    }
    this.onmessage?.(evt);
  }

  addEventListener(_type: 'message', listener: (event: { data: unknown }) => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'message', listener: (event: { data: unknown }) => void): void {
    this.listeners.delete(listener);
  }
}

test('detectPlatformRuntimeFromGlobals relies strictly on bridge presence, never User-Agent', () => {
  assert.equal(detectPlatformRuntimeFromGlobals(undefined), 'WEB_PREVIEW');
  assert.equal(detectPlatformRuntimeFromGlobals({}), 'WEB_PREVIEW');
  assert.equal(
    detectPlatformRuntimeFromGlobals({
      notAndroidBridge: { postMessage: () => {} },
    }),
    'ANDROID_NATIVE',
  );
  assert.equal(
    detectPlatformRuntimeFromGlobals({
      losslessApi: { getAppInfo: async () => ({}) },
      notAndroidBridge: { postMessage: () => {} },
    }),
    'WINDOWS_ELECTRON',
  );

  const androidCaps = getDefaultCapabilitiesForRuntime('ANDROID_NATIVE');
  assert.equal(androidCaps.authoritativePlaybackOwner, 'android-media3-service');
  assert.equal(androidCaps.nativeAudioSupported, false);
  assert.equal(androidCaps.nativeLibraryImportSupported, false);
  assert.equal(androidCaps.desktopMiniPlayerSupported, false);
  assert.equal(androidCaps.safeAreaInsetsSupported, true);
});

test('createAndroidBridgeClient correlates ping/runtimeInfo/capabilities and host events', async () => {
  const transport = new FakeAndroidTransport();
  transport.handler = (req) => {
    if (req.method === 'ping') {
      return JSON.stringify({
        id: req.id,
        ok: true,
        result: {
          pong: true,
          protocolVersion: ANDROID_BRIDGE_PROTOCOL_VERSION,
          hostTimeMs: 1733220000000,
        },
      });
    }
    if (req.method === 'getRuntimeInfo') {
      return JSON.stringify({
        id: req.id,
        ok: true,
        result: {
          platform: 'ANDROID_NATIVE',
          packageName: 'com.losslessplayer.android.debug',
          versionName: '0.1.0-shell.8.1.2-debug',
          versionCode: 1,
          protocolVersion: ANDROID_BRIDGE_PROTOCOL_VERSION,
          assetOrigin: ANDROID_TRUSTED_ASSET_ORIGIN,
          debugBuild: true,
          webViewVersion: '131.0',
          androidSdkInt: 35,
          deviceModel: 'Pixel',
        },
      });
    }
    return JSON.stringify({
      id: req.id,
      ok: false,
      error: { code: 'UNSUPPORTED_METHOD', message: 'Not supported' },
    });
  };

  const client = createAndroidBridgeClient(transport, { timeoutMs: 250 });
  const receivedEvents: string[] = [];
  const unsub = client.onHostEvent((evt) => {
    receivedEvents.push(evt.event);
  });

  const ping = await client.ping();
  assert.equal(ping.pong, true);
  assert.equal(ping.protocolVersion, 1);

  const info = await client.getRuntimeInfo();
  assert.equal(info.platform, 'ANDROID_NATIVE');
  assert.equal(info.assetOrigin, ANDROID_TRUSTED_ASSET_ORIGIN);

  // Ignore malformed/oversized incoming frames safely
  transport.emitIncoming('not-json');
  transport.emitIncoming('x'.repeat(ANDROID_BRIDGE_MAX_MESSAGE_CHARS + 5));

  // Forward valid host events
  transport.emitIncoming(
    JSON.stringify({
      type: 'host:event',
      event: 'insetsChanged',
      payload: { topDp: 24, rightDp: 0, bottomDp: 16, leftDp: 0 },
    }),
  );
  transport.emitIncoming(
    JSON.stringify({
      type: 'host:event',
      event: 'backPressed',
    }),
  );

  assert.deepEqual(receivedEvents, ['insetsChanged', 'backPressed']);

  await assert.rejects(
    () => client.invoke('unknownMethod' as never),
    (err: unknown) => err instanceof AndroidBridgeClientError && err.code === 'UNSUPPORTED_METHOD',
  );

  unsub();
  client.dispose();
});

test('initializePlatformRuntime completes Android handshake and blocks HTMLAudio playback fallback', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const transport = new FakeAndroidTransport();
  const unavailableReports: string[] = [];

  transport.handler = (req) => {
    switch (req.method) {
      case 'ping':
        return JSON.stringify({
          id: req.id,
          ok: true,
          result: { pong: true, protocolVersion: 1, hostTimeMs: Date.now() },
        });
      case 'getRuntimeInfo':
        return JSON.stringify({
          id: req.id,
          ok: true,
          result: {
            platform: 'ANDROID_NATIVE',
            packageName: 'com.losslessplayer.android.debug',
            versionName: '0.1.0-shell.8.1.2-debug',
            versionCode: 1,
            protocolVersion: 1,
            assetOrigin: ANDROID_TRUSTED_ASSET_ORIGIN,
            debugBuild: true,
            webViewVersion: '131.0',
            androidSdkInt: 35,
            deviceModel: 'Pixel 8',
          },
        });
      case 'getPlatformCapabilities':
        return JSON.stringify({
          id: req.id,
          ok: true,
          result: getDefaultCapabilitiesForRuntime('ANDROID_NATIVE'),
        });
      case 'getInsets':
        return JSON.stringify({
          id: req.id,
          ok: true,
          result: { topDp: 30, rightDp: 0, bottomDp: 18, leftDp: 0 },
        });
      case 'notifyPlaybackUnavailable':
        unavailableReports.push(String(req.payload?.reason ?? ''));
        return JSON.stringify({
          id: req.id,
          ok: true,
          result: { acknowledged: true },
        });
      default:
        return JSON.stringify({ id: req.id, ok: true, result: { accepted: true } });
    }
  };

  const originalAudio = (globalThis as { Audio?: unknown }).Audio;
  let audioPlayCalls = 0;

  class MockAudioElement {
    src = '';
    currentTime = 0;
    duration = 0;
    volume = 1;
    muted = false;
    preload = 'metadata';
    paused = true;
    ended = false;
    error = null;
    addEventListener(): void {}
    removeEventListener(): void {}
    load(): void {}
    pause(): void {
      this.paused = true;
    }
    play(): Promise<void> {
      audioPlayCalls += 1;
      this.paused = false;
      return Promise.resolve();
    }
  }

  (globalThis as { Audio: unknown }).Audio = MockAudioElement;
  (globalThis as { window: unknown }).window = {
    notAndroidBridge: transport,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  resetPlatformRuntimeForTests();

  try {
    const runtime = await initializePlatformRuntime();
    assert.equal(runtime.kind, 'ANDROID_NATIVE');
    assert.equal(runtime.bridgeConnected, true);
    assert.equal(runtime.insets.topDp, 30);
    assert.equal(runtime.capabilities.nativeAudioSupported, false);

    // Import playerActions after mocking window/Audio so AudioEngine respects ANDROID_NATIVE runtime
    const { playerActions } = await import('../src/renderer/src/stores/player-store');
    await playerActions.togglePlayPause();
    await playerActions.play('track-demo-1');
    await playerActions.resume();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(audioPlayCalls, 0);
    assert.equal(playerActions.getPlaybackState().status, 'idle');
    assert.equal(unavailableReports.length, 3);
    assert.equal(getPlatformRuntimeSnapshot().isAndroidNative, true);
  } finally {
    resetPlatformRuntimeForTests();
    if (originalAudio === undefined) {
      delete (globalThis as { Audio?: unknown }).Audio;
    } else {
      (globalThis as { Audio: unknown }).Audio = originalAudio;
    }
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window: unknown }).window = originalWindow;
    }
  }
});
