import React from 'react';
import { RefreshCw } from 'lucide-react';
import type { HealthCheckState } from '../shared/types';

interface HealthCheckBarProps {
  health: HealthCheckState;
  onRunHealthCheck: () => void;
}

const STATUS_CONFIG = {
  ready: {
    dotClass: 'bg-emerald-600 ring-4 ring-emerald-100',
    label: 'Server Ready',
    textClass: 'text-emerald-800',
  },
  starting: {
    dotClass: 'bg-amber-500 ring-4 ring-amber-100',
    label: 'Server Starting Up',
    textClass: 'text-amber-800',
  },
  unavailable: {
    dotClass: 'bg-rose-600 ring-4 ring-rose-100',
    label: 'Server Unavailable',
    textClass: 'text-rose-800',
  },
} as const;

export const HealthCheckBar: React.FC<HealthCheckBarProps> = ({
  health,
  onRunHealthCheck,
}) => {
  const visualKey = health.isChecking && health.status !== 'ready' ? 'starting' : health.status;
  const cfg = STATUS_CONFIG[visualKey];

  const statusHeadline = health.isChecking
    ? 'Checking /api/v1/health...'
    : cfg.label;

  const formattedTime = health.lastCheckedAt
    ? new Date(health.lastCheckedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Pending';

  return (
    <section
      aria-label="Server Health Check"
      className="mb-5 bg-white border border-slate-200 rounded-lg px-5 py-3 flex flex-wrap items-center justify-between gap-4"
    >
      <div className="flex items-center gap-3.5 min-w-0">
        <span
          role="status"
          aria-live="polite"
          aria-label={statusHeadline}
          className={`w-2.5 h-2.5 rounded-full shrink-0 transition-colors ${
            health.isChecking ? 'bg-amber-500 ring-4 ring-amber-100' : cfg.dotClass
          }`}
        />

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs">
            <span className="font-semibold text-slate-900">Health Check</span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span
              className={`font-semibold ${
                health.isChecking ? 'text-amber-800' : cfg.textClass
              }`}
            >
              {statusHeadline}
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono tabular-nums text-slate-600">
              GET /api/v1/health
            </span>
            {health.latencyMs !== null && (
              <>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span className="font-mono tabular-nums text-slate-600">
                  {health.latencyMs} ms
                </span>
              </>
            )}
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono tabular-nums text-slate-500">
              Checked {formattedTime}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 truncate">
            {health.detail}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onRunHealthCheck}
        disabled={health.isChecking}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-60 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
      >
        <RefreshCw
          className={`w-3.5 h-3.5 ${health.isChecking ? 'animate-spin text-amber-600' : 'text-slate-600'}`}
        />
        {health.isChecking ? 'Pinging...' : 'Check Health'}
      </button>
    </section>
  );
};
