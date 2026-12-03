import {
  ANDROID_BRIDGE_MAX_MESSAGE_CHARS,
  type AndroidBridgeMethod,
  type AndroidBridgeRequest,
  type AndroidBridgeResponse,
  type AndroidHostEvent,
  type AndroidPingResult,
  type AndroidRuntimeInfo,
  type AndroidWebMessageTransport,
  type AndroidWindowInsets,
  type PlatformCapabilities,
} from '../../../shared/types/platform';

const DEFAULT_BRIDGE_TIMEOUT_MS = 3_000;

const ALLOWED_BRIDGE_METHODS = new Set<AndroidBridgeMethod>([
  'ping',
  'getRuntimeInfo',
  'getPlatformCapabilities',
  'getInsets',
  'setBackState',
  'notifyPlaybackUnavailable',
]);

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class AndroidBridgeClientError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AndroidBridgeClientError';
    this.code = code;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeWindowInsets(raw: unknown): AndroidWindowInsets | null {
  if (!isPlainRecord(raw)) return null;
  const toNonNegFinite = (val: unknown): number => {
    const n = typeof val === 'number' ? val : Number(val);
    return Number.isFinite(n) && n >= 0 ? Math.min(256, Math.round(n)) : 0;
  };
  return {
    topDp: toNonNegFinite(raw.topDp),
    rightDp: toNonNegFinite(raw.rightDp),
    bottomDp: toNonNegFinite(raw.bottomDp),
    leftDp: toNonNegFinite(raw.leftDp),
  };
}

export function createAndroidBridgeClient(
  transport: AndroidWebMessageTransport,
  options?: { timeoutMs?: number },
) {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_BRIDGE_TIMEOUT_MS;
  const pending = new Map<string, PendingCall>();
  const eventListeners = new Set<(event: AndroidHostEvent) => void>();
  let nextSeq = 1;
  let disposed = false;

  const handleRawMessage = (event: { data: unknown }) => {
    if (disposed || typeof event?.data !== 'string') {
      return;
    }
    if (event.data.length === 0 || event.data.length > ANDROID_BRIDGE_MAX_MESSAGE_CHARS) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!isPlainRecord(parsed)) {
      return;
    }

    // Response envelope
    if (typeof parsed.id === 'string' && typeof parsed.ok === 'boolean') {
      const entry = pending.get(parsed.id);
      if (!entry) {
        return;
      }
      pending.delete(parsed.id);
      clearTimeout(entry.timer);

      const response = parsed as unknown as AndroidBridgeResponse;
      if (response.ok) {
        entry.resolve(response.result);
      } else {
        const code = response.error?.code ?? 'BRIDGE_ERROR';
        const message = response.error?.message ?? 'Native Android bridge returned an error.';
        entry.reject(new AndroidBridgeClientError(code, message));
      }
      return;
    }

    // Host-initiated event envelope
    if (parsed.type === 'host:event' && typeof parsed.event === 'string') {
      if (parsed.event === 'insetsChanged') {
        const insets = normalizeWindowInsets(parsed.payload);
        if (!insets) return;
        const normalized: AndroidHostEvent = {
          type: 'host:event',
          event: 'insetsChanged',
          payload: insets,
        };
        for (const listener of eventListeners) {
          listener(normalized);
        }
        return;
      }

      if (parsed.event === 'backPressed') {
        const normalized: AndroidHostEvent = {
          type: 'host:event',
          event: 'backPressed',
        };
        for (const listener of eventListeners) {
          listener(normalized);
        }
        return;
      }

      if (
        parsed.event === 'appLifecycle' &&
        isPlainRecord(parsed.payload) &&
        (parsed.payload.state === 'foreground' || parsed.payload.state === 'background')
      ) {
        const normalized: AndroidHostEvent = {
          type: 'host:event',
          event: 'appLifecycle',
          payload: { state: parsed.payload.state },
        };
        for (const listener of eventListeners) {
          listener(normalized);
        }
      }
    }
  };

  if (typeof transport.addEventListener === 'function') {
    transport.addEventListener('message', handleRawMessage);
  } else {
    transport.onmessage = handleRawMessage;
  }

  function invoke<T>(
    method: AndroidBridgeMethod,
    payload?: Record<string, unknown>,
  ): Promise<T> {
    if (disposed) {
      return Promise.reject(
        new AndroidBridgeClientError('BRIDGE_DISPOSED', 'Android bridge client is disposed.'),
      );
    }
    if (!ALLOWED_BRIDGE_METHODS.has(method)) {
      return Promise.reject(
        new AndroidBridgeClientError(
          'UNSUPPORTED_METHOD',
          `Unsupported Android bridge method: ${String(method)}`,
        ),
      );
    }

    const id = `not_req_${nextSeq++}`;
    const request: AndroidBridgeRequest = payload ? { id, method, payload } : { id, method };
    const serialized = JSON.stringify(request);
    if (serialized.length > ANDROID_BRIDGE_MAX_MESSAGE_CHARS) {
      return Promise.reject(
        new AndroidBridgeClientError(
          'PAYLOAD_TOO_LARGE',
          'Android bridge message exceeds maximum size limit.',
        ),
      );
    }

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(
          new AndroidBridgeClientError(
            'BRIDGE_TIMEOUT',
            `Android bridge call "${method}" timed out after ${timeoutMs}ms.`,
          ),
        );
      }, timeoutMs);

      pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });

      try {
        transport.postMessage(serialized);
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(
          new AndroidBridgeClientError(
            'POST_MESSAGE_FAILED',
            error instanceof Error ? error.message : String(error),
          ),
        );
      }
    });
  }

  return {
    invoke,
    ping(): Promise<AndroidPingResult> {
      return invoke<AndroidPingResult>('ping');
    },
    getRuntimeInfo(): Promise<AndroidRuntimeInfo> {
      return invoke<AndroidRuntimeInfo>('getRuntimeInfo');
    },
    getPlatformCapabilities(): Promise<PlatformCapabilities> {
      return invoke<PlatformCapabilities>('getPlatformCapabilities');
    },
    getInsets(): Promise<AndroidWindowInsets> {
      return invoke<AndroidWindowInsets>('getInsets');
    },
    setBackState(canGoBackInApp: boolean): Promise<{ accepted: boolean }> {
      return invoke<{ accepted: boolean }>('setBackState', {
        canGoBackInApp: Boolean(canGoBackInApp),
      });
    },
    notifyPlaybackUnavailable(reason: string): Promise<{ acknowledged: boolean }> {
      return invoke<{ acknowledged: boolean }>('notifyPlaybackUnavailable', {
        reason: reason.slice(0, 200),
      });
    },
    onHostEvent(listener: (event: AndroidHostEvent) => void): () => void {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const [, call] of pending) {
        clearTimeout(call.timer);
        call.reject(
          new AndroidBridgeClientError('BRIDGE_DISPOSED', 'Android bridge client was disposed.'),
        );
      }
      pending.clear();
      eventListeners.clear();
      if (typeof transport.removeEventListener === 'function') {
        transport.removeEventListener('message', handleRawMessage);
      } else if (transport.onmessage === handleRawMessage) {
        transport.onmessage = null;
      }
    },
  };
}

export type AndroidBridgeClient = ReturnType<typeof createAndroidBridgeClient>;
