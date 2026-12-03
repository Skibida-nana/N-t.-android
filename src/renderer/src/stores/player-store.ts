import { useSyncExternalStore } from 'react';
import type {
  AudioDspRuntimeSnapshot,
  AudioLabSettings,
} from '../../../shared/types/audio-dsp';
import type {
  PlaybackContextDescriptor,
  PlaybackControlState,
  PlaybackQueueEntry,
  PlaybackQueueState,
  PlaybackState,
  RepeatMode,
} from '../../../shared/types/player';
import type {
  ListeningSessionInput,
  PlaybackTransitionSettings,
} from '../../../shared/types/stage5';
import type { ReplayGainSettings } from '../../../shared/types/stage6';
import type { TrackRecord } from '../../../shared/types/track';
import {
  findActiveLyricGroupIndex,
  type TimedLyricGroup,
} from '../../../shared/utils/lyrics-parser';
import {
  getAudioEngine,
  type AutoContinueResolver,
  type ExternalTrackResolver,
} from '../player/audio-engine';
import {
  SessionRestoreCoordinator,
  type SessionRestoreHostBridge,
} from '../player/session-restore-coordinator';
import {
  isAndroidNativeRuntime,
  notifyAndroidPlaybackUnavailable,
} from '../utils/platform-runtime';
import { getWebTrackBlobUrl, hasWebTrack } from '../utils/web-library-runtime';

const ANDROID_PLAYBACK_UNAVAILABLE_REASON =
  'Trình phát âm thanh native Android Media3 sẽ được kích hoạt ở ANDROID-8.1.3.';

let externalSessionListener: ((session: ListeningSessionInput) => void) | null = null;
let externalEntryActivatedListener:
  | ((entry: PlaybackQueueEntry) => Promise<void> | void)
  | null = null;
let androidPlaybackBlockedListener: ((reason: string) => void) | null = null;

export function setLocalSessionCheckpointListener(
  listener: ((session: ListeningSessionInput) => void) | null,
): void {
  externalSessionListener = listener;
}

export function setExternalQueueEntryListener(
  listener: ((entry: PlaybackQueueEntry) => Promise<void> | void) | null,
): void {
  externalEntryActivatedListener = listener;
}

export function setAndroidPlaybackBlockedListener(
  listener: ((reason: string) => void) | null,
): void {
  androidPlaybackBlockedListener = listener;
}

function blockAndroidPlaybackIfPending(): boolean {
  if (!isAndroidNativeRuntime()) {
    return false;
  }
  notifyAndroidPlaybackUnavailable(ANDROID_PLAYBACK_UNAVAILABLE_REASON);
  androidPlaybackBlockedListener?.(ANDROID_PLAYBACK_UNAVAILABLE_REASON);
  return true;
}

const engine = getAudioEngine({
  verifyTrack: async (trackId) => {
    if (!window.losslessApi) {
      if (isAndroidNativeRuntime()) {
        return {
          trackId,
          exists: false,
          status: 'error',
          reason: ANDROID_PLAYBACK_UNAVAILABLE_REASON,
        };
      }
      if (hasWebTrack(trackId)) {
        return {
          trackId,
          exists: true,
          status: 'available',
        };
      }
      return {
        trackId,
        exists: false,
        status: 'missing',
        reason: 'File nhạc trong phiên trình duyệt không còn khả dụng. Vui lòng chọn lại file.',
      };
    }
    return window.losslessApi.verifyTrack(trackId);
  },
  resolveLocalTrackUrl: (trackId) => {
    if (typeof window !== 'undefined' && !window.losslessApi && !isAndroidNativeRuntime()) {
      return getWebTrackBlobUrl(trackId);
    }
    return null;
  },
  onSessionCheckpoint: (session) => {
    if (window.losslessApi) {
      void window.losslessApi.recordListeningSession(session).catch(() => {});
    }
    externalSessionListener?.(session);
  },
  onDiagnostic: (entry) => {
    void window.losslessApi?.recordDiagnosticLog?.(entry).catch(() => {});
  },
  onExternalEntryActivated: (entry) => externalEntryActivatedListener?.(entry),
});

