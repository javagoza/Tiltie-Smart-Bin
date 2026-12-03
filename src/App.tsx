import { useCallback, useEffect, useState } from 'react';
import { Play, Upload, Volume2, VolumeX } from 'lucide-react';
import { ApiContractView } from './components/ApiContractView';
import { DatasetView } from './components/DatasetView';
import { DropLogView } from './components/DropLogView';
import { HealthCheckBar } from './components/HealthCheckBar';
import { MfccBarChart, WaveformChart } from './components/SignalCharts';
import { SignalLabView } from './components/SignalLabView';
import { TopBar, type ActiveTab } from './components/TopBar';
import { TrayAndCompartmentStage } from './components/TrayAndCompartmentStage';
import type {
  AssignableLabel,
  ClassificationOutcome,
  ClassifyRequest,
  ClassifyResponse,
  DatasetStats,
  DropLogEntry,
  HealthCheckState,
  HealthEndpointResponse,
  LabeledSample,
  MfccSummary,
} from './shared/types';
import {
  type AcousticPresetId,
  compressImageToJpegBase64,
  decodeWavBase64Client,
  imageUrlToBase64,
  playWavBase64,
  synthesizeDropSignals,
} from './utils/audioWav';

type ModalityPreset = 'full' | 'image_only' | 'image_audio' | 'image_vib';

interface ReferenceTrayPreset {
  id: string;
  name: string;
  shortLabel: string;
  expectedOutcome: ClassificationOutcome;
  imageUrl: string;
  materialNote: string;
  defaultAcousticPreset: AcousticPresetId;
  conflictAcousticPreset?: AcousticPresetId;
}

const REFERENCE_TRAY_PRESETS: ReferenceTrayPreset[] = [
  {
    id: 'foil_wrapper',
    name: 'Crumpled Aluminum Foil Wrapper',
    shortLabel: 'Foil Wrapper',
    expectedOutcome: 'Packaging',
    imageUrl: '/src/assets/images/waste_foil_wrapper_1795195516334.jpg',
    materialNote: 'Light crumpled metallic film · crisp high-frequency transient',
    defaultAcousticPreset: 'foil_crinkle',
  },
  {
    id: 'sticky_note',
    name: 'Crumpled Office Sticky Note',
    shortLabel: 'Sticky Note',
    expectedOutcome: 'Paper',
    imageUrl: '/src/assets/images/waste_sticky_note_1795195516749.jpg',
    materialNote: 'Low-mass cellulose fiber · faint dry paper rustle',
    defaultAcousticPreset: 'paper_rustle',
  },
  {
    id: 'apple_core',
    name: 'Bitten Apple Core',
    shortLabel: 'Apple Core',
    expectedOutcome: 'Organic Waste',
    imageUrl: '/src/assets/images/waste_apple_core_1795195516897.jpg',
    materialNote: 'Dense moist organic matter · low-frequency damped thud',
    defaultAcousticPreset: 'organic_thud',
  },
  {
    id: 'dried_marker',
    name: 'Used Marker Pen & Clear Tape',
    shortLabel: 'Marker & Tape',
    expectedOutcome: 'General Waste',
    imageUrl: '/src/assets/images/waste_dried_marker_1795195516799.jpg',
    materialNote: 'Rigid hollow polymer + tape · sharp double-bounce clack',
    defaultAcousticPreset: 'rigid_plastic_clack',
  },
  {
    id: 'coffee_pod',
    name: 'Dented Espresso Coffee Pod',
    shortLabel: 'Coffee Pod',
    expectedOutcome: 'Packaging',
    imageUrl: '/src/assets/images/waste_coffee_pod_1795195515199.jpg',
    materialNote: 'Dark metallic/polymer capsule · supports conflict test mode',
    defaultAcousticPreset: 'metallic_pod_tap',
    conflictAcousticPreset: 'organic_thud',
  },
  {
    id: 'aa_battery',
    name: 'Used AA Alkaline Battery',
    shortLabel: 'AA Battery',
    expectedOutcome: 'Unsupported Waste',
    imageUrl: '/src/assets/images/waste_aa_battery_1795451066817.jpg',
    materialNote: 'Special e-waste / battery · must not enter compartments 1–4',
    defaultAcousticPreset: 'metallic_pod_tap',
  },
  {
    id: 'ambiguous_scrap',
    name: 'Indeterminate Wrapped Composite',
    shortLabel: 'Ambiguous Scrap',
    expectedOutcome: 'Unclassifiable',
    imageUrl: '/src/assets/images/waste_ambiguous_scrap_1795451066478.jpg',
    materialNote: 'Obscured composite scrap · triggers manual review if uncertain',
    defaultAcousticPreset: 'paper_rustle',
  },
];

const MODEL_OPTIONS = [
  { id: 'gemini-3.1-flash-lite', label: 'gemini-3.1-flash-lite (Lite)' },
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Flash)' },
];

