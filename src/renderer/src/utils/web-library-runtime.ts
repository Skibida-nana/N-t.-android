import { parseBlob } from 'music-metadata';
import type {
  ClearLibraryResult,
  ImportSummary,
  RemoveTracksResult,
  ScanProgressEvent,
} from '../../../shared/types/library';
import type { ResolvedTrackLyrics, TrackRecord } from '../../../shared/types/track';
import { parseLrcContent, parsePlainTextLyrics } from '../../../shared/utils/lyrics-parser';

interface WebTrackEntry {
  track: TrackRecord;
  blobUrl: string;
  coverBlobUrl: string | null;
  embeddedLyrics: string | null;
}

const SUPPORTED_AUDIO_EXT_RE = /\.(flac|wav|mp3|m4a|aac|ogg|opus|webm|alac|aiff|aif)$/i;

const webTrackRegistry = new Map<string, WebTrackEntry>();

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}

function inferTitleAndTrackNumber(fileName: string): { title: string; trackNumber: number | null } {
  const base = stripExtension(fileName).trim();
  const match = base.match(/^(\d{1,3})\s*[-._)\]]+\s*(.+)$/);
  if (match) {
    const num = Number(match[1]);
    return {
      trackNumber: Number.isFinite(num) && num > 0 ? num : null,
      title: match[2].trim() || base,
    };
  }
  return { trackNumber: null, title: base || fileName };
}

function getExtensionUpper(fileName: string): string {
  const ext = fileName.split('.').pop()?.trim().toLowerCase() ?? 'audio';
  return ext || 'audio';
}

function probeDurationWithAudioElement(blobUrl: string): Promise<number | null> {
  if (typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const audio = document.createElement('audio');
    let settled = false;
    const finish = (ms: number | null) => {
      if (settled) return;
      settled = true;
      audio.removeAttribute('src');
      audio.load();
      resolve(ms);
    };
    const timer = window.setTimeout(() => finish(null), 4000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.round(audio.duration * 1000) : null;
      finish(dur);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      finish(null);
    };
    audio.src = blobUrl;
  });
}

function formatTimestampMs(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `[${String(mins).padStart(2, '0')}:${secs.toFixed(2).padStart(5, '0')}]`;
}

function extractEmbeddedLyricsText(rawLyrics: unknown): string | null {
  if (!Array.isArray(rawLyrics) || rawLyrics.length === 0) {
    return null;
  }
  for (const item of rawLyrics) {
    if (typeof item === 'string' && item.trim().length > 0) {
      return item.trim();
    }
    if (item && typeof item === 'object') {
      const tag = item as {
        text?: unknown;
        syncText?: Array<{ timestamp?: number; text?: string }>;
      };
      if (Array.isArray(tag.syncText) && tag.syncText.length > 0) {
        const lines = tag.syncText
          .filter((line) => typeof line?.text === 'string' && line.text.trim().length > 0)
          .map((line) =>
            typeof line.timestamp === 'number' && Number.isFinite(line.timestamp)
              ? `${formatTimestampMs(line.timestamp)}${line.text!.trim()}`
              : line.text!.trim(),
          );
        if (lines.length > 0) {
          return lines.join('\n');
        }
      }
      if (typeof tag.text === 'string' && tag.text.trim().length > 0) {
        return tag.text.trim();
      }
    }
  }
  return null;
}

function buildStableWebTrackId(file: File): string {
  const relPath = file.webkitRelativePath || file.name;
  const seed = `${relPath}::${file.size}::${file.lastModified}`;
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `web-${(h >>> 0).toString(16)}`;
}

export function pickWebAudioFiles(mode: 'files' | 'folder'): Promise<File[]> {
  if (typeof document === 'undefined') {
    return Promise.resolve([]);
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = 'audio/*,.flac,.wav,.mp3,.m4a,.aac,.ogg,.opus,.webm,.alac,.aiff,.aif';
    if (mode === 'folder') {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    }
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('focus', onWindowFocus);
      input.remove();
    };
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(files);
    };

    const onWindowFocus = () => {
      window.setTimeout(() => {
        if (!settled) {
          finish(Array.from(input.files ?? []));
        }
      }, 350);
    };

    input.addEventListener('change', () => {
      finish(Array.from(input.files ?? []));
    });
    input.addEventListener('cancel', () => {
      finish([]);
    });

    document.body.appendChild(input);
    window.addEventListener('focus', onWindowFocus, { once: true });
    input.click();
  });
}

