import React, { useMemo, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import type { AssignableLabel, DatasetStats, LabeledSample } from '../shared/types';
import { downloadApiFile } from '../utils/download';

interface DatasetViewProps {
  samples: LabeledSample[];
  stats: DatasetStats;
  onDeleteSample: (id: string) => void;
}

const LABEL_FILTERS: ('All' | AssignableLabel)[] = [
  'All',
  'Paper',
  'Packaging',
  'Organic Waste',
  'General Waste',
  'Unsupported Waste',
];

export const DatasetView: React.FC<DatasetViewProps> = ({
  samples,
  stats,
  onDeleteSample,
}) => {
  const [filterLabel, setFilterLabel] = useState<'All' | AssignableLabel>('All');
  const [query, setQuery] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return samples.filter((s) => {
      if (filterLabel !== 'All' && s.assigned_label !== filterLabel) return false;
      if (
        q &&
        !s.item_name.toLowerCase().includes(q) &&
        !s.assigned_label.toLowerCase().includes(q) &&
        !s.user_note.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [samples, filterLabel, query]);

  return (
    <div className="space-y-6">
      {/* Continuous Learning Overview & Retraining Export */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              Labeled Training Dataset & Continuous Learning
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 max-w-2xl">
              Every manual classification and user correction is stored persistently with its tray image, MFCC features, and verified label to ground future inferences and support periodic model retraining.
            </p>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => {
              setExportErr(null);
              setIsExporting(true);
              void downloadApiFile(
                '/api/v1/samples/export',
                'tiltie-labeled-samples.jsonl',
                'application/x-ndjson; charset=utf-8',
              )
                .catch((err) => {
                  setExportErr(
                    err instanceof Error ? err.message : 'Failed to export JSONL dataset.',
                  );
                })
                .finally(() => setIsExporting(false));
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {isExporting ? 'Exporting...' : 'Export JSONL Dataset'}
          </button>
        </div>

        {exportErr && (
          <div className="mt-3 p-2.5 rounded-md border border-rose-200 bg-rose-50 text-xs text-rose-800">
            {exportErr}
          </div>
        )}

        {/* Summary Metrics Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4 pt-4">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs text-slate-500">Total Samples</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {stats.total_samples}
            </div>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs text-slate-500">Paper</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {stats.by_label.Paper}
            </div>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs text-slate-500">Packaging</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {stats.by_label.Packaging}
            </div>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs text-slate-500">Organic Waste</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {stats.by_label['Organic Waste']}
            </div>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs text-slate-500">General Waste</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {stats.by_label['General Waste']}
            </div>
          </div>
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
            <div className="text-xs text-slate-500">Unsupported</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {stats.by_label['Unsupported Waste']}
            </div>
          </div>
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md">
            <div className="text-xs text-emerald-800">Grounding Cap</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-emerald-900 mt-0.5">
              {Math.min(5, stats.total_samples)}
            </div>
          </div>
        </div>
      </div>

      {/* Stored Samples Gallery & Table */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {LABEL_FILTERS.map((lbl) => (
              <button
                key={lbl}
                type="button"
                onClick={() => setFilterLabel(lbl)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filterLabel === lbl
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search item or note..."
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-slate-200 rounded-md">
            <p className="text-sm font-medium text-slate-700">
              No labeled training samples stored yet
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              When an item is flagged as Unclassifiable or corrected by an operator in the Workbench, its tray photo and verified label are archived here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filtered.map((sample) => (
              <div
                key={sample.id}
                className="border border-slate-200 rounded-md overflow-hidden bg-white flex flex-col justify-between"
              >
                <div>
                  <div className="aspect-[4/3] w-full bg-slate-100 border-b border-slate-200 overflow-hidden">
                    <img
                      src={`data:${sample.image_mime_type};base64,${sample.image_base64}`}
                      alt={sample.item_name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">
                        {sample.item_name}
                      </h3>
                      <span className="text-xs font-mono font-semibold text-emerald-800 whitespace-nowrap shrink-0">
                        {sample.assigned_label}
                      </span>
                    </div>

                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                      <span>
                        {sample.source === 'manual_unclassified'
                          ? 'Manual review'
                          : 'Operator correction'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Orig: {sample.original_outcome} ({(sample.original_confidence * 100).toFixed(0)}%)
                      </span>
                    </div>

                    {sample.user_note && (
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {sample.user_note}
                      </p>
                    )}
                  </div>
                </div>

                <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="font-mono tabular-nums">
                    {new Date(sample.created_at).toLocaleString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteSample(sample.id)}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-rose-700 cursor-pointer"
                    aria-label={`Delete sample ${sample.item_name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
