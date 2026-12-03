export type AcousticPresetId =
  | 'foil_crinkle'
  | 'paper_rustle'
  | 'organic_thud'
  | 'rigid_plastic_clack'
  | 'metallic_pod_tap';

/**
 * Deterministic PRNG so preset signals are reproducible across runs.
 */
function createSeededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Encode mono Float32Array samples [-1, 1] into a standard 16-bit PCM RIFF/WAV base64 string.
 */
export function encodePcmToWavBase64(samples: Float32Array, sampleRate = 16000): string {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Decode a WAV base64 string client-side to Float32Array samples for waveform display & playback.
 */
export function decodeWavBase64Client(base64: string): {
  samples: Float32Array;
  sampleRate: number;
} {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!clean) {
    return { samples: new Float32Array(0), sampleRate: 16000 };
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  if (bytes.length < 44) {
    return { samples: new Float32Array(0), sampleRate: 16000 };
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataStart = 44;
  let dataLen = bytes.length - 44;

  while (offset + 8 <= bytes.length) {
    const id =
      String.fromCharCode(bytes[offset]) +
      String.fromCharCode(bytes[offset + 1]) +
      String.fromCharCode(bytes[offset + 2]) +
      String.fromCharCode(bytes[offset + 3]);
    const size = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (id === 'fmt ' && bodyStart + 16 <= bytes.length) {
      audioFormat = view.getUint16(bodyStart, true);
      numChannels = Math.max(1, view.getUint16(bodyStart + 2, true) || 1);
      sampleRate = view.getUint32(bodyStart + 4, true) || 16000;
      bitsPerSample = view.getUint16(bodyStart + 14, true) || 16;
    } else if (id === 'data') {
      dataStart = bodyStart;
      dataLen = Math.min(size, bytes.length - dataStart);
      break;
    }
    offset = bodyStart + size + (size % 2);
  }

  const bytesPerSample = Math.max(1, bitsPerSample / 8);
  const frameSize = bytesPerSample * numChannels;
  const frameCount = Math.floor(dataLen / frameSize);
  const out = new Float32Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = dataStart + i * frameSize + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = view.getFloat32(pos, true);
      } else if (bitsPerSample === 16) {
        val = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 8) {
        val = (view.getUint8(pos) - 128) / 128;
      } else if (bitsPerSample === 24) {
        const b0 = bytes[pos];
        const b1 = bytes[pos + 1];
        const b2 = bytes[pos + 2];
        let intVal = b0 | (b1 << 8) | (b2 << 16);
        if (intVal & 0x800000) intVal |= ~0xffffff;
        val = intVal / 8388608;
      } else if (bitsPerSample === 32) {
        val = view.getInt32(pos, true) / 2147483648;
      }
      sum += val;
    }
    out[i] = sum / numChannels;
  }
  return { samples: out, sampleRate };
}

/**
 * Generate physically grounded 16kHz impact WAV audio + 1000Hz tray piezo trace
 * for a given waste item acoustic profile.
 */
