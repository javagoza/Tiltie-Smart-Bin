import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Camera,
  CheckCircle2,
  HelpCircle,
  ImageOff,
  Upload,
} from 'lucide-react';
import type {
  AssignableLabel,
  ClassifyResponse,
  Compartment,
} from '../shared/types';

interface TrayAndCompartmentStageProps {
  imageUrl: string;
  imageLabel: string;
  result: ClassifyResponse | null;
  manualConfirmationMsg: string | null;
  isClassifying: boolean;
  isSavingLabel: boolean;
  errorMsg: string | null;
  onUploadImage: (file: File) => void;
  onCaptureWebcam: (dataUrl: string) => void;
  onSubmitManualLabel: (payload: {
    assignedLabel: AssignableLabel;
    itemName: string;
    userNote: string;
    source: 'manual_unclassified' | 'user_correction';
  }) => void;
}

const COMPARTMENTS: {
  id: Compartment;
  code: string;
  examples: string;
  activeBg: string;
  activeBorder: string;
  activeText: string;
}[] = [
  {
    id: 'Paper',
    code: 'COMPARTMENT 01',
    examples: 'Sticky notes, clean envelopes, cardboard',
    activeBg: 'bg-sky-50',
    activeBorder: 'border-sky-600',
    activeText: 'text-sky-900',
  },
  {
    id: 'Packaging',
    code: 'COMPARTMENT 02',
    examples: 'Foil wrappers, snack pouches, caps, pods',
    activeBg: 'bg-amber-50',
    activeBorder: 'border-amber-600',
    activeText: 'text-amber-900',
  },
  {
    id: 'Organic Waste',
    code: 'COMPARTMENT 03',
    examples: 'Apple cores, coffee grounds, soiled napkins',
    activeBg: 'bg-emerald-50',
    activeBorder: 'border-emerald-600',
    activeText: 'text-emerald-900',
  },
  {
    id: 'General Waste',
    code: 'COMPARTMENT 04',
    examples: 'Pens, tape, mixed plastics, non-food tissues',
    activeBg: 'bg-slate-100',
    activeBorder: 'border-slate-700',
    activeText: 'text-slate-900',
  },
];

const ASSIGNABLE_OPTIONS: AssignableLabel[] = [
  'Paper',
  'Packaging',
  'Organic Waste',
  'General Waste',
  'Unsupported Waste',
];