export async function importWebAudioFiles(
  mode: 'files' | 'folder',
  onProgress?: (event: ScanProgressEvent) => void,
): Promise<{ summary: ImportSummary; tracks: TrackRecord[] }> {
  const picked = await pickWebAudioFiles(mode);
  const audioFiles = picked.filter(
    (file) => SUPPORTED_AUDIO_EXT_RE.test(file.name) || file.type.startsWith('audio/'),
  );

  if (picked.length === 0) {
    return {
      summary: {
        canceled: true,
        scannedCount: 0,
        addedCount: 0,
        updatedCount: 0,
        skippedCount: 0,
        missingMarkedCount: 0,
        recoveredCount: 0,
        errors: [],
      },
      tracks: getAllWebTracks(),
    };
  }

  let addedCount = 0;
  let updatedCount = 0;
  const errors: Array<{ path: string; reason: string }> = [];
  const total = audioFiles.length;

  for (let i = 0; i < total; i += 1) {
    const file = audioFiles[i]!;
    const relPath = file.webkitRelativePath || file.name;
    onProgress?.({
      phase: 'importing',
      current: i + 1,
      total,
      currentPath: relPath,
      message: `Đang đọc metadata (${i + 1}/${total}): ${file.name}`,
    });

    try {
      const id = buildStableWebTrackId(file);
      const existing = webTrackRegistry.get(id);
      if (existing) {
        URL.revokeObjectURL(existing.blobUrl);
        if (existing.coverBlobUrl) {
          URL.revokeObjectURL(existing.coverBlobUrl);
        }
      }

      const blobUrl = URL.createObjectURL(file);
      const fallback = inferTitleAndTrackNumber(file.name);
      const container = getExtensionUpper(file.name);
      const nowIso = new Date().toISOString();

      let title = fallback.title;
      let artist = 'Nghệ sĩ chưa rõ';
      let album: string | null = null;
      let albumArtist: string | null = null;
      let genre: string | null = null;
      let year: number | null = null;
      let trackNumber: number | null = fallback.trackNumber;
      let trackTotal: number | null = null;
      let discNumber: number | null = null;
      let discTotal: number | null = null;
      let composer: string | null = null;
      let lyricist: string | null = null;
      let comment: string | null = null;
      let durationMs: number | null = null;
      let codec: string | null = container.toUpperCase();
      let sampleRateHz: number | null = null;
      let bitDepth: number | null = null;
      let bitrateBps: number | null = null;
      let channels: number | null = null;
      let coverBlobUrl: string | null = null;
      let embeddedLyrics: string | null = null;

      try {
        const meta = await parseBlob(file, { duration: true });
        if (meta.common.title?.trim()) title = meta.common.title.trim();
        if (meta.common.artist?.trim()) artist = meta.common.artist.trim();
        if (meta.common.album?.trim()) album = meta.common.album.trim();
        if (meta.common.albumartist?.trim()) albumArtist = meta.common.albumartist.trim();
        if (meta.common.genre?.[0]?.trim()) genre = meta.common.genre[0].trim();
        if (typeof meta.common.year === 'number' && Number.isFinite(meta.common.year)) {
          year = meta.common.year;
        }
        if (typeof meta.common.track?.no === 'number' && meta.common.track.no > 0) {
          trackNumber = meta.common.track.no;
        }
        if (typeof meta.common.track?.of === 'number' && meta.common.track.of > 0) {
          trackTotal = meta.common.track.of;
        }
        if (typeof meta.common.disk?.no === 'number' && meta.common.disk.no > 0) {
          discNumber = meta.common.disk.no;
        }
        if (typeof meta.common.disk?.of === 'number' && meta.common.disk.of > 0) {
          discTotal = meta.common.disk.of;
        }
        if (meta.common.composer?.[0]?.trim()) composer = meta.common.composer[0].trim();
        if (meta.common.lyricist?.[0]?.trim()) lyricist = meta.common.lyricist[0].trim();
        const rawComment: unknown = meta.common.comment?.[0];
        if (typeof rawComment === 'string' && rawComment.trim()) {
          comment = rawComment.trim();
        } else if (
          rawComment &&
          typeof rawComment === 'object' &&
          'text' in rawComment &&
          typeof (rawComment as { text?: unknown }).text === 'string'
        ) {
          comment = (rawComment as { text: string }).text.trim() || null;
        }

        if (typeof meta.format.duration === 'number' && Number.isFinite(meta.format.duration) && meta.format.duration > 0) {
          durationMs = Math.round(meta.format.duration * 1000);
        }
        if (meta.format.codec) codec = meta.format.codec;
        if (typeof meta.format.sampleRate === 'number' && Number.isFinite(meta.format.sampleRate)) {
          sampleRateHz = meta.format.sampleRate;
        }
        if (typeof meta.format.bitsPerSample === 'number' && Number.isFinite(meta.format.bitsPerSample)) {
          bitDepth = meta.format.bitsPerSample;
        }
        if (typeof meta.format.bitrate === 'number' && Number.isFinite(meta.format.bitrate)) {
          bitrateBps = Math.round(meta.format.bitrate);
        }
        if (typeof meta.format.numberOfChannels === 'number' && Number.isFinite(meta.format.numberOfChannels)) {
          channels = meta.format.numberOfChannels;
        }

        const picture = meta.common.picture?.[0];
        if (picture && picture.data && picture.data.length > 0) {
          const bytes = new Uint8Array(picture.data);
          coverBlobUrl = URL.createObjectURL(
            new Blob([bytes], { type: picture.format || 'image/jpeg' }),
          );
        }

        embeddedLyrics = extractEmbeddedLyricsText(meta.common.lyrics);
      } catch {
        // Fallback to filename and HTMLAudioElement duration below
      }

      if (durationMs === null) {
        durationMs = await probeDurationWithAudioElement(blobUrl);
      }

      const track: TrackRecord = {
        id,
        original_path: relPath,
        normalized_path: relPath.toLowerCase(),
        title,
        artist,
        album,
        original_title: title,
        original_artist: artist,
        original_album: album,
        genre,
        year,
        album_artist: albumArtist,
        track_number: trackNumber,
        track_total: trackTotal,
        disc_number: discNumber,
        disc_total: discTotal,
        composer,
        lyricist,
        comment,
        channels,
        file_name: file.name,
        duration_ms: durationMs,
        codec,
        container,
        sample_rate_hz: sampleRateHz,
        bit_depth: bitDepth,
        bitrate_bps: bitrateBps,
        file_size_bytes: file.size,
        modified_at_ms: file.lastModified,
        status: 'available',
        availability_state: 'available',
        added_at: existing?.track.added_at ?? nowIso,
        updated_at: nowIso,
        artwork_url: coverBlobUrl,
        artwork_thumb_url: coverBlobUrl,
        artwork_source: coverBlobUrl ? 'embedded' : 'default',
        has_custom_artwork: false,
      };

      webTrackRegistry.set(id, {
        track,
        blobUrl,
        coverBlobUrl,
        embeddedLyrics,
      });

      if (existing) {
        updatedCount += 1;
      } else {
        addedCount += 1;
      }
    } catch (error) {
      errors.push({
        path: relPath,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  onProgress?.({
    phase: 'completed',
    current: total,
    total,
    currentPath: null,
    message: `Đã thêm ${addedCount} bài hát vào trình duyệt.`,
  });

  return {
    summary: {
      canceled: false,
      scannedCount: total,
      addedCount,
      updatedCount,
      skippedCount: 0,
      missingMarkedCount: 0,
      recoveredCount: 0,
      errors,
    },
    tracks: getAllWebTracks(),
  };
}

export function getAllWebTracks(): TrackRecord[] {
  return Array.from(webTrackRegistry.values()).map((entry) => entry.track);
}

export function hasWebTrack(trackId: string): boolean {
  return webTrackRegistry.has(trackId);
}

export function getWebTrackBlobUrl(trackId: string): string | null {
  return webTrackRegistry.get(trackId)?.blobUrl ?? null;
}

export function getWebTrackCoverUrl(trackId: string): string | null {
  return webTrackRegistry.get(trackId)?.coverBlobUrl ?? null;
}

export function getWebTrackResolvedLyrics(trackId: string): ResolvedTrackLyrics | null {
  const raw = webTrackRegistry.get(trackId)?.embeddedLyrics;
  if (!raw || raw.trim().length === 0) {
    return null;
  }
  const parsed = parseLrcContent(raw);
  if (parsed.lines.length > 0) {
    return {
      trackId,
      source: 'embedded',
      format: 'lrc',
      rawContent: raw,
      timedLines: parsed.lines,
      plainLines: parsed.lines.map((l) => l.text),
      hasCustomLyrics: false,
      sidecarPath: null,
    };
  }
  const plainLines = parsePlainTextLyrics(raw);
  if (plainLines.length > 0) {
    return {
      trackId,
      source: 'embedded',
      format: 'txt',
      rawContent: raw,
      timedLines: [],
      plainLines,
      hasCustomLyrics: false,
      sidecarPath: null,
    };
  }
  return null;
}

export function removeWebTracks(trackIds: readonly string[]): RemoveTracksResult {
  const removedTrackIds: string[] = [];
  const notFoundIds: string[] = [];
  for (const id of trackIds) {
    const entry = webTrackRegistry.get(id);
    if (!entry) {
      notFoundIds.push(id);
      continue;
    }
    URL.revokeObjectURL(entry.blobUrl);
    if (entry.coverBlobUrl) {
      URL.revokeObjectURL(entry.coverBlobUrl);
    }
    webTrackRegistry.delete(id);
    removedTrackIds.push(id);
  }
  return {
    removedTrackIds,
    excludedCount: 0,
    notFoundIds,
  };
}

export function clearWebTracks(): ClearLibraryResult {
  const count = webTrackRegistry.size;
  for (const entry of webTrackRegistry.values()) {
    URL.revokeObjectURL(entry.blobUrl);
    if (entry.coverBlobUrl) {
      URL.revokeObjectURL(entry.coverBlobUrl);
    }
  }
  webTrackRegistry.clear();
  return {
    removedTrackCount: count,
    removedRootCount: 0,
    clearedExclusionCount: 0,
  };
}
