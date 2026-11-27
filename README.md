# Tiltie Smart Bin — Multimodal Office Waste Classification System

**Tiltie** is a full-stack AI-enabled smart waste bin console and REST service designed for small office items (foil wrappers, sticky notes, coffee pods, apple cores, marker pens, batteries, and ambiguous composite scraps). It combines **tray computer vision** with **Mel-Frequency Cepstral Coefficients (MFCC)** extracted from impact audio and tray vibration traces to route items across four managed compartments, reject unsupported waste, escalate uncertain drops to manual review, and drive a **4×20 character hardware LCD readout**.

---

## Screenshots

### Running a Classification
End-to-end walkthrough of selecting a waste item, sending it to the classifier, and inspecting the predicted category, confidence score, routing decision, concise explanation, and simulated 4×20 hardware LCD readout:

![Running a Classification](docs/screenshots/running-a-classification.gif)

### 1. Classification Workbench & 4×20 Hardware LCD Readout
Real-time tray camera/upload view, 4-compartment actuator, 4×20 character hardware LCD readout (`Row 1` outcome + confidence, `Rows 2–4` concise reasoning), pre-flight **Health Check** bar, and synchronized impact waveform/MFCC vectors.

![Tiltie Classification Workbench](docs/screenshots/01-workbench-compartment.png)

### 2. Acoustic & Vibration Signal Lab
Interactive lab for synthesizing material impact profiles, recording microphone transients, uploading custom RIFF/WAV files, editing 1D piezo vibration arrays, and inspecting 20-band Mel spectra and 13-coefficient MFCC vectors.

![Tiltie Signal Lab](docs/screenshots/02-signal-lab.png)

### 3. Continuous Learning Training Dataset
Persistent SQLite sample archive capturing manual classifications and operator corrections alongside tray photos and MFCC descriptors, with one-click JSONL export for periodic model retraining.

![Tiltie Training Dataset](docs/screenshots/03-training-dataset.png)

### 4. API Contract, OpenAPI 3.0.3 & Python SDK Hub
Live request/response payload inspector, complete endpoint directory, automated codegen commands, and authenticated one-click downloads for `openapi.json`, `openapi.yaml`, and `tiltie_client.py`.

![Tiltie API Contract](docs/screenshots/04-api-contract.png)

---

## Core Capabilities

### Six-Outcome Classification & Disposition Flow

| Outcome | Action | Description & Routing Behavior |
| --- | --- | --- |
| `Paper` | `ACTUATE_COMPARTMENT` | Compartment 01 — Clean office paper, sticky notes, envelopes, cardboard scraps |
| `Packaging` | `ACTUATE_COMPARTMENT` | Compartment 02 — Foil wrappers, snack pouches, caps, cans, blister packs, coffee pods |
| `Organic Waste` | `ACTUATE_COMPARTMENT` | Compartment 03 — Apple cores, peels, coffee grounds/filters, tea bags, food-soiled napkins |
| `General Waste` | `ACTUATE_COMPARTMENT` | Compartment 04 — Pens, tape, broken plastics, non-food tissues, mixed non-recyclables |
| `Unsupported Waste` | `REMOVE_ITEM` | Rejects glass, batteries, e-waste, bulbs, sharps, or hazardous items with removal instructions |
| `Unclassifiable` | `MANUAL_CLASSIFICATION_REQUIRED` | Triggered when uncertain or below `confidence_threshold` (default `0.72`); prompts manual labeling |

