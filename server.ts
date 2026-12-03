import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AssignableLabel,
  LabeledSample,
  SaveSampleRequest,
} from './src/shared/types.ts';
import {
  classifyWasteDrop,
  DEFAULT_CONFIDENCE_THRESHOLD,
  SYSTEM_INSTRUCTION,
  validateClassifyRequest,
} from './src/server/classifier.ts';
import {
  clearDropHistory,
  deleteLabeledSample,
  getDatasetStats,
  getDropHistory,
  getDropHistoryByRequestId,
  getLabeledSamples,
  insertDropHistory,
  markDropManuallyLabeled,
  saveLabeledSample,
} from './src/server/db.ts';
import {
  decodeWavBase64,
  describePhysicalSignal,
  extractMfccFeatures,
  SignalValidationError,
} from './src/server/mfcc.ts';
import { buildOpenApiSpec, toYaml } from './src/server/openapi.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_LABELS: ReadonlySet<AssignableLabel> = new Set([
  'Paper',
  'Packaging',
  'Organic Waste',
  'General Waste',
  'Unsupported Waste',
]);

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '25mb' }));

app.get('/api/v1/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const stats = getDatasetStats();
  res.json({
    status: 'ok',
    ready: true,
    service: 'tiltie-smart-bin-classifier',
    timestamp: new Date().toISOString(),
    uptime_s: Math.round(process.uptime()),
    compartments: ['Paper', 'General Waste', 'Packaging', 'Organic Waste'],
    special_outcomes: ['Unsupported Waste', 'Unclassifiable'],
    default_confidence_threshold: DEFAULT_CONFIDENCE_THRESHOLD,
    labeled_samples_count: stats.total_samples,
    models_supported: [
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
    ],
    gemini_configured: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.get('/api/v1/spec', (_req, res) => {
  res.json({
    endpoint: 'POST /api/v1/classify',
    system_instruction: SYSTEM_INSTRUCTION,
  });
});

function resolvePublicBaseUrl(req: express.Request): string {
  const host = req.get('x-forwarded-host') || req.get('host');
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  if (host) return `${proto}://${host}`;
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    return process.env.APP_URL;
  }
  return `http://localhost:${PORT}`;
}

app.get('/api/v1/openapi.json', (req, res) => {
  const spec = buildOpenApiSpec(resolvePublicBaseUrl(req));
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', 'attachment; filename="tiltie-openapi.json"');
  }
  res.json(spec);
});

app.get('/api/v1/openapi.yaml', (req, res) => {
  const spec = buildOpenApiSpec(resolvePublicBaseUrl(req));
  const yaml = `${toYaml(spec)}\n`;
  res.setHeader('Content-Type', 'application/yaml; charset=utf-8');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', 'attachment; filename="tiltie-openapi.yaml"');
  }
  res.status(200).send(yaml);
});

app.get('/api/v1/clients/python/tiltie_client.py', (req, res) => {
  const clientPath = path.resolve(__dirname, 'clients', 'python', 'tiltie_client.py');
  if (!fs.existsSync(clientPath)) {
    res.status(404).json({ error: 'Python client module not found.', status: 404 });
    return;
  }
  res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', 'attachment; filename="tiltie_client.py"');
  }
  res.sendFile(clientPath);
});

app.get('/api/v1/clients/python/example_drop.py', (req, res) => {
  const examplePath = path.resolve(__dirname, 'clients', 'python', 'example_drop.py');
  if (!fs.existsSync(examplePath)) {
    res.status(404).json({ error: 'Python example script not found.', status: 404 });
    return;
  }
  res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', 'attachment; filename="example_drop.py"');
  }
  res.sendFile(examplePath);
});

app.get('/api/v1/history', (_req, res) => {
  res.json({ items: getDropHistory(50) });
});

