export interface ExtractedAudioChunk {
  blob: Blob;
  mimeType: string;
  filename: string;
  durationSec: number;
  index: number;
  total: number;
}

export interface ExtractedAudioResult {
  chunks: ExtractedAudioChunk[];
  totalDurationSec: number;
  usedRawFallback: boolean;
}

export interface ExtractAudioOptions {
  /** Max seconds per WAV chunk (default 360s = 6 min ≈ 11.5 MB at 16 kHz mono 16-bit PCM). */
  maxChunkSeconds?: number;
  /** Overlap seconds between consecutive chunks to avoid cutting words at boundaries. */
  overlapSeconds?: number;
  signal?: AbortSignal;
  onProgress?: (percent: number, stageLabel: string) => void;
}

const TARGET_SAMPLE_RATE = 16000;
const DEFAULT_MAX_CHUNK_SECONDS = 360; // 6 minutes ≈ 11.5 MB WAV (safe for Groq 25MB, Gemini 20MB & CF Worker)
const DEFAULT_OVERLAP_SECONDS = 1.5;

export function formatDurationSeconds(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const secs = Math.round(totalSeconds);
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function encodeWav16BitMono(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(offset, int16, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

async function resampleBufferTo16kMono(decoded: AudioBuffer): Promise<Float32Array> {
  const duration = decoded.duration;
  const targetLength = Math.max(1, Math.ceil(duration * TARGET_SAMPLE_RATE));

  if (decoded.sampleRate === TARGET_SAMPLE_RATE && decoded.numberOfChannels === 1) {
    return decoded.getChannelData(0);
  }

  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (OfflineCtx) {
    const offline = new OfflineCtx(1, targetLength, TARGET_SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0);
  }

  // Fallback linear resampler if OfflineAudioContext is unavailable
  const channels = decoded.numberOfChannels;
  const srcLen = decoded.length;
  const mono = new Float32Array(srcLen);
  for (let ch = 0; ch < channels; ch++) {
    const data = decoded.getChannelData(ch);
    for (let i = 0; i < srcLen; i++) {
      mono[i] += data[i] / channels;
    }
  }
  const ratio = decoded.sampleRate / TARGET_SAMPLE_RATE;
  const out = new Float32Array(targetLength);
  for (let i = 0; i < targetLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(srcLen - 1, i0 + 1);
    const frac = srcIdx - i0;
    out[i] = mono[i0] * (1 - frac) + mono[i1] * frac;
  }
  return out;
}

function getExtensionForMime(mime: string, fallbackName = ''): string {
  const extFromName = fallbackName.includes('.')
    ? fallbackName.slice(fallbackName.lastIndexOf('.')).toLowerCase()
    : '';
  if (extFromName && /^\.[a-z0-9]{2,5}$/.test(extFromName)) return extFromName;
  const lower = mime.toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a')) return '.m4a';
  if (lower.includes('mpeg') || lower.includes('mp3')) return '.mp3';
  if (lower.includes('ogg')) return '.ogg';
  if (lower.includes('webm')) return '.webm';
  if (lower.includes('flac')) return '.flac';
  return '.wav';
}

/**
 * Decodes the audio track from any browser-supported video or audio file entirely client-side,
 * resamples to 16 kHz mono WAV, and splits into safe chunks for Groq Whisper & Gemini Audio.
 * Never persists the source media anywhere.
 */
export async function extractAudioChunks(
  file: File,
  options: ExtractAudioOptions = {}
): Promise<ExtractedAudioResult> {
  const maxChunkSec = options.maxChunkSeconds ?? DEFAULT_MAX_CHUNK_SECONDS;
  const overlapSec = options.overlapSeconds ?? DEFAULT_OVERLAP_SECONDS;
  const { signal, onProgress } = options;

  const checkAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('Operazione annullata.', 'AbortError');
    }
  };

  checkAborted();
  onProgress?.(6, 'Lettura file multimediale...');

  // If the file is already a small standard audio file (< 12 MB), try decoding first for optimal 16kHz mono WAV,
  // but keep a raw fallback in case a browser doesn't decode a particular audio codec natively.
  const isAudioFile =
    !file.type.startsWith('video/') &&
    (file.type.startsWith('audio/') ||
      /\.(mp3|m4a|wav|ogg|opus|flac|aac|webm)$/i.test(file.name));

  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch {
    throw new Error('Impossibile leggere il file selezionato (potrebbe essere troppo grande per la RAM del browser).');
  }
  checkAborted();

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    if (isAudioFile && file.size <= 16 * 1024 * 1024) {
      return {
        chunks: [
          {
            blob: file,
            mimeType: file.type || 'audio/mpeg',
            filename: file.name || `audio${getExtensionForMime(file.type)}`,
            durationSec: 0,
            index: 0,
            total: 1,
          },
        ],
        totalDurationSec: 0,
        usedRawFallback: true,
      };
    }
    throw new Error('Questo browser non supporta l’estrazione audio locale (AudioContext non disponibile).');
  }

  onProgress?.(16, 'Estrazione traccia audio...');
  let decoded: AudioBuffer | null = null;
  const audioCtx = new AudioCtx();
  try {
    // decodeAudioData detaches the passed buffer in some browsers, so pass a copy if we might need raw fallback
    const decodeInput = isAudioFile && file.size <= 16 * 1024 * 1024 ? arrayBuffer.slice(0) : arrayBuffer;
    decoded = await audioCtx.decodeAudioData(decodeInput);
  } catch {
    decoded = null;
  } finally {
    try {
      await audioCtx.close();
    } catch {
      // ignore close errors
    }
  }
  checkAborted();

  if (!decoded) {
    if (isAudioFile && file.size <= 16 * 1024 * 1024) {
      const mime = file.type || 'audio/mpeg';
      onProgress?.(28, 'Audio pronto per l’invio...');
      return {
        chunks: [
          {
            blob: new Blob([arrayBuffer], { type: mime }),
            mimeType: mime,
            filename: file.name || `audio${getExtensionForMime(mime)}`,
            durationSec: 0,
            index: 0,
            total: 1,
          },
        ],
        totalDurationSec: 0,
        usedRawFallback: true,
      };
    }
    throw new Error(
      'Impossibile estrarre la traccia audio da questo file. Prova con un video MP4/MOV/WebM o un file audio MP3/M4A/WAV.'
    );
  }

  if (decoded.duration < 0.25) {
    throw new Error('La traccia audio è troppo breve o silenziosa per essere trascritta.');
  }

  onProgress?.(26, 'Ottimizzazione audio (16 kHz mono)...');
  const mono16k = await resampleBufferTo16kMono(decoded);
  checkAborted();

  const totalDurationSec = mono16k.length / TARGET_SAMPLE_RATE;
  const maxSamplesPerChunk = Math.max(1, Math.floor(maxChunkSec * TARGET_SAMPLE_RATE));
  const overlapSamples = Math.max(0, Math.floor(overlapSec * TARGET_SAMPLE_RATE));

  const ranges: Array<{ start: number; end: number }> = [];
  if (mono16k.length <= maxSamplesPerChunk) {
    ranges.push({ start: 0, end: mono16k.length });
  } else {
    let cursor = 0;
    const step = Math.max(1, maxSamplesPerChunk - overlapSamples);
    while (cursor < mono16k.length) {
      const end = Math.min(mono16k.length, cursor + maxSamplesPerChunk);
      ranges.push({ start: cursor, end });
      if (end >= mono16k.length) break;
      cursor += step;
    }
  }

  const chunks: ExtractedAudioChunk[] = ranges.map((r, idx) => {
    const slice = mono16k.subarray(r.start, r.end);
    const wavBlob = encodeWav16BitMono(slice, TARGET_SAMPLE_RATE);
    return {
      blob: wavBlob,
      mimeType: 'audio/wav',
      filename: `audio_part_${idx + 1}.wav`,
      durationSec: slice.length / TARGET_SAMPLE_RATE,
      index: idx,
      total: ranges.length,
    };
  });

  onProgress?.(34, ranges.length > 1 ? `Audio diviso in ${ranges.length} blocchi` : 'Audio pronto');

  return {
    chunks,
    totalDurationSec,
    usedRawFallback: false,
  };
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Codifica Base64 dell’audio non riuscita.'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('Errore lettura blob audio.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Joins consecutive overlapping chunk transcripts cleanly, removing short duplicated boundary words.
 */
export function joinTranscriptChunks(parts: string[]): string {
  const cleaned = parts.map((p) => p.trim()).filter(Boolean);
  if (cleaned.length <= 1) return cleaned[0] || '';

  let acc = cleaned[0];
  for (let i = 1; i < cleaned.length; i++) {
    const next = cleaned[i];
    const prevWords = acc.split(/\s+/);
    const nextWords = next.split(/\s+/);
    const maxCheck = Math.min(12, prevWords.length, nextWords.length);
    let overlapCount = 0;

    const norm = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    for (let k = maxCheck; k >= 2; k--) {
      let match = true;
      for (let j = 0; j < k; j++) {
        if (norm(prevWords[prevWords.length - k + j]) !== norm(nextWords[j])) {
          match = false;
          break;
        }
      }
      if (match) {
        overlapCount = k;
        break;
      }
    }

    let remainder = next;
    if (overlapCount > 0) {
      let idx = 0;
      for (let w = 0; w < overlapCount; w++) {
        while (idx < next.length && /\s/.test(next[idx])) idx++;
        while (idx < next.length && !/\s/.test(next[idx])) idx++;
      }
      remainder = next.slice(idx).trimStart();
    }
    if (remainder) {
      acc = `${acc}\n\n${remainder}`.trim();
    }
  }
  return acc;
}
