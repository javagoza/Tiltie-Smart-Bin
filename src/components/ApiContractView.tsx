import React, { useState } from 'react';
import { AlertTriangle, Check, Copy, Download } from 'lucide-react';
import type { ClassifyRequest, ClassifyResponse } from '../shared/types';
import { downloadApiFile } from '../utils/download';

interface ApiContractViewProps {
  lastRequest: ClassifyRequest | null;
  lastResponse: ClassifyResponse | null;
  systemInstruction: string;
}

const ENDPOINTS = [
  {
    method: 'GET',
    path: '/api/v1/health',
    purpose: 'Pre-flight readiness check (uncached)',
    output: '200 JSON',
  },
  {
    method: 'POST',
    path: '/api/v1/classify',
    purpose: 'Multimodal drop classification + 4×20 LCD',
    output: '200 JSON',
  },
  {
    method: 'POST',
    path: '/api/v1/extract-mfcc',
    purpose: 'Standalone audio/vibration MFCC extractor',
    output: '200 JSON',
  },
  {
    method: 'GET',
    path: '/api/v1/samples',
    purpose: 'List labeled samples & dataset metrics',
    output: '200 JSON',
  },
  {
    method: 'POST',
    path: '/api/v1/samples',
    purpose: 'Persist manual label or user correction',
    output: '201 JSON',
  },
  {
    method: 'GET',
    path: '/api/v1/samples/export',
    purpose: 'Export full training dataset (images + labels)',
    output: 'NDJSON',
  },
  {
    method: 'DELETE',
    path: '/api/v1/samples/:id',
    purpose: 'Delete a stored training sample',
    output: '200 JSON',
  },
  {
    method: 'GET',
    path: '/api/v1/history',
    purpose: 'Fetch last 50 classification drop events',
    output: '200 JSON',
  },
  {
    method: 'GET',
    path: '/api/v1/history/:requestId',
    purpose: 'Fetch stored image, audio & vibration payload for a drop',
    output: '200 JSON',
  },
  {
    method: 'GET',
    path: '/api/v1/openapi.json',
    purpose: 'OpenAPI 3.0.3 schema (automated codegen)',
    output: 'JSON',
  },
  {
    method: 'GET',
    path: '/api/v1/openapi.yaml',
    purpose: 'OpenAPI 3.0.3 schema in YAML format',
    output: 'YAML',
  },
  {
    method: 'GET',
    path: '/api/v1/clients/python/tiltie_client.py',
    purpose: 'Zero-dependency Python 3.9+ SDK module',
    output: 'Python',
  },
] as const;

type SnippetTab = 'python' | 'codegen' | 'curl';

