import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AssignableLabel,
  ClassificationOutcome,
  DatasetStats,
  DropLogEntry,
  LabeledSample,
  MfccSummary,
  ModalityId,
} from '../shared/types.ts';

const dataDir =
  process.env.TILTIE_DB_DIR || path.join(os.tmpdir(), 'tiltie-smart-bin');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'tiltie.db');
const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = DELETE;

  CREATE TABLE IF NOT EXISTS labeled_samples (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    bin_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    source TEXT NOT NULL,
    original_outcome TEXT NOT NULL,
    original_confidence REAL NOT NULL,
    assigned_label TEXT NOT NULL,
    item_name TEXT NOT NULL,
    user_note TEXT NOT NULL,
    image_mime_type TEXT NOT NULL,
    image_base64 TEXT NOT NULL,
    modalities_used_json TEXT NOT NULL,
    mfcc_summary_json TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_labeled_samples_created
    ON labeled_samples (created_at DESC);

  CREATE TABLE IF NOT EXISTS drop_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL UNIQUE,
    timestamp TEXT NOT NULL,
    source TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    manual_label TEXT,
    manual_labeled_at TEXT,
    sample_id TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_drop_history_ts
    ON drop_history (timestamp DESC);
`);

export function insertDropHistory(entry: DropLogEntry): void {
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO drop_history (
      request_id, timestamp, source, payload_json, manual_label, manual_labeled_at, sample_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    entry.request_id,
    entry.timestamp,
    entry.source,
    JSON.stringify(entry),
    entry.manual_label ?? null,
    entry.manual_labeled_at ?? null,
    entry.sample_id ?? null,
  );
}

export function getDropHistory(limit = 50): DropLogEntry[] {
  const stmt = db.prepare(`
    SELECT payload_json, manual_label, manual_labeled_at, sample_id
    FROM drop_history
    ORDER BY timestamp DESC
    LIMIT ?
  `);
  const rows = stmt.all(limit) as Array<{
    payload_json: string;
    manual_label: string | null;
    manual_labeled_at: string | null;
    sample_id: string | null;
  }>;

  return rows.map((r) => {
    const parsed = JSON.parse(r.payload_json) as DropLogEntry;
    if (r.manual_label) parsed.manual_label = r.manual_label as AssignableLabel;
    if (r.manual_labeled_at) parsed.manual_labeled_at = r.manual_labeled_at;
    if (r.sample_id) parsed.sample_id = r.sample_id;
    return parsed;
  });
}

export function markDropManuallyLabeled(
  requestId: string,
  assignedLabel: AssignableLabel,
  sampleId: string,
  labeledAt: string,
): void {
  const stmt = db.prepare(`
    UPDATE drop_history
    SET manual_label = ?, manual_labeled_at = ?, sample_id = ?
    WHERE request_id = ?
  `);
  stmt.run(assignedLabel, labeledAt, sampleId, requestId);
}

export function clearDropHistory(): void {
  db.exec('DELETE FROM drop_history');
}

export function saveLabeledSample(sample: LabeledSample): void {
  const stmt = db.prepare(`
    INSERT INTO labeled_samples (
      id, request_id, bin_id, created_at, source,
      original_outcome, original_confidence, assigned_label,
      item_name, user_note, image_mime_type, image_base64,
      modalities_used_json, mfcc_summary_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    sample.id,
    sample.request_id,
    sample.bin_id,
    sample.created_at,
    sample.source,
    sample.original_outcome,
    sample.original_confidence,
    sample.assigned_label,
    sample.item_name,
    sample.user_note,
    sample.image_mime_type,
    sample.image_base64,
    JSON.stringify(sample.modalities_used),
    sample.mfcc_summary ? JSON.stringify(sample.mfcc_summary) : null,
  );
}

interface RawSampleRow {
  id: string;
  request_id: string;
  bin_id: string;
  created_at: string;
  source: string;
  original_outcome: string;
  original_confidence: number;
  assigned_label: string;
  item_name: string;
  user_note: string;
  image_mime_type: string;
  image_base64: string;
  modalities_used_json: string;
  mfcc_summary_json: string | null;
}