export const playbackQueueController = engine.queueController;

let sessionCoordinator: SessionRestoreCoordinator | null = null;

export async function initializeDurableSessionRestore(
  bridge: SessionRestoreHostBridge,
): Promise<{ restored: boolean; message: string | null }> {
  if (!sessionCoordinator) {
    sessionCoordinator = new SessionRestoreCoordinator(engine, bridge);
    engine.subscribe(() => {
      sessionCoordinator?.scheduleSave(false);
    });
    engine.queueController.subscribe(() => {
      sessionCoordinator?.scheduleSave(false);
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', () => {
        sessionCoordinator?.scheduleSave(true);
      });
    }
  }
  return sessionCoordinator.restoreOnStartup();
}

export function syncEngineQueue(tracks: TrackRecord[]): void {
  engine.syncTrackCatalog(tracks);
}

export const playerActions = {
  setExternalTrackResolver: (resolver: ExternalTrackResolver | undefined) =>
    engine.setExternalTrackResolver(resolver),
  setAutoContinueResolver: (resolver: AutoContinueResolver | undefined) =>
    engine.setAutoContinueResolver(resolver),
  setAutoContinueBlocker: (fn: (() => boolean) | undefined) =>
    engine.setAutoContinueBlocker(fn),
  setRemoteHandoverPendingPredicate: (fn: ((trackId: string) => boolean) | undefined) =>
    engine.setRemoteHandoverPendingPredicate(fn),
  recoverCurrentTrackTransport: (options: {
    expectedTrackId: string;
    targetTimeSeconds?: number;
    shouldPlay?: boolean;
    handoverSeq: number;
  }) => engine.recoverCurrentTrackTransport(options),
  setAutoContinueEnabled: (enabled: boolean) => engine.setAutoContinueEnabled(enabled),
  stopPlayback: (reason: 'user-stop' | 'sleep-timer' = 'user-stop') => engine.stop(reason),
  getPlaybackState: () => engine.getPlaybackState(),
  play: async (trackId: string) => {
    if (blockAndroidPlaybackIfPending()) return;
    return engine.play(trackId);
  },
  playQueueEntry: async (entry: PlaybackQueueEntry) => {
    if (blockAndroidPlaybackIfPending()) return;
    return engine.playQueueEntry(entry, { fromAutoAdvance: false });
  },
  playFromContext: async (
    context: PlaybackContextDescriptor,
    startTrackId?: string,
    shuffle?: boolean,
  ) => {
    if (blockAndroidPlaybackIfPending()) return;
    return engine.playFromContext(context, startTrackId, shuffle);
  },
  pause: () => engine.pause(),
  pauseSilently: (preservePlayIntent?: boolean) => engine.pauseSilently(preservePlayIntent),
  resume: async () => {
    if (blockAndroidPlaybackIfPending()) return;
    return engine.resume();
  },
  togglePlayPause: async () => {
    if (blockAndroidPlaybackIfPending()) return;
    const state = engine.getPlaybackState();
    if (state.intendsToPlay || state.status === 'playing' || state.status === 'loading') {
      engine.pause();
    } else {
      await engine.resume();
    }
  },
  seek: (seconds: number) => engine.seek(seconds),
  next: () => engine.next(),
  previous: () => engine.previous(),
  setVolume: (value: number) => engine.setVolume(value),
  toggleMute: () => engine.toggleMute(),
  setShuffle: (enabled: boolean) => engine.setShuffle(enabled),
  toggleShuffle: () => engine.toggleShuffle(),
  setRepeatMode: (mode: RepeatMode) => engine.setRepeatMode(mode),
  cycleRepeatMode: () => engine.cycleRepeatMode(),
  setAutoNext: (enabled: boolean) => engine.setAutoNext(enabled),
  toggleAutoNext: () => engine.toggleAutoNext(),
  setPlaybackControls: (partial: Partial<PlaybackControlState>) =>
    engine.queueController.setControls(partial),
  setTransitionConfig: (partial: Partial<PlaybackTransitionSettings>) =>
    engine.setTransitionConfig(partial),
  getTransitionConfig: () => engine.getTransitionConfig(),
  setAudioLabSettings: (settings: AudioLabSettings) => engine.setAudioLabSettings(settings),
  getAudioLabSettings: () => engine.getAudioLabSettings(),
  setReplayGainSettings: (partial: Partial<ReplayGainSettings>) =>
    engine.setReplayGainSettings(partial),
  getReplayGainSettings: () => engine.getReplayGainSettings(),
  ensureDspReady: () => engine.ensureDspReady(),
  readSpectrumData: (target: Uint8Array) => engine.readSpectrumData(target),
  getAnalyserBinCount: () => engine.getAnalyserBinCount(),
};