export function synthesizeDropSignals(preset: AcousticPresetId): {
  audioSampleRateHz: number;
  audioSamples: Float32Array;
  audioWavBase64: string;
  vibrationSampleRateHz: number;
  vibrationSamples: number[];
} {
  const audioSr = 16000;
  const durationSec = 0.36; // 360 ms drop window
  const nAudio = Math.round(audioSr * durationSec);
  const audio = new Float32Array(nAudio);

  const vibSr = 1000;
  const nVib = Math.round(vibSr * durationSec);
  const vib = new Array<number>(nVib).fill(0);

  const rand = createSeededRandom(
    preset === 'foil_crinkle'
      ? 101
      : preset === 'paper_rustle'
        ? 202
        : preset === 'organic_thud'
          ? 303
          : preset === 'rigid_plastic_clack'
            ? 404
            : 505,
  );

  // Impact starts around t = 0.035s
  const t0 = 0.035;

  if (preset === 'foil_crinkle') {
    // High-frequency crisp metallic crinkles + micro-bounces
    const bursts = [0.035, 0.068, 0.115, 0.165, 0.225];
    for (let i = 0; i < nAudio; i++) {
      const t = i / audioSr;
      let val = (rand() * 2 - 1) * 0.004;
      for (let b = 0; b < bursts.length; b++) {
        const dt = t - bursts[b];
        if (dt >= 0) {
          const amp = 0.45 * Math.pow(0.68, b);
          const env = Math.exp(-dt / 0.014);
          const hf =
            Math.sin(2 * Math.PI * 3400 * dt) * 0.45 +
            Math.sin(2 * Math.PI * 5200 * dt) * 0.35 +
            (rand() * 2 - 1) * 0.55;
          val += amp * env * hf;
        }
      }
      audio[i] = Math.max(-0.95, Math.min(0.95, val));
    }
    for (let i = 0; i < nVib; i++) {
      const t = i / vibSr;
      let v = (rand() * 2 - 1) * 0.006;
      for (let b = 0; b < bursts.length; b++) {
        const dt = t - bursts[b];
        if (dt >= 0) {
          v +=
            0.16 *
            Math.pow(0.7, b) *
            Math.exp(-dt / 0.018) *
            (Math.sin(2 * Math.PI * 240 * dt) + 0.6 * Math.sin(2 * Math.PI * 390 * dt));
        }
      }
      vib[i] = Number(v.toFixed(4));
    }
  } else if (preset === 'paper_rustle') {
    // Soft low-mass papery whisper & dry transient
    for (let i = 0; i < nAudio; i++) {
      const t = i / audioSr;
      let val = (rand() * 2 - 1) * 0.003;
      const dt1 = t - t0;
      const dt2 = t - 0.11;
      if (dt1 >= 0) {
        const env = Math.exp(-dt1 / 0.032) * (1 - Math.exp(-dt1 / 0.004));
        val += env * 0.35 * ((rand() * 2 - 1) * 0.7 + Math.sin(2 * Math.PI * 2100 * dt1) * 0.3);
      }
      if (dt2 >= 0) {
        const env = Math.exp(-dt2 / 0.028);
        val += env * 0.18 * ((rand() * 2 - 1) * 0.8 + Math.sin(2 * Math.PI * 2700 * dt2) * 0.25);
      }
      audio[i] = Math.max(-0.95, Math.min(0.95, val));
    }
    for (let i = 0; i < nVib; i++) {
      const t = i / vibSr;
      let v = (rand() * 2 - 1) * 0.004;
      const dt = t - t0;
      if (dt >= 0) {
        v += 0.042 * Math.exp(-dt / 0.025) * Math.sin(2 * Math.PI * 135 * dt);
      }
      vib[i] = Number(v.toFixed(4));
    }
  } else if (preset === 'organic_thud') {
    // Heavy dampened soft organic thump (low frequency, zero bounce)
    for (let i = 0; i < nAudio; i++) {
      const t = i / audioSr;
      let val = (rand() * 2 - 1) * 0.003;
      const dt = t - t0;
      if (dt >= 0) {
        const env = Math.exp(-dt / 0.038) * (1 - Math.exp(-dt / 0.005));
        const thud =
          Math.sin(2 * Math.PI * 125 * dt) * 0.72 +
          Math.sin(2 * Math.PI * 235 * dt) * 0.26 +
          (rand() * 2 - 1) * 0.08;
        val += 0.88 * env * thud;
      }
      audio[i] = Math.max(-0.95, Math.min(0.95, val));
    }
    for (let i = 0; i < nVib; i++) {
      const t = i / vibSr;
      let v = (rand() * 2 - 1) * 0.005;
      const dt = t - t0;
      if (dt >= 0) {
        v +=
          0.64 *
          Math.exp(-dt / 0.055) *
          (Math.sin(2 * Math.PI * 42 * dt) * 0.75 + Math.sin(2 * Math.PI * 84 * dt) * 0.25);
      }
      vib[i] = Number(v.toFixed(4));
    }
  } else if (preset === 'rigid_plastic_clack') {
    // Hard plastic barrel clack + sharp secondary bounce at +78ms
    const hits = [0.035, 0.113, 0.172];
    const gains = [0.85, 0.42, 0.16];
    for (let i = 0; i < nAudio; i++) {
      const t = i / audioSr;
      let val = (rand() * 2 - 1) * 0.003;
      for (let h = 0; h < hits.length; h++) {
        const dt = t - hits[h];
        if (dt >= 0) {
          const env = Math.exp(-dt / 0.016);
          const modal =
            Math.sin(2 * Math.PI * 960 * dt) * 0.52 +
            Math.sin(2 * Math.PI * 1880 * dt) * 0.34 +
            Math.sin(2 * Math.PI * 3100 * dt) * 0.14;
          val += gains[h] * env * modal;
        }
      }
      audio[i] = Math.max(-0.95, Math.min(0.95, val));
    }
    for (let i = 0; i < nVib; i++) {
      const t = i / vibSr;
      let v = (rand() * 2 - 1) * 0.005;
      for (let h = 0; h < hits.length; h++) {
        const dt = t - hits[h];
        if (dt >= 0) {
          v +=
            0.48 *
            gains[h] *
            Math.exp(-dt / 0.02) *
            (Math.sin(2 * Math.PI * 195 * dt) * 0.65 + Math.sin(2 * Math.PI * 340 * dt) * 0.35);
        }
      }
      vib[i] = Number(v.toFixed(4));
    }
  } else {
    // metallic_pod_tap: crisp aluminum capsule ring + light bounce
    const hits = [0.035, 0.105];
    const gains = [0.78, 0.34];
    for (let i = 0; i < nAudio; i++) {
      const t = i / audioSr;
      let val = (rand() * 2 - 1) * 0.003;
      for (let h = 0; h < hits.length; h++) {
        const dt = t - hits[h];
        if (dt >= 0) {
          const env = Math.exp(-dt / 0.026);
          const ring =
            Math.sin(2 * Math.PI * 1680 * dt) * 0.5 +
            Math.sin(2 * Math.PI * 2920 * dt) * 0.35 +
            Math.sin(2 * Math.PI * 4400 * dt) * 0.15;
          val += gains[h] * env * ring;
        }
      }
      audio[i] = Math.max(-0.95, Math.min(0.95, val));
    }
    for (let i = 0; i < nVib; i++) {
      const t = i / vibSr;
      let v = (rand() * 2 - 1) * 0.004;
      for (let h = 0; h < hits.length; h++) {
        const dt = t - hits[h];
        if (dt >= 0) {
          v +=
            0.34 *
            gains[h] *
            Math.exp(-dt / 0.024) *
            (Math.sin(2 * Math.PI * 265 * dt) * 0.6 + Math.sin(2 * Math.PI * 410 * dt) * 0.4);
        }
      }
      vib[i] = Number(v.toFixed(4));
    }
  }

  return {
    audioSampleRateHz: audioSr,
    audioSamples: audio,
    audioWavBase64: encodePcmToWavBase64(audio, audioSr),
    vibrationSampleRateHz: vibSr,
    vibrationSamples: vib,
  };
}

