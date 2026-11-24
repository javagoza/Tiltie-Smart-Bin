# Tiltie Smart Bin — Python Client & Automated SDK Generation

## Option 1: Ready-to-Use Zero-Dependency Python Client (`tiltie_client.py`)

Copy `tiltie_client.py` into your Python project (Python 3.9+, **no `pip install` required** — uses only the standard library). Optionally install `Pillow` if you want automatic client-side 512px JPEG compression before upload:

```bash
pip install Pillow  # optional, shrinks images ~94% for faster classification
```

### Minimal Usage

```python
from tiltie_client import TiltieClient

client = TiltieClient("http://localhost:3000", bin_id="tiltie-office-3f-01")

# 1. Pre-flight check before sending images
client.wait_until_ready()

# 2. Classify a tray image (with optional WAV audio & piezo vibration samples)
result = client.classify_image_file(
    "tray_photo.jpg",
    model="gemini-3.1-flash-lite",
    enable_grounding=False,
)

print(result.compartment, result.action, f"{result.confidence:.0%}")
for row in result.lcd_display:
    print(row)
```

### Run the Example Script

```bash
python example_drop.py \
  --url http://localhost:3000 \
  --image ../../src/assets/images/waste_sticky_note_1795195516749.jpg
```

---

## Option 2: Automated SDK Generation from OpenAPI 3.0.3

The server exposes live OpenAPI 3.0.3 specifications at:
- JSON: `GET /api/v1/openapi.json`
- YAML: `GET /api/v1/openapi.yaml`

### Generate a typed Python package with `openapi-python-client`

```bash
pip install openapi-python-client
openapi-python-client generate --url http://localhost:3000/api/v1/openapi.json
```

### Generate Pydantic models only with `datamodel-code-generator`

```bash
pip install datamodel-code-generator
curl -s http://localhost:3000/api/v1/openapi.json -o openapi.json
datamodel-codegen --input openapi.json --input-file-type openapi --output models.py
```

### Generate clients for any language with `openapi-generator-cli`

```bash
npx @openapitools/openapi-generator-cli generate \
  -i http://localhost:3000/api/v1/openapi.json \
  -g python \
  -o ./generated-tiltie-python-sdk
```