function hydrateSample(row: RawSampleRow): LabeledSample {
  return {
    id: row.id,
    request_id: row.request_id,
    bin_id: row.bin_id,
    created_at: row.created_at,
    source: row.source as 'manual_unclassified' | 'user_correction',
    original_outcome: row.original_outcome as ClassificationOutcome,
    original_confidence: row.original_confidence,
    assigned_label: row.assigned_label as AssignableLabel,
    item_name: row.item_name,
    user_note: row.user_note,
    image_mime_type: row.image_mime_type === 'image/png' ? 'image/png' : 'image/jpeg',
    image_base64: row.image_base64,
    modalities_used: JSON.parse(row.modalities_used_json) as ModalityId[],
    mfcc_summary: row.mfcc_summary_json
      ? (JSON.parse(row.mfcc_summary_json) as MfccSummary)
      : undefined,
  };
}

export function getLabeledSamples(limit = 100): LabeledSample[] {
  const stmt = db.prepare(`
    SELECT * FROM labeled_samples
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(limit) as unknown as RawSampleRow[];
  return rows.map(hydrateSample);
}

export function deleteLabeledSample(id: string): boolean {
  const stmt = db.prepare('DELETE FROM labeled_samples WHERE id = ?');
  const res = stmt.run(id);
  return res.changes > 0;
}

export function getDatasetStats(): DatasetStats {
  const byLabel: Record<AssignableLabel, number> = {
    Paper: 0,
    Packaging: 0,
    'Organic Waste': 0,
    'General Waste': 0,
    'Unsupported Waste': 0,
  };

  const labelRows = db
    .prepare('SELECT assigned_label, COUNT(*) as cnt FROM labeled_samples GROUP BY assigned_label')
    .all() as Array<{ assigned_label: string; cnt: number }>;

  let total = 0;
  for (const row of labelRows) {
    const cnt = Number(row.cnt) || 0;
    total += cnt;
    if (row.assigned_label in byLabel) {
      byLabel[row.assigned_label as AssignableLabel] = cnt;
    }
  }

  const srcRows = db
    .prepare('SELECT source, COUNT(*) as cnt FROM labeled_samples GROUP BY source')
    .all() as Array<{ source: string; cnt: number }>;

  let manualUnclassified = 0;
  let userCorrection = 0;
  for (const row of srcRows) {
    if (row.source === 'manual_unclassified') manualUnclassified = Number(row.cnt) || 0;
    if (row.source === 'user_correction') userCorrection = Number(row.cnt) || 0;
  }

  return {
    total_samples: total,
    by_label: byLabel,
    manual_unclassified_count: manualUnclassified,
    user_correction_count: userCorrection,
  };
}

export interface GroundingReference {
  item_name: string;
  assigned_label: AssignableLabel;
  user_note: string;
  acoustic_note?: string;
}

/**
 * Retrieve up to N distinct verified human-labeled samples to ground future inferences
 * (continuous learning feedback loop).
 */
export function getRecentGroundingExamples(limit = 12): GroundingReference[] {
  const stmt = db.prepare(`
    SELECT item_name, assigned_label, user_note, mfcc_summary_json
    FROM labeled_samples
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(limit) as Array<{
    item_name: string;
    assigned_label: string;
    user_note: string;
    mfcc_summary_json: string | null;
  }>;

  return rows.map((r) => {
    let acousticNote: string | undefined;
    if (r.mfcc_summary_json) {
      try {
        const parsed = JSON.parse(r.mfcc_summary_json) as MfccSummary;
        acousticNote = parsed.acoustic_vibration_note;
      } catch {
        // ignore
      }
    }
    return {
      item_name: r.item_name,
      assigned_label: r.assigned_label as AssignableLabel,
      user_note: r.user_note,
      acoustic_note: acousticNote,
    };
  });
}
