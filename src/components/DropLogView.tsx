import React, { useMemo, useState } from 'react';
import { Search, Trash2 } from 'lucide-react';
import type { ClassificationOutcome, DropLogEntry } from '../shared/types';

interface DropLogViewProps {
  entries: DropLogEntry[];
  loadingRequestId?: string | null;
  onClearHistory: () => void;
  onSelectEntry: (
    entry: DropLogEntry,
    targetTab?: 'workbench' | 'signal-lab',
  ) => void;
}

const OUTCOME_FILTERS: ('All' | ClassificationOutcome)[] = [
  'All',
  'Paper',
  'Packaging',
  'Organic Waste',
  'General Waste',
  'Unsupported Waste',
  'Unclassifiable',
];

export const DropLogView: React.FC<DropLogViewProps> = ({
  entries,
  loadingRequestId,
  onClearHistory,
  onSelectEntry,
}) => {
  const [filterOutcome, setFilterOutcome] = useState<'All' | ClassificationOutcome>('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((item) => {
      if (filterOutcome !== 'All' && item.compartment !== filterOutcome) return false;
      if (
        q &&
        !item.identified_item.toLowerCase().includes(q) &&
        !item.request_id.toLowerCase().includes(q) &&
        !item.bin_id.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [entries, filterOutcome, query]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            Drop Classification Ledger
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Persistent audit trail of workbench classifications, manual overrides, and REST API calls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter item or request ID..."
              className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {entries.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-700 bg-slate-50 hover:bg-rose-50 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Log
            </button>
          )}
        </div>
      </div>

      {/* Interactive Segmented Filter */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit my-4">
        {OUTCOME_FILTERS.map((outcome) => (
          <button
            key={outcome}
            type="button"
            onClick={() => setFilterOutcome(outcome)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              filterOutcome === outcome
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {outcome}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="py-12 text-center border border-dashed border-slate-200 rounded-md">
          <p className="text-sm font-medium text-slate-700">No drop events recorded yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Run a classification from the Workbench or send a POST request to /api/v1/classify.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2.5 pr-4">Timestamp</th>
                <th className="py-2.5 pr-4">Identified Item</th>
                <th className="py-2.5 pr-4">Outcome</th>
                <th className="py-2.5 pr-4">Modalities</th>
                <th className="py-2.5 pr-4">Manual Label</th>
                <th className="py-2.5 pr-4 text-right">Confidence</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5 pr-4 text-right">Latency</th>
                <th className="py-2.5 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((row) => {
                const isLoadingRow = loadingRequestId === row.request_id;
                return (
                  <tr
                    key={`${row.request_id}-${row.timestamp}`}
                    onClick={() => onSelectEntry(row, 'workbench')}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(row.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">
                      <span className="hover:underline">{row.identified_item}</span>
                      <span className="ml-2 font-mono text-slate-400">{row.request_id}</span>
                    </td>
                    <td className="py-2.5 pr-4 text-slate-800 whitespace-nowrap">
                      {row.compartment}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-slate-600 whitespace-nowrap">
                      {row.modalities_used.join(' · ')}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-emerald-700 whitespace-nowrap">
                      {row.manual_label ? row.manual_label : '—'}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-900">
                      {(row.confidence * 100).toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-4 whitespace-nowrap">
                      {row.action === 'REMOVE_ITEM' ? (
                        <span className="text-rose-700 font-medium">✖ Unsupported</span>
                      ) : row.action === 'MANUAL_CLASSIFICATION_REQUIRED' && !row.manual_label ? (
                        <span className="text-amber-700 font-medium">▲ Needs Label</span>
                      ) : row.conflict_detected ? (
                        <span className="text-amber-700 font-medium">▲ Conflict</span>
                      ) : (
                        <span className="text-emerald-700 font-medium">● Nominal</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {row.latency_ms} ms
                    </td>
                    <td
                      className="py-2.5 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isLoadingRow}
                          onClick={() => onSelectEntry(row, 'workbench')}
                          className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded cursor-pointer"
                        >
                          {isLoadingRow ? 'Loading...' : 'Workbench'}
                        </button>
                        <button
                          type="button"
                          disabled={isLoadingRow}
                          onClick={() => onSelectEntry(row, 'signal-lab')}
                          className="px-2 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-50 rounded cursor-pointer"
                        >
                          Signal Lab
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
