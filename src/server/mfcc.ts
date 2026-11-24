import type { MfccDetailedStats } from '../shared/types.ts';

export class SignalValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'SignalValidationError';
    this.statusCode = statusCode;
  }
}

/**
 * Decode a base64 WAV buffer into normalized mono PCM samples [-1, 1].
 */
export function decodeWavBase64(
  dataBase64: string,
  expectedSampleRateHz?: number,
): { samples: number[]; sampleRateHz: number } {
  const cleanB64 = dataBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanB64) {
    throw new SignalValidationError('impact_audio.data_base64 is empty.', 422);
  }

  let buf: Buffer;
  try {
    buf = Buffer.from(cleanB64, 'base64');
  } catch {
    throw new SignalValidationError('Invalid base64 encoding in impact_audio.data_base64.', 400);
  }

  // Validate base64 round-trip basic integrity & minimum WAV header size (44 bytes)
  if (buf.length < 44) {
    throw new SignalValidationError(
      'impact_audio.data_base64 is too short to be a valid RIFF/WAV file.',
      400,
    );
  }

  const riff = buf.toString('ascii', 0, 4);
  const wave = buf.toString('ascii', 8, 12);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new SignalValidationError(
      'impact_audio payload must be a valid RIFF/WAVE audio buffer.',
      400,
    );
  }

  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = expectedSampleRateHz || 16000;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataLength = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (bodyStart + 16 > buf.length) {
        throw new SignalValidationError('Malformed WAV fmt chunk.', 400);
      }
      audioFormat = buf.readUInt16LE(bodyStart);
      numChannels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
      bitsPerSample = buf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataLength = Math.min(chunkSize, buf.length - bodyStart);
      break;
    }

    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (dataOffset === -1 || dataLength <= 0) {
    throw new SignalValidationError('WAV payload contains no audio data samples.', 422);
  }

  if (numChannels < 1 || numChannels > 8) {
    throw new SignalValidationError(`Unsupported WAV channel count: ${numChannels}.`, 422);
  }

  if (audioFormat !== 1 && audioFormat !== 3) {
    throw new SignalValidationError(
      `Unsupported WAV encoding format (${audioFormat}). Only PCM (1) or IEEE Float (3) WAV is supported.`,
      422,
    );
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameBytes = bytesPerSample * numChannels;
  const totalFrames = Math.floor(dataLength / frameBytes);

  if (totalFrames === 0) {
    throw new SignalValidationError('WAV audio data chunk contains zero frames.', 422);
  }

  const samples: number[] = new Array(totalFrames);

  for (let i = 0; i < totalFrames; i++) {
    let sum = 0;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = dataOffset + i * frameBytes + ch * bytesPerSample;
      let val = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        val = buf.readFloatLE(pos);
      } else if (bitsPerSample === 16) {
        val = buf.readInt16LE(pos) / 32768;
      } else if (bitsPerSample === 8) {
        val = (buf.readUInt8(pos) - 128) / 128;
      } else if (bitsPerSample === 24) {
        const b0 = buf[pos];
        const b1 = buf[pos + 1];
        const b2 = buf[pos + 2];
        let intVal = b0 | (b1 << 8) | (b2 << 16);
        if (intVal & 0x800000) intVal |= ~0xffffff;
        val = intVal / 8388608;
      } else if (bitsPerSample === 32) {
        val = buf.readInt32LE(pos) / 2147483648;
      } else {
        throw new SignalValidationError(
          `Unsupported WAV bit depth: ${bitsPerSample}-bit.`,
          422,
        );
      }
      sum += val;
    }
    samples[i] = sum / numChannels;
  }

  return {
    samples,
    sampleRateHz: expectedSampleRateHz && expectedSampleRateHz > 0 ? expectedSampleRateHz : sampleRate,
  };
}

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

/**
 * In-place Radix-2 Cooley-Tukey FFT. Input arrays must have power-of-2 length.
 */
function fftRadix2(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = k * angleStep;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const idx1 = start + k;
        const idx2 = idx1 + half;
        const tReal = cos * real[idx2] - sin * imag[idx2];
        const tImag = sin * real[idx2] + cos * imag[idx2];
        real[idx2] = real[idx1] - tReal;
        imag[idx2] = imag[idx1] - tImag;
        real[idx1] += tReal;
        imag[idx1] += tImag;
      }
    }
  }
}

