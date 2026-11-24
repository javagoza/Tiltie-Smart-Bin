import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AssignableLabel,
  ClassificationOutcome,
  ClassifyRequest,
  ClassifyResponse,
  DispositionAction,
  MfccDetailedStats,
  MfccSummary,
  ModalityId,
} from '../shared/types.ts';
import { getRecentGroundingExamples } from './db.ts';
import {
  decodeWavBase64,
  describePhysicalSignal,
  extractMfccFeatures,
  SignalValidationError,
} from './mfcc.ts';

export const DEFAULT_CONFIDENCE_THRESHOLD = 0.72;

export const SYSTEM_INSTRUCTION = `You classify small office waste items on a smart bin tray into one of six outcomes:
Compartments 1-4:
- "Paper" (Compartment 01): Clean paper, sticky notes, cardboard, non-foil envelopes.
- "Packaging" (Compartment 02): Plastic wrappers, snack pouches, caps, cans, blister packs, foil, coffee pods.
- "Organic Waste" (Compartment 03): Apple cores, peels, coffee grounds/filters, tea bags, food scraps, soiled napkins.
- "General Waste" (Compartment 04): Pens/markers, tape, broken plastics, non-food tissues, mixed non-recyclables.
Exceptions:
- "Unsupported Waste": Glass, batteries, e-waste, bulbs, sharps, hazardous items. Provide a brief "disposal_instruction" telling the user to remove it.
- "Unclassifiable": Unrecognizable or ambiguous items; return confidence < 0.70 rather than guessing.

Rules:
- Use only provided modalities (image plus optional MFCC summaries). Flag "conflict_detected": true if image and MFCC cues disagree.
- Extended thinking is off. Output "reasoning" in plain ASCII International English, NO newlines, STRICTLY <= 60 characters total so it fits 3 lines x 20 chars on a 4x20 hardware LCD.`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    identified_item: { type: Type.STRING },
    compartment: {
      type: Type.STRING,
      enum: [
        'Paper',
        'General Waste',
        'Packaging',
        'Organic Waste',
        'Unsupported Waste',
        'Unclassifiable',
      ],
    },
    confidence: { type: Type.NUMBER },
    modalities_used: {
      type: Type.ARRAY,
      items: {
        type: Type.STRING,
        enum: ['image', 'impact_audio_mfcc', 'vibration_mfcc'],
      },
    },
    disposal_instruction: { type: Type.STRING },
    reasoning: { type: Type.STRING },
    conflict_detected: { type: Type.BOOLEAN },
  },
  required: [
    'identified_item',
    'compartment',
    'confidence',
    'modalities_used',
    'disposal_instruction',
    'reasoning',
    'conflict_detected',
  ],
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new SignalValidationError(
      'GEMINI_API_KEY is not configured on the server.',
      502,
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function resolveModelName(requestedModel?: string): string {
  const raw = (requestedModel || '').trim();
  if (!raw || raw === 'gemini-2.5-flash-lite') return 'gemini-3.1-flash-lite';
  if (raw === 'gemini-2.5-flash') return 'gemini-4-hydrogen';
  return raw;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function wrapTextToLcdRows(
  text: string,
  rows = 3,
  cols = 20,
): string[] {
  const clean = text.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return Array.from({ length: rows }, () => ''.padEnd(cols, ' '));
  }

  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    let word = words[i];
    while (word.length > cols) {
      if (current) {
        lines.push(current);
        current = '';
        if (lines.length >= rows) break;
      }
      lines.push(word.slice(0, cols));
      word = word.slice(cols);
      if (lines.length >= rows) break;
    }
    if (lines.length >= rows) break;

    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= cols) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= rows) break;
    }
  }

  if (current && lines.length < rows) {
    lines.push(current);
  }

  // If words remained after hitting max rows, ensure last row fits cleanly
  if (lines.length > rows) {
    lines.length = rows;
  }

  while (lines.length < rows) {
    lines.push('');
  }

  return lines.slice(0, rows).map((line) => line.slice(0, cols).padEnd(cols, ' '));
}

export function buildLcdDisplay(
  outcome: ClassificationOutcome,
  confidence: number,
  reasoningText: string,
): { lcd_display: [string, string, string, string]; compactReasoning: string } {
  const pctStr = `${Math.round(confidence * 100)}%`;
  const headerTag: Record<ClassificationOutcome, string> = {
    Paper: 'C01:Paper',
    Packaging: 'C02:Packaging',
    'Organic Waste': 'C03:Organic',
    'General Waste': 'C04:General',
    'Unsupported Waste': 'REMOVE:Unsup',
    Unclassifiable: 'MANUAL:Review',
  };
  const left = headerTag[outcome] || 'TILTIE';
  const spaces = Math.max(1, 20 - left.length - pctStr.length);
  const row1 = `${left}${' '.repeat(spaces)}${pctStr}`.slice(0, 20).padEnd(20, ' ');

  const [row2, row3, row4] = wrapTextToLcdRows(reasoningText, 3, 20);
  const compactReasoning = [row2, row3, row4]
    .map((r) => r.trim())
    .filter(Boolean)
    .join(' ');

  return {
    lcd_display: [row1, row2, row3, row4],
    compactReasoning,
  };
}

