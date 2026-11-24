import React, { useMemo, useState } from 'react';
import type { MfccDetailedStats } from '../shared/types';

interface WaveformChartProps {
  samples: number[] | Float32Array;
  sampleRateHz: number;
  title: string;
  unit: string;
  accentColor?: string;
  height?: number;
}

export const WaveformChart: React.FC<WaveformChartProps> = ({
  samples,
  sampleRateHz,
  title,
  unit,
  accentColor = '#059669',
  height = 112,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 460;
  const padX = 8;
  const padY = 10;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const downsampled = useMemo(() => {
    const n = samples.length;
    if (n === 0) return [];
    const targetPts = 140;
    const step = Math.max(1, Math.floor(n / targetPts));
    const pts: { tMs: number; min: number; max: number; mid: number }[] = [];
    let maxAbs = 0.05;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(samples[i]);
      if (a > maxAbs) maxAbs = a;
    }
    for (let i = 0; i < n; i += step) {
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      let count = 0;
      for (let j = i; j < Math.min(n, i + step); j++) {
        const v = samples[j];
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
        count++;
      }
      pts.push({
        tMs: (i / sampleRateHz) * 1000,
        min: min / maxAbs,
        max: max / maxAbs,
        mid: sum / Math.max(1, count) / maxAbs,
      });
    }
    return pts;
  }, [samples, sampleRateHz]);

  const pathD = useMemo(() => {
    if (downsampled.length === 0) return '';
    const midY = padY + plotH / 2;
    const halfH = plotH / 2;
    const cmds: string[] = [];
    downsampled.forEach((pt, i) => {
      const x = padX + (i / Math.max(1, downsampled.length - 1)) * plotW;
      const yTop = midY - pt.max * halfH;
      const yBot = midY - pt.min * halfH;
      if (i === 0) {
        cmds.push(`M ${x.toFixed(1)} ${yTop.toFixed(1)}`);
      } else {
        cmds.push(`L ${x.toFixed(1)} ${yTop.toFixed(1)}`);
      }
      if (Math.abs(yBot - yTop) > 1.2) {
        cmds.push(`L ${x.toFixed(1)} ${yBot.toFixed(1)}`);
      }
    });
    return cmds.join(' ');
  }, [downsampled, plotH, plotW]);

  const hovered = hoverIdx !== null ? downsampled[hoverIdx] : null;
  const durationMs = samples.length > 0 ? ((samples.length / sampleRateHz) * 1000).toFixed(0) : '0';

  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="font-medium text-slate-700">{title}</span>
        <span className="font-mono tabular-nums text-slate-500">
          {hovered
            ? `t=${hovered.tMs.toFixed(1)} ms · amp=${hovered.mid.toFixed(2)} ${unit}`
            : `${sampleRateHz} Hz · ${durationMs} ms`}
        </span>
      </div>
      <div className="relative bg-slate-50 border border-slate-200 rounded-md overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto block cursor-crosshair"
          onMouseMove={(e) => {
            if (downsampled.length === 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const idx = Math.round(relX * (downsampled.length - 1));
            setHoverIdx(idx);
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <line
            x1={padX}
            y1={padY + plotH / 2}
            x2={width - padX}
            y2={padY + plotH / 2}
            stroke="#CBD5E1"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
          {pathD && (
            <path
              d={pathD}
              fill="none"
              stroke={accentColor}
              strokeWidth="1.25"
              strokeLinejoin="round"
            />
          )}
          {hoverIdx !== null && downsampled[hoverIdx] && (
            <line
              x1={padX + (hoverIdx / Math.max(1, downsampled.length - 1)) * plotW}
              y1={padY}
              x2={padX + (hoverIdx / Math.max(1, downsampled.length - 1)) * plotW}
              y2={height - padY}
              stroke="#0F172A"
              strokeWidth="1"
              strokeOpacity="0.45"
            />
          )}
        </svg>
      </div>
    </div>
  );
};

interface MfccBarChartProps {
  stats: MfccDetailedStats;
  title: string;
  accentColor?: string;
}

export const MfccBarChart: React.FC<MfccBarChartProps> = ({
  stats,
  title,
  accentColor = '#0284C7',
}) => {
  const [hoverCoeff, setHoverCoeff] = useState<number | null>(null);
  const coeffs = stats.mfcc_mean;
  const stds = stats.mfcc_std;

  const maxAbs = useMemo(() => {
    let m = 1;
    for (let i = 0; i < coeffs.length; i++) {
      const candidate = Math.abs(coeffs[i]) + (stds[i] || 0);
      if (candidate > m) m = candidate;
    }
    return m;
  }, [coeffs, stds]);

  const width = 460;
  const height = 140;
  const padX = 24;
  const padY = 14;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;
  const midY = padY + plotH / 2;
  const barSlot = plotW / Math.max(1, coeffs.length);
  const barW = Math.max(8, barSlot * 0.58);

  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="font-medium text-slate-700">{title}</span>
        <span className="font-mono tabular-nums text-slate-500">
          {hoverCoeff !== null
            ? `C${hoverCoeff}: ${coeffs[hoverCoeff].toFixed(2)} ± ${(stds[hoverCoeff] || 0).toFixed(2)}`
            : `Centroid ${stats.spectral_centroid_hz.toFixed(0)} Hz · Decay ${stats.decay_time_ms.toFixed(0)} ms`}
        </span>
      </div>
      <div className="bg-slate-50 border border-slate-200 rounded-md overflow-hidden">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block">
          <line
            x1={padX}
            y1={midY}
            x2={width - padX}
            y2={midY}
            stroke="#CBD5E1"
            strokeWidth="1"
          />
          {coeffs.map((val, idx) => {
            const xCenter = padX + idx * barSlot + barSlot / 2;
            const barH = (Math.abs(val) / maxAbs) * (plotH / 2 - 4);
            const y = val >= 0 ? midY - barH : midY;
            const stdPx = ((stds[idx] || 0) / maxAbs) * (plotH / 2 - 4);
            const whiskerTop = val >= 0 ? y - stdPx : y + barH - stdPx;
            const whiskerBot = val >= 0 ? y + stdPx : y + barH + stdPx;
            const isHovered = hoverCoeff === idx;

            return (
              <g
                key={idx}
                onMouseEnter={() => setHoverCoeff(idx)}
                onMouseLeave={() => setHoverCoeff(null)}
                className="cursor-pointer"
              >
                <rect
                  x={xCenter - barW / 2}
                  y={y}
                  width={barW}
                  height={Math.max(1.5, barH)}
                  rx={1.5}
                  fill={isHovered ? '#0F172A' : accentColor}
                  fillOpacity={val >= 0 ? 0.85 : 0.55}
                />
                <line
                  x1={xCenter}
                  y1={Math.max(padY, whiskerTop)}
                  x2={xCenter}
                  y2={Math.min(height - padY, whiskerBot)}
                  stroke="#334155"
                  strokeWidth="1"
                  strokeOpacity="0.65"
                />
                <text
                  x={xCenter}
                  y={height - 3}
                  textAnchor="middle"
                  className="fill-slate-400 font-mono"
                  fontSize="8.5"
                >
                  {idx}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

interface MelSpectrumChartProps {
  melBandsDb: number[];
  title: string;
  accentColor?: string;
}

export const MelSpectrumChart: React.FC<MelSpectrumChartProps> = ({
  melBandsDb,
  title,
  accentColor = '#059669',
}) => {
  const width = 460;
  const height = 128;
  const padX = 24;
  const padY = 14;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const { minDb, maxDb, pointsStr, areaStr } = useMemo(() => {
    if (!melBandsDb || melBandsDb.length === 0) {
      return { minDb: -40, maxDb: 0, pointsStr: '', areaStr: '' };
    }
    const min = Math.min(...melBandsDb);
    const max = Math.max(...melBandsDb);
    const span = Math.max(1, max - min);

    const coords = melBandsDb.map((v, i) => {
      const x = padX + (i / Math.max(1, melBandsDb.length - 1)) * plotW;
      const y = padY + plotH - ((v - min) / span) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const firstX = padX.toFixed(1);
    const lastX = (padX + plotW).toFixed(1);
    const baseY = (padY + plotH).toFixed(1);
    return {
      minDb: min,
      maxDb: max,
      pointsStr: coords.join(' '),
      areaStr: `${firstX},${baseY} ${coords.join(' ')} ${lastX},${baseY}`,
    };
  }, [melBandsDb, plotH, plotW]);

  return (
    <div className="w-full">
      <div className="flex items-center justify-between text-xs mb-1.5">
        <span className="font-medium text-slate-700">{title}</span>
        <span className="font-mono tabular-nums text-slate-500">
          {melBandsDb.length} Mel bands · {minDb.toFixed(1)} to {maxDb.toFixed(1)} dB
        </span>
      </div>
      <div className="bg-slate-50 border border-slate-200 rounded-md overflow-hidden">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block">
          <line x1={padX} y1={padY + plotH} x2={width - padX} y2={padY + plotH} stroke="#CBD5E1" strokeWidth="1" />
          <line x1={padX} y1={padY + plotH / 2} x2={width - padX} y2={padY + plotH / 2} stroke="#E2E8F0" strokeDasharray="3 3" strokeWidth="1" />
          {areaStr && <polygon points={areaStr} fill={accentColor} fillOpacity="0.12" />}
          {pointsStr && (
            <polyline
              points={pointsStr}
              fill="none"
              stroke={accentColor}
              strokeWidth="1.75"
              strokeLinejoin="round"
            />
          )}
        </svg>
      </div>
    </div>
  );
};
