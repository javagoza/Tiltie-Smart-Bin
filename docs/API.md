# Tiltie Smart Bin REST API Reference

Version: `1.1.0` · OpenAPI 3.0.3: `GET /api/v1/openapi.json` · YAML: `GET /api/v1/openapi.yaml`

---

## 1. Overview & Client Setup

Tiltie exposes a JSON REST API for classifying small office waste drops using:
1. **Tray Image** (required): `image/jpeg` or `image/png` base64. For lowest latency and minimal token consumption, resize to **<= 512 px** JPEG (`quality=0.72`).
2. **Impact Audio** (optional): Mono or multi-channel RIFF/WAV base64 (`audio/wav`). Processed server-side into 13 MFCC + delta + spectral centroid descriptors.
3. **Tray Vibration Trace** (optional): 1D numeric accelerometer/piezo sample array (`sample_rate_hz` + `samples[]`). Processed server-side through the same MFCC extractor.

### Recommended Pre-Flight Pattern
Before sending image or audio payloads, call `GET /api/v1/health`.
- HTTP `200` JSON with `"ready": true` and `"gemini_configured": true` -> **Green** (ready).
- HTTP `502`/`503`/`504` or HTML `"Starting Server..."` -> **Yellow** (starting up; retry after `1.5s`).
- Network error or HTTP `500` -> **Red** (unavailable).

---

## 2. Python Integration (Fastest Path)

### A. Zero-Dependency Drop-In SDK (`clients/python/tiltie_client.py`)
Download directly from the running server (`GET /api/v1/clients/python/tiltie_client.py?download=1`) or copy `clients/python/tiltie_client.py`. Uses only Python 3.9+ stdlib (`urllib`, `json`, `base64`, `dataclasses`):

```python
from tiltie_client import TiltieClient

client = TiltieClient("http://localhost:3000", bin_id="tiltie-office-3f-01")
client.wait_until_ready()

result = client.classify_image_file(
    "tray_photo.jpg",
    model="gemini-3.1-flash-lite",
    confidence_threshold=0.72,
    enable_grounding=False,
)

print(result.compartment, result.action, f"{result.confidence:.0%}")
for line in result.lcd_display:
    print(line)

if result.action == "MANUAL_CLASSIFICATION_REQUIRED":
    client.save_manual_sample(
        result=result,
        assigned_label=result.suggested_compartment or "General Waste",
        image_bytes=open("tray_photo.jpg", "rb").read(),
        user_note="Verified by edge operator",
    )
```

### B. Automated SDK Generation (OpenAPI 3.0.3)

- **Python (`openapi-python-client`)**:
  ```bash
  pip install openapi-python-client
  openapi-python-client generate --url http://localhost:3000/api/v1/openapi.json
  ```
- **Python Pydantic Models (`datamodel-code-generator`)**:
  ```bash
  pip install datamodel-code-generator
  curl -s http://localhost:3000/api/v1/openapi.json -o docs/openapi.json
  datamodel-codegen --input docs/openapi.json --input-file-type openapi --output models.py
  ```
- **Multi-language (`openapi-generator-cli`)** — supports `python`, `typescript-fetch`, `go`, `rust`, `java`, `csharp`:
  ```bash
  npx @openapitools/openapi-generator-cli generate \
    -i http://localhost:3000/api/v1/openapi.json \
    -g python \
    -o ./generated-sdk
  ```

---

## 3. Endpoints

### `GET /api/v1/health`
Lightweight uncached readiness probe (`Cache-Control: no-store`).

**200 OK**
```json
{
  "status": "ok",
  "ready": true,
  "service": "tiltie-smart-bin-classifier",
  "timestamp": "2026-11-24T11:15:00.000Z",
  "uptime_s": 42,
  "compartments": ["Paper", "General Waste", "Packaging", "Organic Waste"],
  "special_outcomes": ["Unsupported Waste", "Unclassifiable"],
  "default_confidence_threshold": 0.72,
  "labeled_samples_count": 0,
  "models_supported": [
    "gemini-3.1-flash-lite",
    "gemini-4-hydrogen",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite"
  ],
  "gemini_configured": true
}
```

---

### `POST /api/v1/classify`
Classifies a waste drop into one of **6 outcomes** and returns a **4x20 LCD display** payload (`Row 1` = compartment/status + confidence, `Rows 2-4` = 3x20-char reasoning).