/**
 * Play a base64 WAV audio clip in the browser using Web Audio API.
 */
export async function playWavBase64(wavBase64: string): Promise<void> {
  const { samples, sampleRate } = decodeWavBase64Client(wavBase64);
  if (samples.length === 0) return;

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.getChannelData(0).set(samples);

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  source.onended = () => {
    void ctx.close();
  };
}

/**
 * Resize and compress any Blob/File image into a lightweight JPEG (max 512px side, q=0.72)
 * to minimize Gemini vision tokens, upload bandwidth, and inference latency.
 */
export async function compressImageToJpegBase64(
  blob: Blob,
  maxDimension = 512,
  quality = 0.72,
): Promise<{
  mime_type: 'image/jpeg';
  data_base64: string;
  dataUrl: string;
  approxKb: number;
}> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image for compression'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || 512;
    const srcH = img.naturalHeight || 384;
    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable for image compression');
    }
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.split(',')[1] || '';
    const approxKb = Math.max(1, Math.round((base64.length * 0.75) / 1024));
    return {
      mime_type: 'image/jpeg',
      data_base64: base64,
      dataUrl,
      approxKb,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Fetch an image asset URL, resize to max 512px JPEG (0.72), and encode as base64.
 */
export async function imageUrlToBase64(url: string): Promise<{
  mime_type: 'image/jpeg' | 'image/png';
  data_base64: string;
  approxKb?: number;
}> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load image asset: ${url} (HTTP ${res.status})`);
  }
  const contentType = res.headers.get('content-type') || '';
  const blob = await res.blob();
  const effectiveType = blob.type || contentType;
  if (!effectiveType.startsWith('image/')) {
    throw new Error(`Expected image asset from ${url}, received "${effectiveType || 'unknown'}".`);
  }
  const compressed = await compressImageToJpegBase64(blob, 512, 0.72);
  return {
    mime_type: compressed.mime_type,
    data_base64: compressed.data_base64,
    approxKb: compressed.approxKb,
  };
}