export const ApiContractView: React.FC<ApiContractViewProps> = ({
  lastRequest,
  lastResponse,
  systemInstruction,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('python');
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const sanitizedRequest = lastRequest
    ? {
        ...lastRequest,
        image: {
          mime_type: lastRequest.image.mime_type,
          data_base64: `<${lastRequest.image.data_base64.length} chars base64>`,
        },
        impact_audio: lastRequest.impact_audio?.data_base64
          ? {
              ...lastRequest.impact_audio,
              data_base64: `<${lastRequest.impact_audio.data_base64.length} chars base64>`,
            }
          : null,
        vibration_trace: lastRequest.vibration_trace
          ? {
              sample_rate_hz: lastRequest.vibration_trace.sample_rate_hz,
              samples: [
                ...lastRequest.vibration_trace.samples.slice(0, 6),
                `... (${lastRequest.vibration_trace.samples.length} total samples)`,
              ],
            }
          : null,
      }
    : {
        request_id: 'req_20261124_001',
        bin_id: 'tiltie-office-3f-01',
        image: {
          mime_type: 'image/jpeg',
          data_base64: '<BASE64_512PX_JPEG>',
        },
        impact_audio: {
          mime_type: 'audio/wav',
          sample_rate_hz: 16000,
          data_base64: '<BASE64_ENCODED_WAV_OR_NULL>',
        },
        vibration_trace: {
          sample_rate_hz: 1000,
          samples: [0.01, -0.02, 0.14, -0.09],
        },
        options: {
          model: 'gemini-3.1-flash-lite',
          include_mfcc_features: true,
          confidence_threshold: 0.72,
          enable_grounding: false,
        },
      };

  const pythonSnippet = `from pathlib import Path
from tiltie_client import TiltieClient

client = TiltieClient("${origin}", bin_id="tiltie-office-3f-01")
client.wait_until_ready()

result = client.classify_image_file(
    Path("tray_photo.jpg"),
    model="gemini-3.1-flash-lite",
    confidence_threshold=0.72,
    enable_grounding=False,
)

print(result.compartment, result.action, f"{result.confidence:.0%}")
for row in result.lcd_display:
    print(row)

if result.requires_manual_classification:
    client.save_manual_sample(
        result=result,
        assigned_label=result.suggested_compartment or "General Waste",
        image_bytes=Path("tray_photo.jpg").read_bytes(),
    )`;

  const codegenSnippet = `# 1. Download zero-dependency Python client directly
curl -sL "${origin}/api/v1/clients/python/tiltie_client.py" -o tiltie_client.py

# 2. Or generate a full typed Python SDK from OpenAPI 3.0.3
pip install openapi-python-client
openapi-python-client generate --url "${origin}/api/v1/openapi.json"

# 3. Or generate Pydantic models / multi-language clients (Python, Go, TS, Rust)
npx @openapitools/openapi-generator-cli generate \\
  -i "${origin}/api/v1/openapi.json" \\
  -g python \\
  -o ./tiltie-python-sdk`;

  const curlCommand = `curl -s "${origin}/api/v1/health" && \\
curl -X POST "${origin}/api/v1/classify" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(sanitizedRequest)}'`;

  const activeSnippet =
    snippetTab === 'python'
      ? pythonSnippet
      : snippetTab === 'codegen'
        ? codegenSnippet
        : curlCommand;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleDownload = async (
    key: string,
    url: string,
    filename: string,
    mimeType: string,
  ) => {
    setDownloadErr(null);
    setDownloadingKey(key);
    try {
      await downloadApiFile(url, filename, mimeType);
    } catch (err) {
      setDownloadErr(
        err instanceof Error ? err.message : `Failed to download ${filename}.`,
      );
    } finally {
      setDownloadingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* OpenAPI & Automated SDK Downloads */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h1 className="text-base font-semibold text-slate-900">
              REST API Documentation, OpenAPI 3.0.3 & Python SDK
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Machine-readable schemas for automated client generators plus a zero-dependency Python 3.9+ client.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={downloadingKey !== null}
              onClick={() =>
                void handleDownload(
                  'json',
                  '/api/v1/openapi.json',
                  'tiltie-openapi.json',
                  'application/json; charset=utf-8',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-60 border border-slate-200 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingKey === 'json' ? 'Downloading...' : 'openapi.json'}
            </button>
            <button
              type="button"
              disabled={downloadingKey !== null}
              onClick={() =>
                void handleDownload(
                  'yaml',
                  '/api/v1/openapi.yaml',
                  'tiltie-openapi.yaml',
                  'application/yaml; charset=utf-8',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 disabled:opacity-60 border border-slate-200 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingKey === 'yaml' ? 'Downloading...' : 'openapi.yaml'}
            </button>
            <button
              type="button"
              disabled={downloadingKey !== null}
              onClick={() =>
                void handleDownload(
                  'python',
                  '/api/v1/clients/python/tiltie_client.py',
                  'tiltie_client.py',
                  'text/x-python; charset=utf-8',
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-400 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {downloadingKey === 'python' ? 'Downloading...' : 'tiltie_client.py'}
            </button>
          </div>
        </div>

        {downloadErr && (
          <div className="mt-4 p-3 rounded-md border border-rose-200 bg-rose-50 text-xs text-rose-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{downloadErr}</span>
          </div>
        )}

        {/* Client Quickstart Tabs */}
        <div className="pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'python', label: 'Python SDK' },
                  { id: 'codegen', label: 'OpenAPI Codegen' },
                  { id: 'curl', label: 'cURL' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSnippetTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    snippetTab === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void copyText('snippet', activeSnippet)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              {copiedKey === 'snippet' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Snippet
                </>
              )}
            </button>
          </div>

          <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
            {activeSnippet}
          </pre>
        </div>

        {/* Live Request & Response Payloads */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-5">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xs font-semibold text-slate-800">
                {lastRequest
                  ? 'Latest Request Payload (Sanitized)'
                  : 'Example Request Schema'}
              </h2>
              <span className="text-xs font-mono text-slate-500">
                image required · audio/vib optional
              </span>
            </div>
            <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto max-h-96 leading-relaxed">
              {JSON.stringify(sanitizedRequest, null, 2)}
            </pre>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xs font-semibold text-slate-800">
                {lastResponse ? 'Latest 200 OK Response' : 'Example 200 OK Response'}
              </h2>
              <span className="text-xs font-mono text-emerald-700">200 OK</span>
            </div>
            <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto max-h-96 leading-relaxed">
              {JSON.stringify(
                lastResponse || {
                  request_id: 'req_20261124_001',
                  identified_item: 'used AA alkaline battery',
                  compartment: 'Unsupported Waste',
                  action: 'REMOVE_ITEM',
                  requires_manual_classification: false,
                  disposal_instruction:
                    'Please remove the AA battery from the tray and deposit it at a designated battery or e-waste recycling point.',
                  confidence: 0.97,
                  confidence_threshold: 0.72,
                  modalities_used: ['image', 'impact_audio_mfcc', 'vibration_mfcc'],
                  reasoning: 'Cylindrical AA battery; unsupported special e-waste.',
                  lcd_display: [
                    'REMOVE:Unsup     97%',
                    'Cylindrical AA      ',
                    'battery; unsupported',
                    'special e-waste.    ',
                  ],
                  conflict_detected: false,
                  grounding_samples_used: 0,
                },
                null,
                2,
              )}
            </pre>
          </div>
        </div>
      </div>

      {/* Complete Endpoint Directory */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 mb-3">
          Endpoint Directory
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 font-medium">
                <th className="py-2 pr-4">Method</th>
                <th className="py-2 pr-4">Path</th>
                <th className="py-2 pr-4">Purpose</th>
                <th className="py-2 text-right">Format</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ENDPOINTS.map((ep) => (
                <tr key={`${ep.method}-${ep.path}`} className="hover:bg-slate-50">
                  <td className="py-2 pr-4 font-mono font-semibold text-emerald-700 whitespace-nowrap">
                    {ep.method}
                  </td>
                  <td className="py-2 pr-4 font-mono text-slate-900 whitespace-nowrap">
                    {ep.path}
                  </td>
                  <td className="py-2 pr-4 text-slate-600">{ep.purpose}</td>
                  <td className="py-2 text-right font-mono text-slate-500 whitespace-nowrap">
                    {ep.output}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Disposition Actions & System Instruction */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">
            Disposition Actions & Error Codes
          </h2>
          <div className="divide-y divide-slate-100 text-xs">
            <div className="py-2.5 flex items-start gap-3">
              <span className="font-mono font-semibold text-emerald-700 w-40 shrink-0">
                ACTUATE_COMPARTMENT
              </span>
              <p className="text-slate-600">
                Confidence meets threshold; actuate Compartment 01–04 (`Paper`, `Packaging`, `Organic Waste`, `General Waste`).
              </p>
            </div>
            <div className="py-2.5 flex items-start gap-3">
              <span className="font-mono font-semibold text-amber-700 w-40 shrink-0">
                MANUAL_REVIEW
              </span>
              <p className="text-slate-600">
                Returned as `Unclassifiable` when uncertain or below threshold; prompt user and persist label via `POST /api/v1/samples`.
              </p>
            </div>
            <div className="py-2.5 flex items-start gap-3">
              <span className="font-mono font-semibold text-rose-700 w-40 shrink-0">
                REMOVE_ITEM
              </span>
              <p className="text-slate-600">
                Returned as `Unsupported Waste` (glass, batteries, special waste); instruct user to remove item and use proper recycling point.
              </p>
            </div>
            <div className="py-2.5 flex items-start gap-3">
              <span className="font-mono font-semibold text-slate-900 w-40 shrink-0 tabular-nums">
                400 / 422 / 500
              </span>
              <p className="text-slate-600">
                Validation errors (malformed image/WAV/samples) or upstream Gemini API errors.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5">
          <h2 className="text-sm font-semibold text-slate-900 mb-3">
            Active Gemini System Instruction (6 Outcomes)
          </h2>
          <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-700 whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto">
            {systemInstruction}
          </pre>
        </div>
      </div>
    </div>
  );
};
