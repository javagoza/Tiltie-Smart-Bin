export type Compartment =
  | 'Paper'
  | 'General Waste'
  | 'Packaging'
  | 'Organic Waste';

export type AssignableLabel = Compartment | 'Unsupported Waste';

export type ClassificationOutcome = AssignableLabel | 'Unclassifiable';

export type DispositionAction =
  | 'ACTUATE_COMPARTMENT'
  | 'MANUAL_CLASSIFICATION_REQUIRED'
  | 'REMOVE_ITEM';

export type ModalityId = 'image' | 'impact_audio_mfcc' | 'vibration_mfcc';

export interface ClassifyImageInput {
  mime_type: 'image/jpeg' | 'image/png';
  data_base64: string;
}

export interface ClassifyAudioInput {
  mime_type: string;
  sample_rate_hz: number;
  data_base64: string | null;
}

export interface ClassifyVibrationInput {
  sample_rate_hz: number;
  samples: number[];
}

export interface ClassifyOptions {
  model?: string;
  include_mfcc_features?: boolean;
  confidence_threshold?: number;
  enable_grounding?: boolean;
}

export interface ClassifyRequest {
  request_id?: string;
  bin_id?: string;
  image: ClassifyImageInput;
  impact_audio?: ClassifyAudioInput | null;
  vibration_trace?: ClassifyVibrationInput | null;
  options?: ClassifyOptions;
}

export interface MfccDetailedStats {
  sample_rate_hz: number;
  duration_ms: number;
  frame_count: number;
  mfcc_mean: number[];
  mfcc_std: number[];
  delta_mean: number[];
  spectral_centroid_hz: number;
  rms_energy: number;
  peak_amplitude: number;
  zero_crossing_rate: number;
  decay_time_ms: number;
  mel_band_energies_db: number[];
  envelope_points: number[];
}

export interface MfccSummary {
  audio_mfcc_coeffs?: number[];
  vibration_mfcc_coeffs?: number[];
  audio_features?: MfccDetailedStats;
  vibration_features?: MfccDetailedStats;
  acoustic_vibration_note: string;
}

export interface ClassifyResponse {
  request_id: string;
  bin_id: string;
  model_used: string;
  latency_ms: number;
  identified_item: string;
  compartment: ClassificationOutcome;
  action: DispositionAction;
  requires_manual_classification: boolean;
  suggested_compartment?: AssignableLabel;
  disposal_instruction?: string;
  confidence: number;
  confidence_threshold: number;
  modalities_used: ModalityId[];
  mfcc_summary?: MfccSummary;
  reasoning: string;
  lcd_display?: [string, string, string, string];
  conflict_detected: boolean;
  grounding_samples_used: number;
}

export interface DropLogEntry extends ClassifyResponse {
  timestamp: string;
  source: 'workbench' | 'api';
  manual_label?: AssignableLabel;
  manual_labeled_at?: string;
  sample_id?: string;
  has_stored_payload?: boolean;
  request_payload?: ClassifyRequest;
}

export interface LabeledSample {
  id: string;
  request_id: string;
  bin_id: string;
  created_at: string;
  source: 'manual_unclassified' | 'user_correction';
  original_outcome: ClassificationOutcome;
  original_confidence: number;
  assigned_label: AssignableLabel;
  item_name: string;
  user_note: string;
  image_mime_type: 'image/jpeg' | 'image/png';
  image_base64: string;
  modalities_used: ModalityId[];
  mfcc_summary?: MfccSummary;
}

export interface DatasetStats {
  total_samples: number;
  by_label: Record<AssignableLabel, number>;
  manual_unclassified_count: number;
  user_correction_count: number;
}

export interface SaveSampleRequest {
  request_id: string;
  bin_id?: string;
  source: 'manual_unclassified' | 'user_correction';
  original_outcome: ClassificationOutcome;
  original_confidence: number;
  assigned_label: AssignableLabel;
  item_name: string;
  user_note?: string;
  image: ClassifyImageInput;
  modalities_used: ModalityId[];
  mfcc_summary?: MfccSummary;
}

export type HealthStatus = 'ready' | 'starting' | 'unavailable';

export interface HealthEndpointResponse {
  status: string;
  ready?: boolean;
  service?: string;
  timestamp?: string;
  uptime_s?: number;
  labeled_samples_count?: number;
  gemini_configured?: boolean;
}

export interface HealthCheckState {
  status: HealthStatus;
  isChecking: boolean;
  latencyMs: number | null;
  lastCheckedAt: string | null;
  detail: string;
  geminiConfigured: boolean | null;
  uptimeSeconds: number | null;
}