**Request Body**
```json
{
  "request_id": "req_20261124_001",
  "bin_id": "tiltie-office-3f-01",
  "image": {
    "mime_type": "image/jpeg",
    "data_base64": "<BASE64_IMAGE>"
  },
  "impact_audio": {
    "mime_type": "audio/wav",
    "sample_rate_hz": 16000,
    "data_base64": "<BASE64_WAV_OR_NULL>"
  },
  "vibration_trace": {
    "sample_rate_hz": 1000,
    "samples": [0.002, 0.014, -0.095, 0.142]
  },
  "options": {
    "model": "gemini-3.1-flash-lite",
    "include_mfcc_features": true,
    "confidence_threshold": 0.72,
    "enable_grounding": false
  }
}
```

**Optimization Defaults**
- `model`: `gemini-3.1-flash-lite` (runs with `ThinkingLevel.MINIMAL` — extended thinking disabled).
- `enable_grounding`: `false` by default; set `true` to include up to 5 recent human-labeled samples from SQLite.
- `reasoning`: Strictly capped at `<= 60` ASCII characters across 3 lines x 20 chars (`lcd_display[1..3]`).

**Outcomes & Disposition Actions**

| `compartment` | `action` | Hardware / Operator Behavior |
| --- | --- | --- |
| `Paper` | `ACTUATE_COMPARTMENT` | Route to Compartment 01 |
| `Packaging` | `ACTUATE_COMPARTMENT` | Route to Compartment 02 |
| `Organic Waste` | `ACTUATE_COMPARTMENT` | Route to Compartment 03 |
| `General Waste` | `ACTUATE_COMPARTMENT` | Route to Compartment 04 |
| `Unsupported Waste` | `REMOVE_ITEM` | Display `disposal_instruction`; do not actuate compartments |
| `Unclassifiable` | `MANUAL_CLASSIFICATION_REQUIRED` | Prompt operator; save label via `POST /api/v1/samples` |

**200 OK Response**
```json
{
  "request_id": "req_20261124_001",
  "bin_id": "tiltie-office-3f-01",
  "model_used": "gemini-3.1-flash-lite",
  "latency_ms": 840,
  "identified_item": "Crumpled aluminum foil wrapper",
  "compartment": "Packaging",
  "action": "ACTUATE_COMPARTMENT",
  "requires_manual_classification": false,
  "confidence": 0.95,
  "confidence_threshold": 0.72,
  "modalities_used": ["image", "impact_audio_mfcc", "vibration_mfcc"],
  "reasoning": "Metallic foil sheen and crisp high-freq tap.",
  "lcd_display": [
    "C02:Packaging    95%",
    "Metallic foil sheen ",
    "and crisp high-freq ",
    "tap.                "
  ],
  "conflict_detected": false,
  "grounding_samples_used": 0
}
```

---

### `POST /api/v1/extract-mfcc`
Computes real MFCC, delta-MFCC, spectral centroid, RMS energy, zero-crossing rate, and `-20 dB` decay time locally without calling Gemini.

---

### `GET /api/v1/samples` & `POST /api/v1/samples`
Persists manual classifications and user corrections (image + label + MFCC metadata) into SQLite for continuous learning and periodic retraining.

`assigned_label` enum: `Paper`, `Packaging`, `Organic Waste`, `General Waste`, `Unsupported Waste`.

### `GET /api/v1/samples/export`
Streams the full labeled dataset as `application/x-ndjson` (`.jsonl`) for model fine-tuning or offline retraining.

### `DELETE /api/v1/samples/{id}`
Removes a specific sample and returns updated `DatasetStats`.

### `GET /api/v1/history`, `GET /api/v1/history/{request_id}`, & `POST /api/v1/history/clear`
Reads or clears the audit ledger of up to 50 recent classification events. Fetching `/api/v1/history/{request_id}` returns the stored `request_payload` (original image, WAV audio, and vibration trace) for replay in the Workbench and Signal Lab.

---

## 4. Error Responses

All `/api/*` errors return JSON (`{ "error": string, "status": number, "upstream_status"?: number }`):
- `400`: Malformed JSON, missing `image`, invalid base64, malformed RIFF/WAV header, or non-finite numbers.
- `422`: Unsupported MIME type, empty `vibration_trace.samples`, or invalid `assigned_label`.
- `500`: Server error or upstream Gemini API error (`upstream_status` preserves `502`/`503`/`504`).