export function validateClassifyRequest(body: unknown): ClassifyRequest {
  if (!body || typeof body !== 'object') {
    throw new SignalValidationError('Request body must be a JSON object.', 400);
  }

  const req = body as Record<string, unknown>;

  if (!req.image || typeof req.image !== 'object') {
    throw new SignalValidationError('Missing required "image" object.', 400);
  }

  const img = req.image as Record<string, unknown>;
  if (img.mime_type !== 'image/jpeg' && img.mime_type !== 'image/png') {
    throw new SignalValidationError(
      `Unsupported image.mime_type "${String(img.mime_type)}". Allowed values: "image/jpeg", "image/png".`,
      422,
    );
  }

  if (typeof img.data_base64 !== 'string' || img.data_base64.trim().length === 0) {
    throw new SignalValidationError('image.data_base64 must be a non-empty base64 string.', 400);
  }

  const cleanImageB64 = img.data_base64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();
  const base64Regex = /^[A-Za-z0-9+/]+={0,2}$/;
  if (!base64Regex.test(cleanImageB64) || cleanImageB64.length < 16) {
    throw new SignalValidationError('image.data_base64 is not valid base64 image data.', 400);
  }

  let normalizedAudio: ClassifyRequest['impact_audio'] = null;
  if (req.impact_audio !== undefined && req.impact_audio !== null) {
    if (typeof req.impact_audio !== 'object') {
      throw new SignalValidationError('impact_audio must be an object or null.', 400);
    }
    const audio = req.impact_audio as Record<string, unknown>;
    if (audio.data_base64 !== null && audio.data_base64 !== undefined) {
      if (typeof audio.data_base64 !== 'string' || audio.data_base64.trim().length === 0) {
        throw new SignalValidationError(
          'impact_audio.data_base64 must be a non-empty string when provided.',
          422,
        );
      }
      const mime = String(audio.mime_type || '');
      if (mime !== 'audio/wav' && mime !== 'audio/x-wav' && mime !== 'audio/wave') {
        throw new SignalValidationError(
          `Unsupported impact_audio.mime_type "${mime}". Expected "audio/wav".`,
          422,
        );
      }
      const sr = Number(audio.sample_rate_hz);
      if (!Number.isFinite(sr) || sr <= 0) {
        throw new SignalValidationError(
          'impact_audio.sample_rate_hz must be a positive number.',
          400,
        );
      }
      normalizedAudio = {
        mime_type: mime,
        sample_rate_hz: sr,
        data_base64: audio.data_base64,
      };
    }
  }

  let normalizedVibration: ClassifyRequest['vibration_trace'] = null;
  if (req.vibration_trace !== undefined && req.vibration_trace !== null) {
    if (typeof req.vibration_trace !== 'object') {
      throw new SignalValidationError('vibration_trace must be an object or null.', 400);
    }
    const vib = req.vibration_trace as Record<string, unknown>;
    const sr = Number(vib.sample_rate_hz);
    if (!Number.isFinite(sr) || sr <= 0) {
      throw new SignalValidationError(
        'vibration_trace.sample_rate_hz must be a positive number.',
        400,
      );
    }
    if (!Array.isArray(vib.samples)) {
      throw new SignalValidationError('vibration_trace.samples must be an array of numbers.', 400);
    }
    if (vib.samples.length === 0) {
      throw new SignalValidationError('vibration_trace.samples cannot be empty when provided.', 422);
    }
    const numericSamples: number[] = [];
    for (let i = 0; i < vib.samples.length; i++) {
      const val = Number(vib.samples[i]);
      if (!Number.isFinite(val)) {
        throw new SignalValidationError(
          `vibration_trace.samples[${i}] is not a finite number.`,
          400,
        );
      }
      numericSamples.push(val);
    }
    normalizedVibration = {
      sample_rate_hz: sr,
      samples: numericSamples,
    };
  }

  return {
    request_id:
      typeof req.request_id === 'string' && req.request_id.trim()
        ? req.request_id.trim()
        : `req_${Date.now()}`,
    bin_id:
      typeof req.bin_id === 'string' && req.bin_id.trim()
        ? req.bin_id.trim()
        : 'tiltie-office-3f-01',
    image: {
      mime_type: img.mime_type,
      data_base64: cleanImageB64,
    },
    impact_audio: normalizedAudio,
    vibration_trace: normalizedVibration,
    options:
      req.options && typeof req.options === 'object'
        ? (req.options as ClassifyRequest['options'])
        : undefined,
  };
}