function roundTo(value: number, decimals = 3): number {
  const factor = Math.pow(10, decimals);
  return Math.round((Number.isFinite(value) ? value : 0) * factor) / factor;
}

/**
 * Extract MFCC, delta-MFCC, spectral centroid, RMS energy, ZCR, and -20dB decay time
 * from either 1D impact audio PCM or 1D piezo/accelerometer vibration trace.
 */
export function extractMfccFeatures(
  rawSamples: number[],
  sampleRateHz: number,
  mode: 'audio' | 'vibration',
): MfccDetailedStats {
  if (!Array.isArray(rawSamples) || rawSamples.length === 0) {
    throw new SignalValidationError(`${mode} signal contains no samples.`, 422);
  }
  if (!Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    throw new SignalValidationError(`${mode} sample_rate_hz must be a positive number.`, 400);
  }

  const nSamples = rawSamples.length;

  // 1. DC offset removal + optional pre-emphasis (for audio transients)
  let mean = 0;
  for (let i = 0; i < nSamples; i++) {
    mean += rawSamples[i];
  }
  mean /= nSamples;

  const cleaned = new Float64Array(nSamples);
  let sumSq = 0;
  let peak = 0;
  let zeroCrossings = 0;

  for (let i = 0; i < nSamples; i++) {
    const centered = rawSamples[i] - mean;
    cleaned[i] = centered;
    sumSq += centered * centered;
    const absVal = Math.abs(centered);
    if (absVal > peak) peak = absVal;
    if (i > 0 && ((cleaned[i - 1] >= 0 && centered < 0) || (cleaned[i - 1] < 0 && centered >= 0))) {
      zeroCrossings++;
    }
  }

  const rmsEnergy = Math.sqrt(sumSq / nSamples);
  const zeroCrossingRate = nSamples > 1 ? zeroCrossings / (nSamples - 1) : 0;

  // Compute envelope & -20dB decay time
  const envPointsCount = 64;
  const envBucket = Math.max(1, Math.floor(nSamples / envPointsCount));
  const envelopePoints: number[] = [];
  for (let b = 0; b < envPointsCount; b++) {
    const start = b * envBucket;
    const end = Math.min(nSamples, start + envBucket);
    let maxInBucket = 0;
    for (let k = start; k < end; k++) {
      const v = Math.abs(cleaned[k]);
      if (v > maxInBucket) maxInBucket = v;
    }
    envelopePoints.push(roundTo(maxInBucket, 4));
  }

  // Find peak index and time until envelope drops below 10% (-20 dB) of peak
  let peakIdx = 0;
  for (let i = 1; i < nSamples; i++) {
    if (Math.abs(cleaned[i]) > Math.abs(cleaned[peakIdx])) peakIdx = i;
  }
  const threshold = peak * 0.1;
  const windowDecay = Math.max(1, Math.round(sampleRateHz * 0.01));
  let lastAbovePeakIdx = peakIdx;
  for (let i = peakIdx; i < nSamples; i += Math.max(1, Math.floor(windowDecay / 4))) {
    let localMax = 0;
    const end = Math.min(nSamples, i + windowDecay);
    for (let k = i; k < end; k++) {
      const v = Math.abs(cleaned[k]);
      if (v > localMax) localMax = v;
    }
    if (localMax >= threshold) {
      lastAbovePeakIdx = i;
    }
  }
  const decayTimeMs = ((lastAbovePeakIdx - peakIdx) / sampleRateHz) * 1000;

  // Pre-emphasis for spectrum / MFCC
  const signal = new Float64Array(nSamples);
  const preEmph = mode === 'audio' ? 0.97 : 0.85;
  signal[0] = cleaned[0];
  for (let i = 1; i < nSamples; i++) {
    signal[i] = cleaned[i] - preEmph * cleaned[i - 1];
  }

  // 2. Framing & FFT sizing
  const targetFrameMs = mode === 'audio' ? 25 : 48;
  let frameLen = Math.max(32, Math.round((sampleRateHz * targetFrameMs) / 1000));
  if (frameLen > nSamples) {
    frameLen = Math.max(16, Math.min(nSamples, 64));
  }
  const hopLen = Math.max(8, Math.round(frameLen * 0.5));

  let fftSize = 64;
  while (fftSize < frameLen) fftSize <<= 1;

  // Hamming window
  const hamming = new Float64Array(frameLen);
  for (let i = 0; i < frameLen; i++) {
    hamming[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / Math.max(1, frameLen - 1));
  }

  // 3. Build Mel Filterbank
  const numMelFilters = 20;
  const numCepstral = 13;
  const lowFreq = mode === 'audio' ? 60 : 8;
  const highFreq = sampleRateHz / 2;
  const lowMel = hzToMel(lowFreq);
  const highMel = hzToMel(highFreq);
  const melPoints = new Float64Array(numMelFilters + 2);
  const binPoints = new Int32Array(numMelFilters + 2);

  for (let i = 0; i < numMelFilters + 2; i++) {
    const mel = lowMel + (i * (highMel - lowMel)) / (numMelFilters + 1);
    const hz = melToHz(mel);
    melPoints[i] = hz;
    binPoints[i] = Math.min(
      fftSize / 2,
      Math.max(0, Math.floor(((fftSize + 1) * hz) / sampleRateHz)),
    );
  }

  // Extract frames
  const frameStarts: number[] = [];
  for (let start = 0; start + frameLen <= nSamples; start += hopLen) {
    frameStarts.push(start);
  }
  if (frameStarts.length === 0) {
    frameStarts.push(0);
  }

  const frameMfccs: number[][] = [];
  const melEnergyAccum = new Float64Array(numMelFilters);
  let centroidSum = 0;
  let centroidWeightSum = 0;

  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const halfBins = fftSize / 2 + 1;
  const powerSpec = new Float64Array(halfBins);

  for (const start of frameStarts) {
    real.fill(0);
    imag.fill(0);
    for (let i = 0; i < frameLen && start + i < nSamples; i++) {
      real[i] = signal[start + i] * hamming[i];
    }

    fftRadix2(real, imag);

    let frameEnergy = 0;
    let weightedFreq = 0;
    for (let k = 0; k < halfBins; k++) {
      const magSq = real[k] * real[k] + imag[k] * imag[k];
      const p = magSq / fftSize;
      powerSpec[k] = p;
      const freq = (k * sampleRateHz) / fftSize;
      frameEnergy += p;
      weightedFreq += freq * p;
    }

    if (frameEnergy > 1e-12) {
      centroidSum += weightedFreq;
      centroidWeightSum += frameEnergy;
    }

    const logMel = new Float64Array(numMelFilters);
    for (let m = 1; m <= numMelFilters; m++) {
      const left = binPoints[m - 1];
      const center = binPoints[m];
      const right = binPoints[m + 1];
      let filterEnergy = 0;

      if (center > left) {
        for (let k = left; k < center; k++) {
          filterEnergy += powerSpec[k] * ((k - left) / (center - left));
        }
      }
      if (right > center) {
        for (let k = center; k <= right; k++) {
          filterEnergy += powerSpec[k] * ((right - k) / (right - center));
        }
      } else if (center < halfBins) {
        filterEnergy += powerSpec[center];
      }

      const logVal = Math.log(Math.max(filterEnergy, 1e-10));
      logMel[m - 1] = logVal;
      melEnergyAccum[m - 1] += logVal;
    }

    // Type-II DCT
    const mfcc = new Array<number>(numCepstral);
    const scale = Math.sqrt(2 / numMelFilters);
    for (let c = 0; c < numCepstral; c++) {
      let sum = 0;
      for (let m = 0; m < numMelFilters; m++) {
        sum += logMel[m] * Math.cos((Math.PI * c * (m + 0.5)) / numMelFilters);
      }
      mfcc[c] = (c === 0 ? Math.sqrt(1 / numMelFilters) : scale) * sum;
    }
    frameMfccs.push(mfcc);
  }

  const numFrames = frameMfccs.length;
  const mfccMean = new Array<number>(numCepstral).fill(0);
  const mfccStd = new Array<number>(numCepstral).fill(0);
  const deltaMean = new Array<number>(numCepstral).fill(0);

  for (let f = 0; f < numFrames; f++) {
    for (let c = 0; c < numCepstral; c++) {
      mfccMean[c] += frameMfccs[f][c];
    }
  }
  for (let c = 0; c < numCepstral; c++) {
    mfccMean[c] /= numFrames;
  }

  for (let f = 0; f < numFrames; f++) {
    for (let c = 0; c < numCepstral; c++) {
      const diff = frameMfccs[f][c] - mfccMean[c];
      mfccStd[c] += diff * diff;
    }
  }
  for (let c = 0; c < numCepstral; c++) {
    mfccStd[c] = Math.sqrt(mfccStd[c] / numFrames);
  }

  if (numFrames > 1) {
    for (let f = 1; f < numFrames; f++) {
      for (let c = 0; c < numCepstral; c++) {
        deltaMean[c] += frameMfccs[f][c] - frameMfccs[f - 1][c];
      }
    }
    for (let c = 0; c < numCepstral; c++) {
      deltaMean[c] /= numFrames - 1;
    }
  }

  const melBandEnergiesDb: number[] = [];
  for (let m = 0; m < numMelFilters; m++) {
    melBandEnergiesDb.push(roundTo((melEnergyAccum[m] / numFrames) * 4.3429448, 2));
  }

  const spectralCentroidHz =
    centroidWeightSum > 1e-12 ? centroidSum / centroidWeightSum : 0;

  return {
    sample_rate_hz: sampleRateHz,
    duration_ms: roundTo((nSamples / sampleRateHz) * 1000, 1),
    frame_count: numFrames,
    mfcc_mean: mfccMean.map((v) => roundTo(v, 3)),
    mfcc_std: mfccStd.map((v) => roundTo(v, 3)),
    delta_mean: deltaMean.map((v) => roundTo(v, 3)),
    spectral_centroid_hz: roundTo(spectralCentroidHz, 1),
    rms_energy: roundTo(rmsEnergy, 4),
    peak_amplitude: roundTo(peak, 4),
    zero_crossing_rate: roundTo(zeroCrossingRate, 4),
    decay_time_ms: roundTo(decayTimeMs, 1),
    mel_band_energies_db: melBandEnergiesDb,
    envelope_points: envelopePoints,
  };
}