export function usePlaybackState(): PlaybackState {
  return useSyncExternalStore(
    (onStoreChange) => engine.subscribe(() => onStoreChange()),
    () => engine.getPlaybackState(),
  );
}

/**
 * Primitive playback status hook — skips re-renders on currentTimeSeconds ticks.
 */
export function usePlaybackStatus(): PlaybackState['status'] {
  return useSyncExternalStore(
    (onStoreChange) => engine.subscribeCore(() => onStoreChange()),
    () => engine.getCorePlaybackState().status,
  );
}

/**
 * Primitive active track ID hook — skips re-renders on timeupdate, volume, and pause ticks.
 */
export function usePlaybackTrackId(): PlaybackState['currentTrackId'] {
  return useSyncExternalStore(
    (onStoreChange) => engine.subscribeCore(() => onStoreChange()),
    () => engine.getCorePlaybackState().currentTrackId,
  );
}

/**
 * Core playback snapshot hook — retains stable reference across pure timeupdate ticks
 * unless track/status/volume/duration/error/controls or 3s canPrevious threshold changes.
 */
export function usePlaybackCoreState(): PlaybackState {
  return useSyncExternalStore(
    (onStoreChange) => engine.subscribeCore(() => onStoreChange()),
    () => engine.getCorePlaybackState(),
  );
}

/**
 * High-frequency playback position selector (seconds) for leaf progress/time components only.
 */
export function usePlaybackTimeSeconds(): number {
  return useSyncExternalStore(
    (onStoreChange) => engine.subscribe(() => onStoreChange()),
    () => engine.getPlaybackState().currentTimeSeconds,
  );
}

/**
 * Active synced-lyric group index selector: re-renders host ONLY when the active
 * lyric line actually advances (or returns -1 immediately when timed lyrics are inactive).
 */
export function useActiveLyricGroupIndex(
  lyricGroups: readonly TimedLyricGroup[],
  trackId: string,
): number {
  return useSyncExternalStore(
    (onStoreChange) => (trackId ? engine.subscribe(() => onStoreChange()) : () => {}),
    () => {
      if (!trackId || lyricGroups.length === 0) {
        return -1;
      }
      const state = engine.getPlaybackState();
      if (state.currentTrackId !== trackId) {
        return -1;
      }
      return findActiveLyricGroupIndex(lyricGroups, state.currentTimeSeconds);
    },
  );
}

/**
 * Subscribes ONLY to Queue / History / Playback Controls changes (NEVER fires on timeupdate progress ticks!).
 */
export function usePlaybackQueueState(): PlaybackQueueState {
  return useSyncExternalStore(
    (onStoreChange) => engine.queueController.subscribe(() => onStoreChange()),
    () => engine.queueController.getState(),
  );
}

export function useAudioDspState(): AudioDspRuntimeSnapshot {
  return useSyncExternalStore(
    (onStoreChange) => engine.subscribeDsp(() => onStoreChange()),
    () => engine.getDspRuntimeSnapshot(),
  );
}
