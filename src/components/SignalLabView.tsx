import React, { useRef, useState } from 'react';
import { Mic, Play, Square, Upload } from 'lucide-react';
import type { MfccSummary } from '../shared/types';
import { encodePcmToWavBase64, playWavBase64 } from '../utils/audioWav';
import { MelSpectrumChart, MfccBarChart, WaveformChart } from './SignalCharts';

interface SignalLabViewProps {
  audioEnabled: boolean;
  vibrationEnabled: boolean;
  audioWavBase64: string | null;
  audioSamples: Float32Array;
  audioSampleRateHz: number;
  vibrationSamples: number[];
  vibrationSampleRateHz: number;
  mfccSummary: MfccSummary | null;
  onUpdateAudio: (wavBase64: string, samples: Float32Array, sampleRateHz: number) => void;
  onUpdateVibration: (samples: number[], sampleRateHz: number) => void;
  onToggleAudio: (enabled: boolean) => void;
  onToggleVibration: (enabled: boolean) => void;
}

export const SignalLabView: React.FC<SignalLabViewProps> = ({
  audioEnabled,
  vibrationEnabled,
  audioWavBase64,
  audioSamples,
  audioSampleRateHz,
  vibrationSamples,
  vibrationSampleRateHz,
  mfccSummary,
  onUpdateAudio,
  onUpdateVibration,
  onToggleAudio,
  onToggleVibration,
}) => {
  const wavInputRef = useRef<HTMLInputElement>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [vibJsonInput, setVibJsonInput] = useState(
    JSON.stringify(
      { sample_rate_hz: vibrationSampleRateHz, samples: vibrationSamples.slice(0, 64) },
      null,
      2,
    ),
  );
  const [vibEditorErr, setVibEditorErr] = useState<string | null>(null);

  const audioStats = mfccSummary?.audio_features;
  const vibStats = mfccSummary?.vibration_features;

  const handleRecordImpact = async () => {
    setMicError(null);
    if (isRecording) return;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ sampleRate: 16000 });
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const chunks: Float32Array[] = [];

      processor.onaudioprocess = (e) => {
        chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };

      source.connect(processor);
      processor.connect(ctx.destination);
      setIsRecording(true);

      setTimeout(() => {
        processor.disconnect();
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        const actualSr = ctx.sampleRate;
        void ctx.close();
        setIsRecording(false);

        const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Float32Array(totalLen);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }

        // Auto-crop 400ms window centered around peak impact transient
        let peakIdx = 0;
        let peakVal = 0;
        for (let i = 0; i < merged.length; i++) {
          const v = Math.abs(merged[i]);
          if (v > peakVal) {
            peakVal = v;
            peakIdx = i;
          }
        }
        const winLen = Math.round(actualSr * 0.4);
        const start = Math.max(
          0,
          Math.min(merged.length - winLen, peakIdx - Math.round(actualSr * 0.06)),
        );
        const cropped = merged.slice(start, Math.min(merged.length, start + winLen));
        const wavB64 = encodePcmToWavBase64(cropped, actualSr);
        onToggleAudio(true);
        onUpdateAudio(wavB64, cropped, actualSr);
      }, 1500);
    } catch (err) {
      setIsRecording(false);
      setMicError(
        err instanceof Error ? err.message : 'Microphone access was denied or unavailable.',
      );
    }
  };

  const handleUploadWav = async (file: File) => {
    setMicError(null);
    try {
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const b64 = btoa(binary);
      const view = new DataView(arrayBuf);
      const sr = bytes.length >= 28 ? view.getUint32(24, true) || 16000 : 16000;
      const frameCount = Math.max(0, Math.floor((bytes.length - 44) / 2));
      const samples = new Float32Array(frameCount);
      for (let i = 0; i < frameCount; i++) {
        samples[i] = view.getInt16(44 + i * 2, true) / 32768;
      }
      onToggleAudio(true);
      onUpdateAudio(b64, samples, sr);
    } catch {
      setMicError('Could not parse WAV file. Ensure 16-bit PCM RIFF/WAV format.');
    }
  };

  const handleApplyVibrationJson = () => {
    setVibEditorErr(null);
    try {
      const parsed = JSON.parse(vibJsonInput) as {
        sample_rate_hz?: number;
        samples?: unknown[];
      };
      const sr = Number(parsed.sample_rate_hz);
      if (!Number.isFinite(sr) || sr <= 0) {
        setVibEditorErr('sample_rate_hz must be a positive number.');
        return;
      }
      if (!Array.isArray(parsed.samples) || parsed.samples.length === 0) {
        setVibEditorErr('samples must be a non-empty array of numbers.');
        return;
      }
      const nums = parsed.samples.map(Number);
      if (nums.some((n) => !Number.isFinite(n))) {
        setVibEditorErr('All samples must be finite numbers.');
        return;
      }
      onToggleVibration(true);
      onUpdateVibration(nums, sr);
    } catch {
      setVibEditorErr('Invalid JSON syntax.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              MFCC Acoustic & Vibration Signal Lab
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              13-coefficient Mel-Frequency Cepstral analysis across Hamming-windowed frames, 20 Mel filterbanks, and -20 dB decay envelopes.
            </p>
          </div>
          {mfccSummary && (
            <p className="text-xs text-slate-600 max-w-xl">
              {mfccSummary.acoustic_vibration_note}
            </p>
          )}
        </div>

        {/* Two-column Signal Inspection */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 pt-5">
          {/* Audio Column */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  01. Impact Sound (WAV PCM)
                </h2>
                <p className="text-xs text-slate-500">
                  {audioEnabled
                    ? `${audioSampleRateHz} Hz · ${audioSamples.length} samples`
                    : 'Omitted (null)'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={wavInputRef}
                  type="file"
                  accept="audio/wav,.wav"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadWav(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => audioWavBase64 && void playWavBase64(audioWavBase64)}
                  disabled={!audioEnabled || !audioWavBase64}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  Play
                </button>
                <button
                  type="button"
                  onClick={() => void handleRecordImpact()}
                  disabled={isRecording}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                >
                  {isRecording ? (
                    <>
                      <Square className="w-3.5 h-3.5 text-rose-600" />
                      Recording 1.5s...
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" />
                      Record Drop
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => wavInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  WAV
                </button>
              </div>
            </div>

            {micError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
                {micError}
              </div>
            )}

            {audioEnabled ? (
              <>
                <WaveformChart
                  samples={audioSamples}
                  sampleRateHz={audioSampleRateHz}
                  title="Acoustic Pressure Waveform"
                  unit="norm"
                  accentColor="#059669"
                />
                {audioStats && (
                  <>
                    <MfccBarChart
                      stats={audioStats}
                      title="Audio MFCC Mean ± Std (C0–C12)"
                      accentColor="#059669"
                    />
                    <MelSpectrumChart
                      melBandsDb={audioStats.mel_band_energies_db}
                      title="Log Mel Filterbank Energies"
                      accentColor="#059669"
                    />
                    <div className="grid grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs font-mono tabular-nums">
                      <div>
                        <div className="text-slate-400">Centroid</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {audioStats.spectral_centroid_hz.toFixed(0)} Hz
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">RMS Energy</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {audioStats.rms_energy.toFixed(4)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">ZCR</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {audioStats.zero_crossing_rate.toFixed(4)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Decay (-20dB)</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {audioStats.decay_time_ms.toFixed(1)} ms
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="p-6 border border-dashed border-slate-200 rounded-md text-center text-xs text-slate-500">
                Impact audio modality is currently disabled. Enable it in the Workbench sidebar or record a drop sound above.
              </div>
            )}
          </div>

          {/* Vibration Column */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  02. Tray Piezo Vibration Trace
                </h2>
                <p className="text-xs text-slate-500">
                  {vibrationEnabled
                    ? `${vibrationSampleRateHz} Hz · ${vibrationSamples.length} samples`
                    : 'Omitted (null)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setVibJsonInput(
                    JSON.stringify(
                      { sample_rate_hz: vibrationSampleRateHz, samples: vibrationSamples },
                      null,
                      2,
                    ),
                  )
                }
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
              >
                Load Active Trace
              </button>
            </div>

            {vibrationEnabled ? (
              <>
                <WaveformChart
                  samples={vibrationSamples}
                  sampleRateHz={vibrationSampleRateHz}
                  title="1D Accelerometer / Piezo Impulse"
                  unit="g"
                  accentColor="#0284C7"
                />
                {vibStats && (
                  <>
                    <MfccBarChart
                      stats={vibStats}
                      title="Vibration MFCC Mean ± Std (C0–C12)"
                      accentColor="#0284C7"
                    />
                    <MelSpectrumChart
                      melBandsDb={vibStats.mel_band_energies_db}
                      title="Vibration Mel Band Profile"
                      accentColor="#0284C7"
                    />
                    <div className="grid grid-cols-4 gap-3 pt-2 border-t border-slate-100 text-xs font-mono tabular-nums">
                      <div>
                        <div className="text-slate-400">Centroid</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {vibStats.spectral_centroid_hz.toFixed(0)} Hz
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Peak Accel</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {vibStats.peak_amplitude.toFixed(3)} g
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Frames</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {vibStats.frame_count}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Decay (-20dB)</div>
                        <div className="text-slate-900 font-semibold mt-0.5">
                          {vibStats.decay_time_ms.toFixed(1)} ms
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="p-6 border border-dashed border-slate-200 rounded-md text-center text-xs text-slate-500">
                Vibration trace modality is currently disabled. Enable it in the Workbench sidebar or apply a custom JSON trace below.
              </div>
            )}

            {/* Custom Vibration Trace Editor */}
            <div className="pt-3 border-t border-slate-200">
              <div className="flex items-center justify-between mb-2">
                <label
                  htmlFor="vib-json-editor"
                  className="text-xs font-medium text-slate-700"
                >
                  Custom Vibration Trace JSON
                </label>
                <button
                  type="button"
                  onClick={handleApplyVibrationJson}
                  className="px-3 py-1 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap"
                >
                  Apply Trace
                </button>
              </div>
              <textarea
                id="vib-json-editor"
                value={vibJsonInput}
                onChange={(e) => setVibJsonInput(e.target.value)}
                rows={4}
                spellCheck={false}
                className="w-full font-mono text-xs bg-slate-50 border border-slate-200 rounded-md p-2.5 text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              {vibEditorErr && (
                <p className="text-xs text-rose-600 mt-1">{vibEditorErr}</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