export function describePhysicalSignal(
  audioStats?: MfccDetailedStats,
  vibStats?: MfccDetailedStats,
): string {
  const parts: string[] = [];

  if (audioStats) {
    const centroid = audioStats.spectral_centroid_hz;
    const nyquistRatio = centroid / (audioStats.sample_rate_hz / 2);
    const decay = audioStats.decay_time_ms;
    const zcr = audioStats.zero_crossing_rate;

    if (nyquistRatio > 0.35 || zcr > 0.22) {
      parts.push(
        `Acoustic impact shows high-frequency brightness (centroid ${centroid} Hz, ZCR ${zcr}) with ${decay < 90 ? 'rapid crisp decay' : 'sustained crinkle'} (${decay} ms), typical of thin foil, crisp paper, or light polymer.`,
      );
    } else if (nyquistRatio < 0.16 && decay < 120) {
      parts.push(
        `Acoustic impact exhibits a low-frequency damped thud (centroid ${centroid} Hz, decay ${decay} ms, RMS ${audioStats.rms_energy}), consistent with dense, soft, or moisture-rich organic material.`,
      );
    } else {
      parts.push(
        `Acoustic signature shows mid-band transient resonance (centroid ${centroid} Hz, decay ${decay} ms), typical of rigid plastic, composite shell, or hollow packaging.`,
      );
    }
  }

  if (vibStats) {
    const vCentroid = vibStats.spectral_centroid_hz;
    const vRatio = vCentroid / (vibStats.sample_rate_hz / 2);
    const vPeak = vibStats.peak_amplitude;
    const vDecay = vibStats.decay_time_ms;

    if (vPeak < 0.08) {
      parts.push(
        `Tray vibration amplitude is very low (peak ${vPeak} g, centroid ${vCentroid} Hz), indicating minimal item mass such as paper or thin film.`,
      );
    } else if (vRatio > 0.28) {
      parts.push(
        `Tray vibration shows sharp high-stiffness impulse harmonics (peak ${vPeak} g, centroid ${vCentroid} Hz, decay ${vDecay} ms) matching hard plastic or metal contact.`,
      );
    } else {
      parts.push(
        `Tray vibration reflects damped low-frequency mass transfer (peak ${vPeak} g, centroid ${vCentroid} Hz, decay ${vDecay} ms) consistent with soft or dense impact.`,
      );
    }
  }

  if (parts.length === 0) {
    return 'No acoustic or vibration sensor signals provided; classification relies strictly on tray image.';
  }

  return parts.join(' ');
}