export async function classifyWasteDrop(
  validatedReq: ClassifyRequest,
): Promise<ClassifyResponse> {
  const startedAt = Date.now();
  const modalitiesUsed: ModalityId[] = ['image'];

  let audioStats: MfccDetailedStats | undefined;
  let vibrationStats: MfccDetailedStats | undefined;

  if (validatedReq.impact_audio?.data_base64) {
    const decoded = decodeWavBase64(
      validatedReq.impact_audio.data_base64,
      validatedReq.impact_audio.sample_rate_hz,
    );
    audioStats = extractMfccFeatures(decoded.samples, decoded.sampleRateHz, 'audio');
    modalitiesUsed.push('impact_audio_mfcc');
  }

  if (validatedReq.vibration_trace) {
    vibrationStats = extractMfccFeatures(
      validatedReq.vibration_trace.samples,
      validatedReq.vibration_trace.sample_rate_hz,
      'vibration',
    );
    modalitiesUsed.push('vibration_mfcc');
  }

  const physicalNote = describePhysicalSignal(audioStats, vibrationStats);

  // Continuous learning grounding is opt-in (disabled by default to minimize token usage)
  const groundingEnabled = validatedReq.options?.enable_grounding === true;
  const groundingExamples = groundingEnabled ? getRecentGroundingExamples(5) : [];

  const compactSensorContext = {
    bin: validatedReq.bin_id,
    mod: modalitiesUsed,
    aud: audioStats
      ? {
          mfcc6: audioStats.mfcc_mean.slice(0, 6).map(round2),
          d6: audioStats.delta_mean.slice(0, 6).map(round2),
          hz: Math.round(audioStats.spectral_centroid_hz),
          rms: round2(audioStats.rms_energy),
          dec_ms: Math.round(audioStats.decay_time_ms),
        }
      : null,
    vib: vibrationStats
      ? {
          mfcc6: vibrationStats.mfcc_mean.slice(0, 6).map(round2),
          d6: vibrationStats.delta_mean.slice(0, 6).map(round2),
          hz: Math.round(vibrationStats.spectral_centroid_hz),
          rms: round2(vibrationStats.rms_energy),
          dec_ms: Math.round(vibrationStats.decay_time_ms),
        }
      : null,
    note: physicalNote,
  };

  const groundingText =
    groundingExamples.length > 0
      ? `\nSite Labels:\n${groundingExamples
          .map(
            (ex, idx) =>
              `${idx + 1}.${ex.item_name}->${ex.assigned_label}${ex.user_note ? `(${ex.user_note})` : ''}`,
          )
          .join('\n')}`
      : '';

  const promptText = `Classify tray drop. Modalities:${JSON.stringify(modalitiesUsed)}.
MFCC:${JSON.stringify(compactSensorContext)}${groundingText}
Return JSON in English. "reasoning" MUST be <=60 chars (fits 3x20 LCD, no newlines).`;

  const modelUsed = resolveModelName(validatedReq.options?.model);
  const ai = getGeminiClient();

  const imagePart = {
    inlineData: {
      mimeType: validatedReq.image.mime_type,
      data: validatedReq.image.data_base64,
    },
  };
  const textPart = { text: promptText };

  let rawText: string | undefined;
  const maxAttempts = 2;
  const deadlineMs = Date.now() + 20000;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remainingMs = Math.max(2000, deadlineMs - Date.now());
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new SignalValidationError('Upstream Gemini API request timed out.', 504));
      }, remainingMs);
    });

    try {
      const config: Record<string, unknown> = {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
        seed: 42,
      };
      if (modelUsed.startsWith('gemini-4-')) {
        // Gemini 4 models do not support MINIMAL; LOW is the fastest low-cost setting
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      } else if (modelUsed.startsWith('gemini-3')) {
        // Explicitly disable extended reasoning on Gemini 3 / 3.1 Lite
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
      }

      const response = await Promise.race([
        ai.models.generateContent({
          model: modelUsed,
          contents: { parts: [imagePart, textPart] },
          config,
        }),
        timeoutPromise,
      ]);
      rawText = response.text;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      break;
    } catch (err) {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (err instanceof SignalValidationError) {
        throw err;
      }
      const message = err instanceof Error ? err.message : 'Unknown Gemini API error';
      const isTransient =
        message.includes('503') ||
        message.includes('UNAVAILABLE') ||
        message.includes('429') ||
        message.includes('RESOURCE_EXHAUSTED');

      if (isTransient && attempt < maxAttempts && Date.now() + 3000 < deadlineMs) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }

      let cleanMessage = message;
      try {
        const parsedErr = JSON.parse(message) as {
          error?: { code?: number; message?: string; status?: string };
        };
        if (parsedErr?.error?.message) {
          cleanMessage = `${parsedErr.error.message} (${parsedErr.error.status || parsedErr.error.code || 'API_ERROR'})`;
        }
      } catch {
        // message is plain text
      }
      throw new SignalValidationError(
        `Upstream Gemini API error: ${cleanMessage}`,
        502,
      );
    }
  }

  if (!rawText) {
    throw new SignalValidationError('Upstream Gemini API returned an empty response.', 502);
  }

  let parsed: {
    identified_item: string;
    compartment: ClassificationOutcome;
    confidence: number;
    modalities_used: ModalityId[];
    disposal_instruction?: string;
    reasoning: string;
    conflict_detected: boolean;
  };

  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new SignalValidationError(
      'Upstream Gemini API returned malformed JSON output.',
      502,
    );
  }

  const rawThreshold = Number(validatedReq.options?.confidence_threshold);
  const confidenceThreshold =
    Number.isFinite(rawThreshold) && rawThreshold >= 0.3 && rawThreshold <= 0.98
      ? rawThreshold
      : DEFAULT_CONFIDENCE_THRESHOLD;

  const confidence = Math.max(0, Math.min(1, Number(parsed.confidence) || 0));

  let finalOutcome: ClassificationOutcome = parsed.compartment;
  let action: DispositionAction = 'ACTUATE_COMPARTMENT';
  let requiresManual = false;
  let suggestedCompartment: AssignableLabel | undefined;
  let disposalInstruction: string | undefined;

  if (parsed.compartment === 'Unsupported Waste') {
    finalOutcome = 'Unsupported Waste';
    action = 'REMOVE_ITEM';
    requiresManual = false;
    disposalInstruction =
      parsed.disposal_instruction?.trim() ||
      `Please remove "${parsed.identified_item}" from the tray and deposit it at an appropriate designated recycling or special waste collection point.`;
  } else if (
    parsed.compartment === 'Unclassifiable' ||
    confidence < confidenceThreshold
  ) {
    if (parsed.compartment !== 'Unclassifiable') {
      suggestedCompartment = parsed.compartment;
    }
    finalOutcome = 'Unclassifiable';
    action = 'MANUAL_CLASSIFICATION_REQUIRED';
    requiresManual = true;
  } else {
    finalOutcome = parsed.compartment;
    action = 'ACTUATE_COMPARTMENT';
    requiresManual = false;
  }

  const includeMfcc = validatedReq.options?.include_mfcc_features !== false;
  const mfccSummary: MfccSummary | undefined = includeMfcc
    ? {
        ...(audioStats
          ? { audio_mfcc_coeffs: audioStats.mfcc_mean.slice(0, 6), audio_features: audioStats }
          : {}),
        ...(vibrationStats
          ? {
              vibration_mfcc_coeffs: vibrationStats.mfcc_mean.slice(0, 6),
              vibration_features: vibrationStats,
            }
          : {}),
        acoustic_vibration_note: physicalNote,
      }
    : undefined;

  const rawReasoning =
    requiresManual && parsed.compartment !== 'Unclassifiable'
      ? `Low conf ${(confidence * 100).toFixed(0)}%<${(confidenceThreshold * 100).toFixed(0)}%; manual label needed.`
      : parsed.reasoning;

  const { lcd_display, compactReasoning } = buildLcdDisplay(
    finalOutcome,
    confidence,
    rawReasoning,
  );

  return {
    request_id: validatedReq.request_id || `req_${Date.now()}`,
    bin_id: validatedReq.bin_id || 'tiltie-office-3f-01',
    model_used: modelUsed,
    latency_ms: Date.now() - startedAt,
    identified_item: parsed.identified_item,
    compartment: finalOutcome,
    action,
    requires_manual_classification: requiresManual,
    ...(suggestedCompartment ? { suggested_compartment: suggestedCompartment } : {}),
    ...(disposalInstruction ? { disposal_instruction: disposalInstruction } : {}),
    confidence,
    confidence_threshold: confidenceThreshold,
    modalities_used: modalitiesUsed,
    ...(mfccSummary ? { mfcc_summary: mfccSummary } : {}),
    reasoning: compactReasoning,
    lcd_display,
    conflict_detected: Boolean(parsed.conflict_detected),
    grounding_samples_used: groundingExamples.length,
  };
}