const EMPTY_STATS: DatasetStats = {
  total_samples: 0,
  by_label: {
    Paper: 0,
    Packaging: 0,
    'Organic Waste': 0,
    'General Waste': 0,
    'Unsupported Waste': 0,
  },
  manual_unclassified_count: 0,
  user_correction_count: 0,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workbench');

  // Active tray image state (supports reference tray photos, local file upload, and live camera)
  const [selectedPreset, setSelectedPreset] = useState<ReferenceTrayPreset | null>(
    REFERENCE_TRAY_PRESETS[0],
  );
  const [customImageUrl, setCustomImageUrl] = useState<string | null>(null);
  const [customImageLabel, setCustomImageLabel] = useState<string>('');
  const [customImagePayload, setCustomImagePayload] = useState<{
    mime_type: 'image/jpeg' | 'image/png';
    data_base64: string;
  } | null>(null);

  // Sensor, threshold, grounding, and model controls
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [simulateConflict, setSimulateConflict] = useState(false);
  const [groundingEnabled, setGroundingEnabled] = useState(false);
  const [selectedModel, setSelectedModel] = useState('gemini-3.1-flash-lite');
  const [confidenceThreshold, setConfidenceThreshold] = useState(0.72);
  const [binId, setBinId] = useState('tiltie-office-3f-01');

  // Active signal buffers
  const initialSignals = synthesizeDropSignals(
    REFERENCE_TRAY_PRESETS[0].defaultAcousticPreset,
  );
  const [audioWavBase64, setAudioWavBase64] = useState<string | null>(
    initialSignals.audioWavBase64,
  );
  const [audioSamples, setAudioSamples] = useState<Float32Array>(
    initialSignals.audioSamples,
  );
  const [audioSampleRateHz, setAudioSampleRateHz] = useState<number>(
    initialSignals.audioSampleRateHz,
  );
  const [vibrationSamples, setVibrationSamples] = useState<number[]>(
    initialSignals.vibrationSamples,
  );
  const [vibrationSampleRateHz, setVibrationSampleRateHz] = useState<number>(
    initialSignals.vibrationSampleRateHz,
  );

  // Live MFCC preview, classification output, & persistent training dataset
  const [mfccPreview, setMfccPreview] = useState<MfccSummary | null>(null);
  const [isClassifying, setIsClassifying] = useState(false);
  const [isSavingLabel, setIsSavingLabel] = useState(false);
  const [manualConfirmationMsg, setManualConfirmationMsg] = useState<string | null>(
    null,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastRequest, setLastRequest] = useState<ClassifyRequest | null>(null);
  const [lastResponse, setLastResponse] = useState<ClassifyResponse | null>(null);
  const [lastImageSent, setLastImageSent] = useState<{
    mime_type: 'image/jpeg' | 'image/png';
    data_base64: string;
  } | null>(null);

  const [dropHistory, setDropHistory] = useState<DropLogEntry[]>([]);
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);
  const [labeledSamples, setLabeledSamples] = useState<LabeledSample[]>([]);
  const [datasetStats, setDatasetStats] = useState<DatasetStats>(EMPTY_STATS);
  const [systemInstruction, setSystemInstruction] = useState<string>('');
  const [health, setHealth] = useState<HealthCheckState>({
    status: 'starting',
    isChecking: true,
    latencyMs: null,
    lastCheckedAt: null,
    detail: 'Pinging /api/v1/health to verify server readiness...',
    geminiConfigured: null,
    uptimeSeconds: null,
  });

  const checkServerHealth = useCallback(async (): Promise<HealthCheckState> => {
    setHealth((prev) => ({ ...prev, isChecking: true }));
    const startedAt = performance.now();
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 4500);

    let nextState: HealthCheckState;
    try {
      const res = await fetch('/api/v1/health', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      const ct = res.headers.get('content-type') || '';
      const rawText = await res.text();
      const checkedAt = new Date().toISOString();

      const isWarmupHtml =
        rawText.includes('Starting Server') ||
        rawText.includes('Initializing dev bundler') ||
        ct.includes('text/html') ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504;

      if (isWarmupHtml) {
        nextState = {
          status: 'starting',
          isChecking: false,
          latencyMs,
          lastCheckedAt: checkedAt,
          detail: `Server is still starting up (HTTP ${res.status}). Waiting before running heavy classification.`,
          geminiConfigured: null,
          uptimeSeconds: null,
        };
      } else {
        let data: HealthEndpointResponse | null = null;
        try {
          data = JSON.parse(rawText) as HealthEndpointResponse;
        } catch {
          data = null;
        }

        if (!res.ok || !data || data.status !== 'ok') {
          nextState = {
            status: 'unavailable',
            isChecking: false,
            latencyMs,
            lastCheckedAt: checkedAt,
            detail: `Health endpoint returned HTTP ${res.status}. Classification is paused until the backend recovers.`,
            geminiConfigured: null,
            uptimeSeconds: null,
          };
        } else if (data.gemini_configured === false) {
          nextState = {
            status: 'unavailable',
            isChecking: false,
            latencyMs,
            lastCheckedAt: checkedAt,
            detail: 'Backend reachable, but GEMINI_API_KEY is not configured on the server.',
            geminiConfigured: false,
            uptimeSeconds: data.uptime_s ?? null,
          };
        } else {
          nextState = {
            status: 'ready',
            isChecking: false,
            latencyMs,
            lastCheckedAt: checkedAt,
            detail: `Backend and Gemini classifier ready (${data.labeled_samples_count ?? 0} labeled samples stored).`,
            geminiConfigured: true,
            uptimeSeconds: data.uptime_s ?? null,
          };
        }
      }
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      const isTimeout = err instanceof DOMException && err.name === 'AbortError';
      nextState = {
        status: 'unavailable',
        isChecking: false,
        latencyMs,
        lastCheckedAt: new Date().toISOString(),
        detail: isTimeout
          ? 'Health ping timed out after 4.5s. Server may be offline or overloaded.'
          : 'Unable to reach /api/v1/health. Check server connection.',
        geminiConfigured: null,
        uptimeSeconds: null,
      };
    } finally {
      window.clearTimeout(timeoutId);
    }

    setHealth(nextState);
    return nextState;
  }, []);

  const safeFetchJson = useCallback(async <T,>(url: string): Promise<T | null> => {
    try {
      const r = await fetch(url);
      if (!r.ok) return null;
      const ct = r.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return null;
      return (await r.json()) as T;
    } catch {
      return null;
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    const d = await safeFetchJson<{ items?: DropLogEntry[] }>('/api/v1/history');
    if (d && Array.isArray(d.items)) setDropHistory(d.items);
  }, [safeFetchJson]);

  const refreshSamples = useCallback(async () => {
    const d = await safeFetchJson<{
      samples?: LabeledSample[];
      stats?: DatasetStats;
    }>('/api/v1/samples');
    if (d) {
      if (Array.isArray(d.samples)) setLabeledSamples(d.samples);
      if (d.stats) setDatasetStats(d.stats);
    }
  }, [safeFetchJson]);

  useEffect(() => {
    void checkServerHealth();
    void safeFetchJson<{ system_instruction?: string }>('/api/v1/spec').then(
      (d) => {
        if (d?.system_instruction) setSystemInstruction(d.system_instruction);
      },
    );
    void refreshHistory();
    void refreshSamples();
  }, [checkServerHealth, refreshHistory, refreshSamples, safeFetchJson]);

  useEffect(() => {
    if (health.status !== 'starting' || health.isChecking) return;
    const timer = window.setTimeout(() => {
      void checkServerHealth();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [health.status, health.isChecking, checkServerHealth]);

  useEffect(() => {
    let cancelled = false;
    const runPreview = async () => {
      if (!audioEnabled && !vibrationEnabled) {
        setMfccPreview({
          acoustic_vibration_note:
            'Audio and vibration sensors omitted; baseline image-only mode active.',
        });
        return;
      }

      try {
        const res = await fetch('/api/v1/extract-mfcc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            impact_audio:
              audioEnabled && audioWavBase64
                ? {
                    mime_type: 'audio/wav',
                    sample_rate_hz: audioSampleRateHz,
                    data_base64: audioWavBase64,
                  }
                : null,
            vibration_trace: vibrationEnabled
              ? {
                  sample_rate_hz: vibrationSampleRateHz,
                  samples: vibrationSamples,
                }
              : null,
          }),
        });
        if (!res.ok) return;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('application/json')) return;
        const data = (await res.json()) as MfccSummary;
        if (!cancelled) {
          setMfccPreview(data);
        }
      } catch {
        // ignore transient preview error
      }
    };

    void runPreview();
    return () => {
      cancelled = true;
    };
  }, [
    audioEnabled,
    audioWavBase64,
    audioSampleRateHz,
    vibrationEnabled,
    vibrationSamples,
    vibrationSampleRateHz,
  ]);

  const applyAcousticPreset = useCallback((presetId: AcousticPresetId) => {
    const sig = synthesizeDropSignals(presetId);
    setAudioWavBase64(sig.audioWavBase64);
    setAudioSamples(sig.audioSamples);
    setAudioSampleRateHz(sig.audioSampleRateHz);
    setVibrationSamples(sig.vibrationSamples);
    setVibrationSampleRateHz(sig.vibrationSampleRateHz);
  }, []);

  const handleSelectPreset = (preset: ReferenceTrayPreset) => {
    setSelectedPreset(preset);
    setCustomImageUrl(null);
    setCustomImagePayload(null);
    setCustomImageLabel('');
    setSimulateConflict(false);
    setErrorMsg(null);
    setManualConfirmationMsg(null);
    applyAcousticPreset(preset.defaultAcousticPreset);
  };

  const handleToggleConflict = (nextConflict: boolean) => {
    setSimulateConflict(nextConflict);
    if (!selectedPreset) return;
    const acoustic =
      nextConflict && selectedPreset.conflictAcousticPreset
        ? selectedPreset.conflictAcousticPreset
        : selectedPreset.defaultAcousticPreset;
    applyAcousticPreset(acoustic);
  };

  const applyModalityPreset = (preset: ModalityPreset) => {
    if (preset === 'full') {
      setAudioEnabled(true);
      setVibrationEnabled(true);
    } else if (preset === 'image_only') {
      setAudioEnabled(false);
      setVibrationEnabled(false);
    } else if (preset === 'image_audio') {
      setAudioEnabled(true);
      setVibrationEnabled(false);
    } else {
      setAudioEnabled(false);
      setVibrationEnabled(true);
    }
  };

  const currentModalityPreset: ModalityPreset =
    audioEnabled && vibrationEnabled
      ? 'full'
      : audioEnabled && !vibrationEnabled
        ? 'image_audio'
        : !audioEnabled && vibrationEnabled
          ? 'image_vib'
          : 'image_only';

  const handleUploadImage = async (file: File) => {
    setErrorMsg(null);
    setManualConfirmationMsg(null);
    const compressed = await compressImageToJpegBase64(file, 512, 0.72);
    setSelectedPreset(null);
    setCustomImageUrl(compressed.dataUrl);
    setCustomImageLabel(`Uploaded · ${file.name} (${compressed.approxKb} KB)`);
    setCustomImagePayload({
      mime_type: compressed.mime_type,
      data_base64: compressed.data_base64,
    });
  };

  const handleCaptureWebcam = (dataUrl: string) => {
    setErrorMsg(null);
    setManualConfirmationMsg(null);
    const base64 = dataUrl.split(',')[1] || '';
    const approxKb = Math.max(1, Math.round((base64.length * 0.75) / 1024));
    setSelectedPreset(null);
    setCustomImageUrl(dataUrl);
    setCustomImageLabel(`Live Tray Camera (${approxKb} KB)`);
    setCustomImagePayload({ mime_type: 'image/jpeg', data_base64: base64 });
  };

  const handleClassify = async () => {
    setErrorMsg(null);
    setManualConfirmationMsg(null);

    if (!customImagePayload && !selectedPreset) {
      setErrorMsg('Please upload or capture a tray photo before classifying.');
      return;
    }

    setIsClassifying(true);
    try {
      // Pre-flight lightweight health check before sending heavy multimodal payload
      let preflight = await checkServerHealth();
      if (preflight.status === 'starting') {
        for (let retry = 0; retry < 3 && preflight.status === 'starting'; retry++) {
          await new Promise((r) => setTimeout(r, 1500));
          preflight = await checkServerHealth();
        }
      }

      if (preflight.status === 'starting') {
        throw new Error(
          'Server is still starting up (Health Check: Yellow). Heavy classification skipped — retry once the status dot turns green.',
        );
      }
      if (preflight.status === 'unavailable') {
        throw new Error(
          `Server Health Check failed (Red): ${preflight.detail}`,
        );
      }

      const imgPayload =
        customImagePayload ??
        (await imageUrlToBase64(selectedPreset!.imageUrl));
      setLastImageSent(imgPayload);

      const requestBody: ClassifyRequest = {
        request_id: `req_${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`,
        bin_id: binId.trim() || 'tiltie-office-3f-01',
        image: imgPayload,
        impact_audio:
          audioEnabled && audioWavBase64
            ? {
                mime_type: 'audio/wav',
                sample_rate_hz: audioSampleRateHz,
                data_base64: audioWavBase64,
              }
            : null,
        vibration_trace: vibrationEnabled
          ? {
              sample_rate_hz: vibrationSampleRateHz,
              samples: vibrationSamples,
            }
          : null,
        options: {
          model: selectedModel,
          include_mfcc_features: true,
          confidence_threshold: confidenceThreshold,
          enable_grounding: groundingEnabled,
        },
      };

      setLastRequest(requestBody);

      let res: Response | null = null;
      let rawText = '';
      let payload: (ClassifyResponse & { error?: string }) | null = null;

      for (let attempt = 1; attempt <= 10; attempt++) {
        res = await fetch('/api/v1/classify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-tiltie-source': 'workbench',
          },
          body: JSON.stringify(requestBody),
        });

        rawText = await res.text();
        try {
          payload = JSON.parse(rawText) as ClassifyResponse & { error?: string };
          break;
        } catch {
          const isWarmingUp =
            rawText.includes('Starting Server') ||
            (res.status === 200 &&
              (res.headers.get('content-type') || '').includes('text/html'));
          if (isWarmingUp && attempt < 10) {
            await new Promise((r) => setTimeout(r, 1500));
            continue;
          }
          const ct = res.headers.get('content-type') || 'unknown';
          const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
          const snippet = titleMatch
            ? `page title "${titleMatch[1].trim()}"`
            : rawText.replace(/\s+/g, ' ').slice(0, 120);
          throw new Error(
            `HTTP ${res.status} (${ct}) from ${res.url || '/api/v1/classify'}: expected JSON, got ${snippet}. If the preview session expired, reload the page.`,
          );
        }
      }

      if (!res || !res.ok) {
        throw new Error(
          payload?.error || `HTTP ${res?.status ?? 500} classification error`,
        );
      }

      if (!payload) {
        throw new Error('Empty classification response received.');
      }

      setLastResponse(payload);
      if (payload.mfcc_summary) {
        setMfccPreview(payload.mfcc_summary);
      }
      await refreshHistory();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unexpected classification error',
      );
    } finally {
      setIsClassifying(false);
    }
  };

  const handleSubmitManualLabel = async ({
    assignedLabel,
    itemName,
    userNote,
    source,
  }: {
    assignedLabel: AssignableLabel;
    itemName: string;
    userNote: string;
    source: 'manual_unclassified' | 'user_correction';
  }) => {
    if (!lastResponse) return;
    setErrorMsg(null);
    setIsSavingLabel(true);
    try {
      const img =
        lastImageSent ??
        customImagePayload ??
        (selectedPreset ? await imageUrlToBase64(selectedPreset.imageUrl) : null);

      if (!img) {
        throw new Error('No tray image available to store with the label.');
      }

      const res = await fetch('/api/v1/samples', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: lastResponse.request_id,
          bin_id: lastResponse.bin_id,
          source,
          original_outcome: lastResponse.compartment,
          original_confidence: lastResponse.confidence,
          assigned_label: assignedLabel,
          item_name: itemName,
          user_note: userNote,
          image: img,
          modalities_used: lastResponse.modalities_used,
          mfcc_summary: lastResponse.mfcc_summary,
        }),
      });

      const data = (await res.json()) as {
        message?: string;
        stats?: DatasetStats;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save manual classification');
      }

      setLastResponse({
        ...lastResponse,
        identified_item: itemName,
        compartment: assignedLabel,
        action:
          assignedLabel === 'Unsupported Waste'
            ? 'REMOVE_ITEM'
            : 'ACTUATE_COMPARTMENT',
        requires_manual_classification: false,
        reasoning: `Manual operator label: ${assignedLabel}`.slice(0, 60),
        lcd_display: [
          `${assignedLabel.slice(0, 14).padEnd(15, ' ')} MANU`,
          'Manual operator',
          `label: ${assignedLabel}`.slice(0, 20).padEnd(20, ' '),
          'Saved to dataset.'.padEnd(20, ' '),
        ],
        disposal_instruction:
          assignedLabel === 'Unsupported Waste'
            ? `Manual label recorded: Unsupported Waste. Please remove "${itemName}" from the tray and deposit it at an appropriate recycling or special waste point.`
            : undefined,
      });
      setManualConfirmationMsg(
        data.message ||
          `Manual classification recorded as "${assignedLabel}" and stored for model retraining.`,
      );

      await Promise.all([refreshSamples(), refreshHistory()]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to save manual label.',
      );
    } finally {
      setIsSavingLabel(false);
    }
  };

  const handleDeleteSample = async (id: string) => {
    const res = await fetch(`/api/v1/samples/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      await refreshSamples();
    }
  };

  const handleClearHistory = async () => {
    await fetch('/api/v1/history/clear', { method: 'POST' });
    setDropHistory([]);
  };

  const handleSelectHistoryEntry = async (
    entry: DropLogEntry,
    targetTab: 'workbench' | 'signal-lab' = 'workbench',
  ) => {
    setErrorMsg(null);
    setLoadingHistoryId(entry.request_id);

    let fullEntry: DropLogEntry = entry;
    try {
      const detail = await safeFetchJson<{ item?: DropLogEntry }>(
        `/api/v1/history/${encodeURIComponent(entry.request_id)}`,
      );
      if (detail?.item) {
        fullEntry = detail.item;
      }
    } finally {
      setLoadingHistoryId(null);
    }

    setLastResponse(fullEntry);
    setManualConfirmationMsg(
      fullEntry.manual_label
        ? `Previously labeled manually as "${fullEntry.manual_label}".`
        : null,
    );
    setBinId(fullEntry.bin_id || 'tiltie-office-3f-01');
    if (fullEntry.model_used) setSelectedModel(fullEntry.model_used);
    if (typeof fullEntry.confidence_threshold === 'number') {
      setConfidenceThreshold(fullEntry.confidence_threshold);
    }
    if (fullEntry.mfcc_summary) {
      setMfccPreview(fullEntry.mfcc_summary);
    }

    const reqPayload = fullEntry.request_payload;
    if (reqPayload) {
      setLastRequest(reqPayload);

      if (reqPayload.options?.enable_grounding !== undefined) {
        setGroundingEnabled(Boolean(reqPayload.options.enable_grounding));
      }

      if (reqPayload.image?.data_base64) {
        const cleanImgB64 = reqPayload.image.data_base64
          .replace(/^data:image\/[a-zA-Z+]+;base64,/, '')
          .trim();
        const mimeType =
          reqPayload.image.mime_type === 'image/png' ? 'image/png' : 'image/jpeg';
        const approxKb = Math.max(1, Math.round((cleanImgB64.length * 0.75) / 1024));
        const normalizedImage = {
          mime_type: mimeType,
          data_base64: cleanImgB64,
        } as const;
        setSelectedPreset(null);
        setSimulateConflict(false);
        setCustomImagePayload(normalizedImage);
        setLastImageSent(normalizedImage);
        setCustomImageUrl(`data:${mimeType};base64,${cleanImgB64}`);
        setCustomImageLabel(
          `Logged Drop (${fullEntry.source.toUpperCase()}) · ${fullEntry.request_id} (${approxKb} KB)`,
        );
      }

      if (reqPayload.impact_audio?.data_base64) {
        try {
          const decoded = decodeWavBase64Client(reqPayload.impact_audio.data_base64);
          setAudioEnabled(true);
          setAudioWavBase64(reqPayload.impact_audio.data_base64);
          setAudioSamples(decoded.samples);
          setAudioSampleRateHz(
            reqPayload.impact_audio.sample_rate_hz || decoded.sampleRate || 16000,
          );
        } catch {
          setAudioEnabled(false);
          setAudioWavBase64(null);
          setAudioSamples(new Float32Array(0));
        }
      } else {
        setAudioEnabled(false);
        setAudioWavBase64(null);
        setAudioSamples(new Float32Array(0));
      }

      if (
        reqPayload.vibration_trace &&
        Array.isArray(reqPayload.vibration_trace.samples) &&
        reqPayload.vibration_trace.samples.length > 0
      ) {
        setVibrationEnabled(true);
        setVibrationSamples(reqPayload.vibration_trace.samples);
        setVibrationSampleRateHz(reqPayload.vibration_trace.sample_rate_hz || 1000);
      } else {
        setVibrationEnabled(false);
        setVibrationSamples([]);
      }
    } else {
      // Legacy log entries saved before raw payload archiving
      setSelectedPreset(null);
      setCustomImageUrl(null);
      setCustomImagePayload(null);
      setLastImageSent(null);
      setCustomImageLabel(
        `Logged Drop · ${fullEntry.request_id} (image/raw signals not stored for older entry)`,
      );
      setAudioEnabled(Boolean(fullEntry.mfcc_summary?.audio_features));
      setAudioWavBase64(null);
      setAudioSamples(new Float32Array(0));
      setVibrationEnabled(Boolean(fullEntry.mfcc_summary?.vibration_features));
      setVibrationSamples([]);
    }

    setActiveTab(targetTab);
  };

  const activeImageUrl = customImageUrl ?? selectedPreset?.imageUrl ?? '';
  const activeImageLabel = customImageUrl
    ? customImageLabel
    : selectedPreset
      ? `${selectedPreset.name} · ${selectedPreset.materialNote}`
      : 'No tray photo selected';

  const activeSummary = lastResponse?.mfcc_summary ?? mfccPreview;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onClassify={() => void handleClassify()}
        isClassifying={isClassifying}
      />

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-6 py-6">
        <HealthCheckBar
          health={health}
          onRunHealthCheck={() => void checkServerHealth()}
        />
        {activeTab === 'workbench' && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left Control & Parameter Column */}
            <aside className="xl:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h1 className="text-base font-semibold text-slate-900">
                    Smart Bin Drop Simulator
                  </h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Configure tray image, MFCC sensors, and confidence threshold.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('training-dataset')}
                  className="text-xs font-mono tabular-nums text-emerald-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {datasetStats.total_samples} stored
                </button>
              </div>

              {/* Reference Tray Inputs or Custom Upload */}
              <div className="border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between mb-2.5">
                  <span className="text-xs font-medium text-slate-700">
                    01. Tray Test Inputs
                  </span>
                  <label className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    <span>Upload Image</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadImage(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                <div className="space-y-1.5">
                  {REFERENCE_TRAY_PRESETS.map((spec) => {
                    const isSelected =
                      !customImageUrl && selectedPreset?.id === spec.id;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => handleSelectPreset(spec)}
                        className={`w-full text-left px-3 py-2 rounded-md border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                          isSelected
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">
                            {spec.shortLabel}
                          </div>
                          <div
                            className={`text-xs truncate ${
                              isSelected ? 'text-slate-300' : 'text-slate-500'
                            }`}
                          >
                            Expected: {spec.expectedOutcome}
                          </div>
                        </div>
                        <img
                          src={spec.imageUrl}
                          alt={spec.shortLabel}
                          referrerPolicy="no-referrer"
                          className="w-10 h-8 rounded object-cover shrink-0 border border-slate-300/40"
                        />
                      </button>
                    );
                  })}
                </div>

                {selectedPreset?.conflictAcousticPreset && !customImageUrl && (
                  <div className="mt-3 p-3 rounded-md bg-amber-50 border border-amber-200">
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={simulateConflict}
                        onChange={(e) => handleToggleConflict(e.target.checked)}
                        className="mt-0.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                      />
                      <span className="text-xs text-amber-900">
                        <span className="font-semibold block">
                          Inject Sensor Conflict (Organic Thud)
                        </span>
                        Pair visual coffee pod with damp low-frequency thud MFCC to test conflict flagging.
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {/* Modality Graceful Degradation Matrix */}
              <div className="border-t border-slate-200 pt-4">
                <div className="text-xs font-medium text-slate-700 mb-2">
                  02. Sensor Modality Configuration
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg mb-3">
                  {(
                    [
                      { id: 'full', label: 'All 3 Modalities' },
                      { id: 'image_only', label: 'Image Only' },
                      { id: 'image_audio', label: 'Image + Audio' },
                      { id: 'image_vib', label: 'Image + Vib' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyModalityPreset(opt.id)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        currentModalityPreset === opt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between py-1">
                    <span className="text-slate-700 font-medium">Tray Image</span>
                    <span className="font-mono text-emerald-700">Required</span>
                  </div>
                  <label className="flex items-center justify-between py-1 cursor-pointer">
                    <span className="text-slate-700 font-medium">
                      Impact Sound (WAV MFCC)
                    </span>
                    <input
                      type="checkbox"
                      checked={audioEnabled}
                      onChange={(e) => setAudioEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                  </label>
                  <label className="flex items-center justify-between py-1 cursor-pointer">
                    <span className="text-slate-700 font-medium">
                      Vibration Trace (Piezo MFCC)
                    </span>
                    <input
                      type="checkbox"
                      checked={vibrationEnabled}
                      onChange={(e) => setVibrationEnabled(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                    />
                  </label>
                </div>
              </div>

              {/* Model, Confidence Threshold & Controller Options */}
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div>
                  <label
                    htmlFor="model-select"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    03. Inference Model & Threshold
                  </label>
                  <select
                    id="model-select"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    {MODEL_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label
                      htmlFor="threshold-slider"
                      className="font-medium text-slate-700"
                    >
                      Confidence Threshold
                    </label>
                    <span className="font-mono tabular-nums text-slate-800">
                      {(confidenceThreshold * 100).toFixed(0)}%
                    </span>
                  </div>
                  <input
                    id="threshold-slider"
                    type="range"
                    min={0.5}
                    max={0.95}
                    step={0.01}
                    value={confidenceThreshold}
                    onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
                    className="w-full accent-emerald-700 cursor-pointer"
                  />
                  <p className="text-xs text-slate-500 mt-0.5">
                    Predictions below this threshold trigger Unclassifiable manual review.
                  </p>
                </div>

                <div className="pt-1">
                  <label className="flex items-start justify-between gap-3 cursor-pointer">
                    <div>
                      <span className="block text-xs font-medium text-slate-700">
                        Enable Grounding (Site Labels)
                      </span>
                      <span className="block text-xs text-slate-500 mt-0.5">
                        Off by default to minimize tokens. Enable to include up to 5 stored labels ({datasetStats.total_samples} available).
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={groundingEnabled}
                      onChange={(e) => setGroundingEnabled(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 shrink-0"
                    />
                  </label>
                </div>

                <div>
                  <label
                    htmlFor="bin-id-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Bin Controller ID
                  </label>
                  <input
                    id="bin-id-input"
                    type="text"
                    value={binId}
                    onChange={(e) => setBinId(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>

              {/* Primary Trigger & Pre-flight Readiness */}
              <div className="border-t border-slate-200 pt-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 text-slate-600">
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        health.isChecking || health.status === 'starting'
                          ? 'bg-amber-500'
                          : health.status === 'ready'
                            ? 'bg-emerald-600'
                            : 'bg-rose-600'
                      }`}
                    />
                    <span>
                      {health.isChecking
                        ? 'Checking server...'
                        : health.status === 'ready'
                          ? 'Pre-flight Ready'
                          : health.status === 'starting'
                            ? 'Server Starting Up'
                            : 'Server Unavailable'}
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-slate-500">
                    {health.latencyMs !== null ? `${health.latencyMs} ms` : '—'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleClassify()}
                  disabled={isClassifying}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 rounded-md transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {isClassifying
                    ? health.isChecking
                      ? 'Checking Server Health...'
                      : 'Running Classification...'
                    : 'Run Classification'}
                </button>
              </div>
            </aside>

            {/* Right Main Viewport */}
            <div className="xl:col-span-8 space-y-6">
              <TrayAndCompartmentStage
                imageUrl={activeImageUrl}
                imageLabel={activeImageLabel}
                result={lastResponse}
                manualConfirmationMsg={manualConfirmationMsg}
                isClassifying={isClassifying}
                isSavingLabel={isSavingLabel}
                errorMsg={errorMsg}
                onUploadImage={(file) => void handleUploadImage(file)}
                onCaptureWebcam={handleCaptureWebcam}
                onSubmitManualLabel={(p) => void handleSubmitManualLabel(p)}
              />

              {/* Lower MFCC & Signal Telemetry Strip */}
              <div className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Impact Acoustic & Vibration MFCC Strip
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {activeSummary?.acoustic_vibration_note ||
                        'Computing MFCC summary descriptors...'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={!audioEnabled || !audioWavBase64}
                      onClick={() => audioWavBase64 && void playWavBase64(audioWavBase64)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-40 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      {audioEnabled ? (
                        <Volume2 className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      <Play className="w-3 h-3" />
                      Audition Impact
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('signal-lab')}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      Open Signal Lab
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4">
                  <div className="space-y-3">
                    {audioEnabled ? (
                      <>
                        <WaveformChart
                          samples={audioSamples}
                          sampleRateHz={audioSampleRateHz}
                          title="Impact Audio Waveform"
                          unit="norm"
                          accentColor="#059669"
                          height={96}
                        />
                        {activeSummary?.audio_features && (
                          <MfccBarChart
                            stats={activeSummary.audio_features}
                            title="Audio MFCC Vector (C0–C12)"
                            accentColor="#059669"
                          />
                        )}
                      </>
                    ) : (
                      <div className="h-full min-h-40 flex items-center justify-center p-4 border border-dashed border-slate-200 rounded-md text-xs text-slate-500 text-center">
                        Impact audio omitted (null) · Graceful degradation active
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    {vibrationEnabled ? (
                      <>
                        <WaveformChart
                          samples={vibrationSamples}
                          sampleRateHz={vibrationSampleRateHz}
                          title="Tray Vibration Trace"
                          unit="g"
                          accentColor="#0284C7"
                          height={96}
                        />
                        {activeSummary?.vibration_features && (
                          <MfccBarChart
                            stats={activeSummary.vibration_features}
                            title="Vibration MFCC Vector (C0–C12)"
                            accentColor="#0284C7"
                          />
                        )}
                      </>
                    ) : (
                      <div className="h-full min-h-40 flex items-center justify-center p-4 border border-dashed border-slate-200 rounded-md text-xs text-slate-500 text-center">
                        Vibration trace omitted (null) · Graceful degradation active
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'signal-lab' && (
          <SignalLabView
            audioEnabled={audioEnabled}
            vibrationEnabled={vibrationEnabled}
            audioWavBase64={audioWavBase64}
            audioSamples={audioSamples}
            audioSampleRateHz={audioSampleRateHz}
            vibrationSamples={vibrationSamples}
            vibrationSampleRateHz={vibrationSampleRateHz}
            mfccSummary={activeSummary ?? null}
            onUpdateAudio={(wavB64, samples, sr) => {
              setAudioWavBase64(wavB64);
              setAudioSamples(samples);
              setAudioSampleRateHz(sr);
              setLastResponse((prev) =>
                prev ? { ...prev, mfcc_summary: undefined } : prev,
              );
            }}
            onUpdateVibration={(samples, sr) => {
              setVibrationSamples(samples);
              setVibrationSampleRateHz(sr);
              setLastResponse((prev) =>
                prev ? { ...prev, mfcc_summary: undefined } : prev,
              );
            }}
            onToggleAudio={setAudioEnabled}
            onToggleVibration={setVibrationEnabled}
          />
        )}

        {activeTab === 'training-dataset' && (
          <DatasetView
            samples={labeledSamples}
            stats={datasetStats}
            onDeleteSample={(id) => void handleDeleteSample(id)}
          />
        )}

        {activeTab === 'api-contract' && (
          <ApiContractView
            lastRequest={lastRequest}
            lastResponse={lastResponse}
            systemInstruction={systemInstruction}
          />
        )}

        {activeTab === 'drop-log' && (
          <DropLogView
            entries={dropHistory}
            loadingRequestId={loadingHistoryId}
            onClearHistory={() => void handleClearHistory()}
            onSelectEntry={(entry, targetTab) =>
              void handleSelectHistoryEntry(entry, targetTab)
            }
          />
        )}
      </main>
    </div>
  );
}