### Multimodal Signal Processing (Real MFCC Pipeline)
- **Impact Audio (`audio/wav`)**: Decodes PCM/IEEE-float RIFF/WAV buffers (`decodeWavBase64`) and computes framing, Hann windowing, Radix-2 FFT, 20-band Mel filterbank projection, DCT-II 13-coefficient MFCCs, delta-MFCCs, spectral centroid, RMS energy, zero-crossing rate, and `-20 dB` decay time.
- **Tray Vibration Trace**: Processes 1D piezo/accelerometer numeric samples (`sample_rate_hz` + `samples[]`) through the same MFCC extractor to capture material stiffness, damping, and bounce resonance.
- **Graceful Degradation**: Supports `image` only, `image + impact_audio`, `image + vibration_trace`, and all 3 modalities together.
- **Conflict Flagging**: Detects and flags (`conflict_detected: true`) when visual appearance diverges from acoustic/vibrational physics (e.g., a metallic coffee pod paired with a heavy damp organic thud).

### Pre-Flight Health Check
- The dashboard pings `GET /api/v1/health` (`Cache-Control: no-store`) automatically on load and before every heavy classification request.
- Visual status dot paired with explicit accessible text:
  - **Green (`Server Ready`)**: Backend, SQLite store, and Gemini API key configured.
  - **Yellow (`Server Starting Up`)**: Backend/proxy still warming up; polls automatically until ready and prevents wasted image uploads.
  - **Red (`Server Unavailable`)**: Network timeout, backend error, or missing `GEMINI_API_KEY`.

### Low-Latency & Minimal-Token Optimizations
- **512px JPEG Compression**: Uploaded photos, webcam captures, and preset images are resized client-side to a maximum dimension of `512 px` at JPEG quality `0.72` (~25–45 KB), reducing upload size by ~94%.
- **Extended Reasoning Disabled**: Uses `gemini-3.1-flash-lite` by default with `ThinkingLevel.MINIMAL` (and `ThinkingLevel.LOW` when switching to `gemini-4-hydrogen`).
- **Compact Sensor Prompt**: Sends minified JSON containing the top 6 MFCC & delta coefficients (`C0–C5`), spectral centroid, RMS energy, and decay time while keeping full 13-coefficient vectors for UI charts.
- **Opt-In Grounding (`enable_grounding`)**: Disabled (`false`) by default to eliminate extra prompt tokens; when enabled, injects up to 5 recent human-verified site labels from SQLite.
- **4×20 Hardware LCD Readout**: `lcd_display` returns 4 fixed 20-character lines (`Row 1`: compartment + confidence; `Rows 2–4`: 3×20 character reasoning capped at `<= 60` ASCII characters).

### Continuous Learning Dataset
- Manual labels for `Unclassifiable` drops and operator corrections on existing classifications are stored persistently in SQLite (`node:sqlite` in `/tmp/tiltie-smart-bin/tiltie.db` or `TILTIE_DB_DIR`).
- Download the entire dataset (images, labels, notes, and MFCC metadata) as NDJSON via `GET /api/v1/samples/export` or the **Export JSONL Dataset** button.

---

## Tech Stack & Project Structure

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons
- **Backend**: Node.js 22+, Express 4, `@google/genai`, built-in `node:sqlite`
- **Documentation & Client SDKs**: OpenAPI `3.0.3` (`JSON` & `YAML`), Python `3.9+` zero-dependency SDK

```text
├── server.ts                    # Express REST API + Vite dev middleware / static prod server
├── src/
│   ├── App.tsx                  # Dashboard shell, health check loop, workbench state
│   ├── shared/types.ts          # Shared TypeScript contracts
│   ├── server/
│   │   ├── classifier.ts        # Validation, Gemini structured output, 4x20 LCD formatter
│   │   ├── mfcc.ts              # RIFF/WAV decoder, Radix-2 FFT, Mel filterbank, DCT-II MFCC
│   │   ├── db.ts                # Persistent SQLite store (labeled_samples & drop_history)
│   │   └── openapi.ts           # OpenAPI 3.0.3 spec builder & YAML serializer
│   ├── utils/
│   │   ├── audioWav.ts          # Browser WAV encoder/decoder, 512px JPEG compressor, synth
│   │   └── download.ts          # Authenticated fetch+Blob file downloader
│   └── components/              # TopBar, HealthCheckBar, TrayAndCompartmentStage, SignalCharts, etc.
├── clients/python/
│   ├── tiltie_client.py         # Zero-dependency Python 3.9+ SDK
│   ├── example_drop.py          # Runnable CLI drop example
│   └── README.md                # Python & OpenAPI codegen instructions
└── docs/
    ├── API.md                   # Complete REST API reference
    ├── openapi.json             # OpenAPI 3.0.3 JSON schema
    ├── openapi.yaml             # OpenAPI 3.0.3 YAML schema
    └── screenshots/             # UI screenshots referenced in this README
```