app.get('/api/v1/history/:requestId', (req, res) => {
  const item = getDropHistoryByRequestId(req.params.requestId);
  if (!item) {
    res.status(404).json({ error: 'History entry not found.', status: 404 });
    return;
  }
  res.json({ item });
});

app.post('/api/v1/history/clear', (_req, res) => {
  clearDropHistory();
  res.json({ ok: true });
});

/**
 * Signal preview endpoint: computes real MFCC & spectral stats without invoking Gemini.
 */
app.post('/api/v1/extract-mfcc', (req, res) => {
  try {
    const body = req.body as {
      impact_audio?: { mime_type?: string; sample_rate_hz?: number; data_base64?: string | null } | null;
      vibration_trace?: { sample_rate_hz?: number; samples?: number[] } | null;
    };

    let audioFeatures;
    let vibrationFeatures;

    if (body?.impact_audio?.data_base64) {
      const decoded = decodeWavBase64(
        body.impact_audio.data_base64,
        body.impact_audio.sample_rate_hz,
      );
      audioFeatures = extractMfccFeatures(decoded.samples, decoded.sampleRateHz, 'audio');
    }

    if (body?.vibration_trace && Array.isArray(body.vibration_trace.samples)) {
      const sr = Number(body.vibration_trace.sample_rate_hz) || 1000;
      vibrationFeatures = extractMfccFeatures(
        body.vibration_trace.samples.map(Number),
        sr,
        'vibration',
      );
    }

    res.json({
      audio_mfcc_coeffs: audioFeatures ? audioFeatures.mfcc_mean.slice(0, 6) : undefined,
      vibration_mfcc_coeffs: vibrationFeatures ? vibrationFeatures.mfcc_mean.slice(0, 6) : undefined,
      audio_features: audioFeatures,
      vibration_features: vibrationFeatures,
      acoustic_vibration_note: describePhysicalSignal(audioFeatures, vibrationFeatures),
    });
  } catch (err) {
    if (err instanceof SignalValidationError) {
      res.status(err.statusCode).json({ error: err.message, status: err.statusCode });
      return;
    }
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to extract MFCC features.',
      status: 400,
    });
  }
});

/**
 * Primary Tiltie Smart Bin REST classification endpoint.
 */
app.post('/api/v1/classify', async (req, res) => {
  try {
    const validated = validateClassifyRequest(req.body);
    const result = await classifyWasteDrop(validated);

    const source = req.headers['x-tiltie-source'] === 'workbench' ? 'workbench' : 'api';
    insertDropHistory(
      {
        ...result,
        timestamp: new Date().toISOString(),
        source,
      },
      validated,
    );

    res.status(200).json(result);
  } catch (err) {
    if (err instanceof SignalValidationError) {
      // Nginx intercepts 502/503/504 and replaces the response with warmup.html ("Starting Server...").
      // Map upstream 5xx codes to HTTP 500 so clients always receive the structured JSON error.
      const httpStatus =
        err.statusCode === 502 || err.statusCode === 503 || err.statusCode === 504
          ? 500
          : err.statusCode;
      res.status(httpStatus).json({
        error: err.message,
        status: httpStatus,
        upstream_status: err.statusCode,
      });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Internal classification failure.',
      status: 500,
    });
  }
});

/**
 * List persisted human-labeled samples & continuous learning dataset metrics.
 */
app.get('/api/v1/samples', (_req, res) => {
  const samples = getLabeledSamples(100);
  const stats = getDatasetStats();
  res.json({ samples, stats });
});

/**
 * Store a manual classification or user correction along with its image and metadata.
 */