function buildClientFallbackLcd(
  result: ClassifyResponse,
): [string, string, string, string] {
  const pct = `${Math.round(result.confidence * 100)}%`;
  const tag = result.compartment.slice(0, 14);
  const spaces = Math.max(1, 20 - tag.length - pct.length);
  const row1 = `${tag}${' '.repeat(spaces)}${pct}`.slice(0, 20).padEnd(20, ' ');

  const words = (result.reasoning || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const rows: string[] = [];
  let line = '';
  for (const w of words) {
    const word = w.slice(0, 20);
    const next = line ? `${line} ${word}` : word;
    if (next.length <= 20) {
      line = next;
    } else {
      rows.push(line.padEnd(20, ' '));
      line = word;
      if (rows.length === 3) break;
    }
  }
  if (line && rows.length < 3) rows.push(line.padEnd(20, ' '));
  while (rows.length < 3) rows.push(''.padEnd(20, ' '));
  return [row1, rows[0], rows[1], rows[2]];
}

export const TrayAndCompartmentStage: React.FC<TrayAndCompartmentStageProps> = ({
  imageUrl,
  imageLabel,
  result,
  manualConfirmationMsg,
  isClassifying,
  isSavingLabel,
  errorMsg,
  onUploadImage,
  onCaptureWebcam,
  onSubmitManualLabel,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [imgError, setImgError] = useState(false);
  const [webcamOpen, setWebcamOpen] = useState(false);
  const [webcamErr, setWebcamErr] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Manual classification / correction form state
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [chosenLabel, setChosenLabel] = useState<AssignableLabel>('General Waste');
  const [itemNameInput, setItemNameInput] = useState('');
  const [userNoteInput, setUserNoteInput] = useState('');

  useEffect(() => {
    setImgError(false);
  }, [imageUrl]);

  useEffect(() => {
    if (!result) {
      setCorrectionOpen(false);
      return;
    }
    setItemNameInput(result.identified_item);
    setUserNoteInput('');
    if (result.compartment === 'Unclassifiable') {
      setChosenLabel(result.suggested_compartment ?? 'General Waste');
      setCorrectionOpen(false);
    } else {
      setChosenLabel(result.compartment);
      setCorrectionOpen(false);
    }
  }, [result]);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setWebcamOpen(false);
  };

  const openWebcam = async () => {
    setWebcamErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
      });
      streamRef.current = stream;
      setWebcamOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch (err) {
      setWebcamErr(
        err instanceof Error
          ? err.message
          : 'Camera access was denied or unavailable.',
      );
    }
  };

  const takeSnapshot = () => {
    const video = videoRef.current;
    if (!video) return;
    const srcW = video.videoWidth || 800;
    const srcH = video.videoHeight || 600;
    const scale = Math.min(1, 512 / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(video, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      setImgError(false);
      onCaptureWebcam(dataUrl);
    }
    stopStream();
  };

  const isUnclassifiable = result?.compartment === 'Unclassifiable';
  const isUnsupported = result?.compartment === 'Unsupported Waste';
  const showManualForm = Boolean(result && (isUnclassifiable || correctionOpen));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
      {/* Left: Tray Camera Feed */}
      <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-4 mb-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                Tray Optical Sensor
              </h2>
              <p className="text-xs text-slate-500 truncate mt-0.5">{imageLabel}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setImgError(false);
                    onUploadImage(file);
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Photo
              </button>
              <button
                type="button"
                onClick={webcamOpen ? stopStream : openWebcam}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                {webcamOpen ? 'Cancel' : 'Camera'}
              </button>
            </div>
          </div>

          {webcamErr && (
            <div className="mb-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-2">
              {webcamErr}
            </div>
          )}

          <div className="relative aspect-[4/3] w-full bg-slate-100 border border-slate-200 rounded-md overflow-hidden">
            {webcamOpen ? (
              <div className="relative w-full h-full">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-3 flex justify-center">
                  <button
                    type="button"
                    onClick={takeSnapshot}
                    className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md shadow-sm cursor-pointer whitespace-nowrap"
                  >
                    Capture Tray Frame
                  </button>
                </div>
              </div>
            ) : !imgError && imageUrl ? (
              <>
                <img
                  src={imageUrl}
                  alt={imageLabel}
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover"
                />
                <svg
                  aria-hidden="true"
                  viewBox="0 0 400 300"
                  className="pointer-events-none absolute inset-0 w-full h-full"
                >
                  <rect
                    x="56"
                    y="38"
                    width="288"
                    height="224"
                    fill="none"
                    stroke="rgba(15,23,42,0.22)"
                    strokeWidth="1"
                    strokeDasharray="6 6"
                  />
                  <line
                    x1="200"
                    y1="138"
                    x2="200"
                    y2="162"
                    stroke="rgba(15,23,42,0.35)"
                    strokeWidth="1"
                  />
                  <line
                    x1="188"
                    y1="150"
                    x2="212"
                    y2="150"
                    stroke="rgba(15,23,42,0.35)"
                    strokeWidth="1"
                  />
                </svg>
              </>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-slate-50 text-slate-600">
                <ImageOff className="w-8 h-8 mb-2 text-slate-400" />
                <p className="text-xs font-medium text-slate-800">
                  {imageLabel || 'No tray photo loaded'}
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">
                  Upload a JPEG or PNG photo, capture from camera, or choose a reference tray photo from the sidebar.
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Photo
                  </button>
                  <button
                    type="button"
                    onClick={openWebcam}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Use Camera
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
          <span>Modality: Vision (512px JPEG)</span>
          <span>
            {result
              ? `Grounding: ${result.grounding_samples_used} site labels`
              : 'Max 512px · q=0.72'}
          </span>
        </div>
      </div>

      {/* Right: 4-Compartment Actuator + Exception Handlers */}
      <div className="lg:col-span-6 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Compartment Routing & Decision
            </h2>
            {result && (
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {result.latency_ms} ms · {result.model_used}
              </span>
            )}
          </div>

          {errorMsg && (
            <div className="mb-4 p-3 rounded-md border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <div>
                <p className="font-semibold">Classification Request Failed</p>
                <p className="mt-0.5">{errorMsg}</p>
              </div>
            </div>
          )}

          {/* 4-Compartment Actuator Grid */}
          <div className="grid grid-cols-2 gap-2.5 mb-5">
            {COMPARTMENTS.map((comp) => {
              const isSelected = result?.compartment === comp.id;
              return (
                <div
                  key={comp.id}
                  className={`p-3 rounded-md border transition-colors ${
                    isSelected
                      ? `${comp.activeBg} ${comp.activeBorder}`
                      : 'bg-slate-50 border-slate-200 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-slate-500">
                      {comp.code}
                    </span>
                    {isSelected && (
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${comp.activeText}`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Actuated
                      </span>
                    )}
                  </div>
                  <div
                    className={`text-sm font-semibold mt-1 ${
                      isSelected ? comp.activeText : 'text-slate-800'
                    }`}
                  >
                    {comp.id}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                    {comp.examples}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Decision Readout */}
          {isClassifying ? (
            <div className="border-t border-slate-200 pt-4 space-y-3 animate-pulse">
              <div className="h-5 w-48 bg-slate-200 rounded" />
              <div className="h-4 w-full bg-slate-100 rounded" />
              <div className="h-4 w-3/4 bg-slate-100 rounded" />
            </div>
          ) : result ? (
            <div className="border-t border-slate-200 pt-4 space-y-3.5">
              <div className="flex items-baseline justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500">
                    Identified Item · Outcome:{' '}
                    <span className="font-mono font-semibold text-slate-800">
                      {result.compartment}
                    </span>
                  </div>
                  <div className="text-lg font-semibold text-slate-900 mt-0.5">
                    {result.identified_item}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs text-slate-500">Confidence</div>
                  <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                    {(result.confidence * 100).toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* Outcome 5: Unsupported Waste Banner */}
              {isUnsupported && (
                <div className="p-3.5 rounded-md border border-rose-300 bg-rose-50 text-xs text-rose-950 flex items-start gap-2.5">
                  <Ban className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
                  <div className="space-y-1">
                    <div className="font-semibold">
                      Unsupported Waste — Remove Item from Tray
                    </div>
                    <p className="leading-relaxed text-rose-900">
                      {result.disposal_instruction ||
                        'This item is not accepted by Compartments 1–4. Please remove it from the tray and deposit it at an appropriate recycling or special waste collection point.'}
                    </p>
                  </div>
                </div>
              )}

              {/* Outcome 6: Unclassifiable Warning Banner */}
              {isUnclassifiable && (
                <div className="p-3.5 rounded-md border border-amber-300 bg-amber-50 text-xs text-amber-950 flex items-start gap-2.5">
                  <HelpCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <div className="space-y-1">
                    <div className="font-semibold">
                      Unclassifiable Item — Manual Classification Required
                    </div>
                    <p className="leading-relaxed text-amber-900">
                      Confidence ({(result.confidence * 100).toFixed(1)}%) did not meet the{' '}
                      {(result.confidence_threshold * 100).toFixed(0)}% threshold or visual/sensor cues are ambiguous.
                      {result.suggested_compartment
                        ? ` Tentative suggestion: ${result.suggested_compartment}.`
                        : ''}{' '}
                      Please assign the correct category below so Tiltie can record the sample for retraining.
                    </p>
                  </div>
                </div>
              )}

              {/* Manual Classification Confirmation Message */}
              {manualConfirmationMsg && (
                <div className="p-3 rounded-md border border-emerald-300 bg-emerald-50 text-xs text-emerald-950 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  <span>{manualConfirmationMsg}</span>
                </div>
              )}

              {result.conflict_detected && (
                <div className="p-3 rounded-md border border-amber-300 bg-amber-50 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <span className="font-semibold">▲ Sensor Conflict Flagged: </span>
                    Visual features and MFCC impact signatures diverge. Verify compartment assignment.
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between text-xs text-slate-500 mb-1.5">
                  <span>4×20 Hardware LCD Readout</span>
                  <span className="font-mono tabular-nums text-slate-500">
                    Row 1 Status · Rows 2–4 Reasoning (3×20)
                  </span>
                </div>
                <div
                  role="region"
                  aria-label="4 by 20 character hardware LCD display"
                  className="bg-slate-950 border border-slate-800 rounded-md p-3 shadow-inner"
                >
                  <div className="bg-emerald-950/90 border border-emerald-800/70 rounded px-3 py-2 font-mono text-xs sm:text-sm leading-6 tracking-wider text-emerald-300 tabular-nums overflow-x-auto">
                    {(result.lcd_display ?? buildClientFallbackLcd(result)).map(
                      (line, idx) => (
                        <div
                          key={idx}
                          className={`flex items-center gap-2.5 whitespace-pre ${
                            idx === 0
                              ? 'text-emerald-200 font-semibold border-b border-emerald-800/50 pb-0.5 mb-0.5'
                              : 'text-emerald-300'
                          }`}
                        >
                          <span className="text-[10px] text-emerald-600 select-none w-4 shrink-0">
                            L{idx + 1}
                          </span>
                          <span className="w-[20ch] shrink-0">
                            {line.slice(0, 20).padEnd(20, ' ')}
                          </span>
                        </div>
                      ),
                    )}
                  </div>
                </div>
              </div>

              {/* Manual Classification / User Correction Form */}
              {showManualForm ? (
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      {isUnclassifiable
                        ? 'Assign Category Manually'
                        : 'Correct Classification & Archive Sample'}
                    </span>
                    {!isUnclassifiable && (
                      <button
                        type="button"
                        onClick={() => setCorrectionOpen(false)}
                        className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {ASSIGNABLE_OPTIONS.map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setChosenLabel(opt)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                          chosenLabel === opt
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="manual-item-name"
                        className="block text-xs text-slate-500 mb-1"
                      >
                        Item Description
                      </label>
                      <input
                        id="manual-item-name"
                        type="text"
                        value={itemNameInput}
                        onChange={(e) => setItemNameInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="manual-user-note"
                        className="block text-xs text-slate-500 mb-1"
                      >
                        Operator Note (Optional)
                      </label>
                      <input
                        id="manual-user-note"
                        type="text"
                        value={userNoteInput}
                        onChange={(e) => setUserNoteInput(e.target.value)}
                        placeholder="Material or routing note..."
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={isSavingLabel}
                    onClick={() =>
                      onSubmitManualLabel({
                        assignedLabel: chosenLabel,
                        itemName: itemNameInput.trim() || result.identified_item,
                        userNote: userNoteInput.trim(),
                        source: isUnclassifiable
                          ? 'manual_unclassified'
                          : 'user_correction',
                      })
                    }
                    className="w-full py-2 px-3 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {isSavingLabel
                      ? 'Saving Label & Image...'
                      : `Confirm "${chosenLabel}" & Save Training Sample`}
                  </button>
                </div>
              ) : (
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => setCorrectionOpen(true)}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                  >
                    Override / Correct Label for Training Dataset
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="border-t border-slate-200 pt-5 text-sm text-slate-500">
              Select an office waste specimen or upload a tray photo, toggle optional acoustic and vibration sensors, and click{' '}
              <strong className="text-slate-700 font-medium">Classify Drop</strong> to evaluate compartments 1–4, unsupported waste detection, or manual review.
            </div>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            Modalities:{' '}
            <span className="font-mono text-slate-700">
              {result ? result.modalities_used.join(' · ') : 'pending'}
            </span>
          </span>
          <span className="font-mono tabular-nums">
            {result
              ? result.action === 'REMOVE_ITEM'
                ? '✖ Remove Item'
                : result.action === 'MANUAL_CLASSIFICATION_REQUIRED'
                  ? '▲ Manual Review'
                  : result.conflict_detected
                    ? '▲ Conflict Flagged'
                    : '● Compartment Actuated'
              : '● Ready'}
          </span>
        </div>
      </div>
    </div>
  );
};