---

## Getting Started

### Prerequisites
- **Node.js 22.5+** (required for built-in `node:sqlite`)
- A **Gemini API key** (`GEMINI_API_KEY`)
- *(Optional)* **Python 3.9+** for running the edge client SDK (`Pillow` optional for automatic client-side 512px JPEG resizing)

### Installation & Local Run

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Copy `.env.example` to `.env` and set your API key:
   ```bash
   cp .env.example .env
   ```
   ```env
   GEMINI_API_KEY="your_gemini_api_key"
   APP_URL="http://localhost:3000"
   ```
   *(Optional)* Set `TILTIE_DB_DIR="/path/to/storage"` if you want SQLite stored in a custom directory instead of the OS temp folder.

3. **Start the development server** (serves both the React UI and REST API on port `3000`):
   ```bash
   npm run dev
   ```

4. **Type-check and build for production**:
   ```bash
   npm run lint
   npm run build
   NODE_ENV=production npm start
   ```

---

## Using the REST API & Python Client

### Zero-Dependency Python Client

Download `clients/python/tiltie_client.py` (or fetch it from `GET /api/v1/clients/python/tiltie_client.py`) and run with standard Python 3.9+:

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

if result.requires_manual_classification:
    client.save_manual_sample(
        result=result,
        assigned_label=result.suggested_compartment or "General Waste",
        image_bytes=open("tray_photo.jpg", "rb").read(),
        user_note="Verified by edge operator",
    )
```

Run the included CLI example:

```bash
python3 clients/python/example_drop.py \
  --url http://localhost:3000 \
  --image src/assets/images/waste_sticky_note_1795195516749.jpg
```

### Automated Client Code Generation (OpenAPI 3.0.3)

Use the live `GET /api/v1/openapi.json` (or `docs/openapi.json` / `docs/openapi.yaml`) with any OpenAPI generator:

```bash
# Python typed client (openapi-python-client)
pip install openapi-python-client
openapi-python-client generate --url http://localhost:3000/api/v1/openapi.json

# Multi-language SDKs (Python, TypeScript, Go, Rust, Java, C#)
npx @openapitools/openapi-generator-cli generate \
  -i http://localhost:3000/api/v1/openapi.json \
  -g python \
  -o ./generated-tiltie-sdk
```

### Key Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Uncached pre-flight readiness check |
| `POST` | `/api/v1/classify` | Classify drop image (+ optional WAV & vibration trace) |
| `POST` | `/api/v1/extract-mfcc` | Compute MFCC & spectral descriptors without calling Gemini |
| `GET` | `/api/v1/samples` | List stored manual labels & dataset metrics |
| `POST` | `/api/v1/samples` | Store manual classification or operator correction |
| `GET` | `/api/v1/samples/export` | Download full training dataset as `.jsonl` (NDJSON) |
| `DELETE` | `/api/v1/samples/:id` | Delete a stored sample |
| `GET` | `/api/v1/history` | List up to 50 recent classification events |
| `GET` | `/api/v1/openapi.json` | OpenAPI `3.0.3` specification (JSON) |
| `GET` | `/api/v1/openapi.yaml` | OpenAPI `3.0.3` specification (YAML) |
| `GET` | `/api/v1/clients/python/tiltie_client.py` | Download zero-dependency Python client module |

For full request/response schemas and error codes, see [`docs/API.md`](docs/API.md).