app.post('/api/v1/samples', (req, res) => {
  try {
    const body = req.body as Partial<SaveSampleRequest>;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Request body must be JSON.', status: 400 });
      return;
    }

    if (!body.assigned_label || !ALLOWED_LABELS.has(body.assigned_label)) {
      res.status(422).json({
        error:
          'assigned_label must be one of: Paper, Packaging, Organic Waste, General Waste, Unsupported Waste.',
        status: 422,
      });
      return;
    }

    if (
      !body.image ||
      (body.image.mime_type !== 'image/jpeg' && body.image.mime_type !== 'image/png') ||
      typeof body.image.data_base64 !== 'string' ||
      body.image.data_base64.trim().length < 16
    ) {
      res.status(400).json({
        error: 'Valid image (mime_type and data_base64) is required to store a training sample.',
        status: 400,
      });
      return;
    }

    const now = new Date().toISOString();
    const sampleId = `smp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const cleanB64 = body.image.data_base64
      .replace(/^data:image\/[a-zA-Z+]+;base64,/, '')
      .trim();

    const sample: LabeledSample = {
      id: sampleId,
      request_id: body.request_id || `req_${Date.now()}`,
      bin_id: body.bin_id || 'tiltie-office-3f-01',
      created_at: now,
      source:
        body.source === 'user_correction' ? 'user_correction' : 'manual_unclassified',
      original_outcome: body.original_outcome || 'Unclassifiable',
      original_confidence: Number(body.original_confidence) || 0,
      assigned_label: body.assigned_label,
      item_name: (body.item_name || 'Labeled waste item').trim(),
      user_note: (body.user_note || '').trim(),
      image_mime_type: body.image.mime_type,
      image_base64: cleanB64,
      modalities_used: Array.isArray(body.modalities_used)
        ? body.modalities_used
        : ['image'],
      mfcc_summary: body.mfcc_summary,
    };

    saveLabeledSample(sample);
    markDropManuallyLabeled(sample.request_id, sample.assigned_label, sampleId, now);

    const stats = getDatasetStats();
    res.status(201).json({
      sample,
      stats,
      message: `Manual classification recorded as "${sample.assigned_label}" and stored for model retraining.`,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to save labeled sample.',
      status: 500,
    });
  }
});

/**
 * Export full labeled dataset (images + labels + MFCC metadata) as JSONL for periodic retraining.
 */
app.get('/api/v1/samples/export', (_req, res) => {
  const samples = getLabeledSamples(1000);
  const lines = samples.map((s) =>
    JSON.stringify({
      id: s.id,
      created_at: s.created_at,
      source: s.source,
      assigned_label: s.assigned_label,
      item_name: s.item_name,
      user_note: s.user_note,
      original_outcome: s.original_outcome,
      original_confidence: s.original_confidence,
      modalities_used: s.modalities_used,
      mfcc_summary: s.mfcc_summary ?? null,
      image: {
        mime_type: s.image_mime_type,
        data_base64: s.image_base64,
      },
    }),
  );

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    'attachment; filename="tiltie-labeled-samples.jsonl"',
  );
  res.status(200).send(lines.join('\n') + (lines.length ? '\n' : ''));
});

app.delete('/api/v1/samples/:id', (req, res) => {
  const deleted = deleteLabeledSample(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: 'Sample not found.', status: 404 });
    return;
  }
  res.json({ ok: true, stats: getDatasetStats() });
});

// Ensure unmatched /api/* routes always return JSON rather than SPA HTML fallback
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.', status: 404 });
});

// JSON error handler for body-parser / Express middleware errors
app.use(
  (
    err: { status?: number; statusCode?: number; message?: string },
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    const status = err.status || err.statusCode || 500;
    res.status(status).json({
      error: err.message || 'Unexpected server error.',
      status,
    });
  },
);

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Tiltie Smart Bin server listening on http://0.0.0.0:${PORT} (production)`);
    });
    return;
  }

  let viteMiddleware: express.RequestHandler | null = null;
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    if (viteMiddleware) {
      viteMiddleware(req, res, next);
      return;
    }
    res.status(503).send('Initializing dev bundler...');
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Tiltie Smart Bin server listening on http://0.0.0.0:${PORT}`);
  });

  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  viteMiddleware = vite.middlewares;
}

startServer();
