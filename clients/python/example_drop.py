"""
Runnable end-to-end Python example for connecting to the Tiltie Smart Bin API.

Usage:
    python example_drop.py --url http://localhost:3000 --image ../../src/assets/images/waste_sticky_note_1795195516749.jpg
"""

from __future__ import annotations

import argparse
from pathlib import Path
from tiltie_client import TiltieApiError, TiltieClient


def main() -> None:
    parser = argparse.ArgumentParser(description="Tiltie Smart Bin Python drop client example")
    parser.add_argument("--url", default="http://localhost:3000", help="Base URL of the Tiltie server")
    parser.add_argument("--bin-id", default="tiltie-office-3f-01", help="Smart bin controller ID")
    parser.add_argument("--image", required=True, help="Path to tray JPEG or PNG image")
    parser.add_argument("--wav", default=None, help="Optional path to 16kHz mono RIFF/WAV impact clip")
    parser.add_argument("--grounding", action="store_true", help="Enable opt-in site label grounding")
    args = parser.parse_args()

    client = TiltieClient(base_url=args.url, bin_id=args.bin_id)

    print("1. Checking server readiness via GET /api/v1/health...")
    health = client.wait_until_ready(max_wait_s=15.0)
    print(f"   Ready={health.ready} ({health.latency_ms} ms, stored_samples={health.labeled_samples_count})")

    image_bytes = Path(args.image).read_bytes()
    wav_bytes = Path(args.wav).read_bytes() if args.wav else None

    print("2. Sending drop event to POST /api/v1/classify...")
    try:
        result = client.classify_drop(
            image_bytes=image_bytes,
            image_mime_type="image/png" if args.image.lower().endswith(".png") else "image/jpeg",
            audio_wav_bytes=wav_bytes,
            model="gemini-3.1-flash-lite",
            confidence_threshold=0.72,
            enable_grounding=args.grounding,
            preflight_health=False,  # already verified above
        )
    except TiltieApiError as err:
        print(f"Classification failed (HTTP {err.status_code}): {err}")
        return

    print(f"3. Identified: {result.identified_item}")
    print(f"   Outcome:    {result.compartment} ({result.confidence * 100:.1f}%)")
    print(f"   Action:     {result.action}")
    print(f"   Latency:    {result.latency_ms} ms (model={result.model_used})")
    print("   4x20 LCD:")
    for idx, line in enumerate(result.lcd_display, start=1):
        print(f"     L{idx}: [{line}]")

    if result.action == "ACTUATE_COMPARTMENT":
        print(f"-> Actuating compartment for {result.compartment}.")
    elif result.action == "REMOVE_ITEM":
        print(f"-> Unsupported Waste! {result.disposal_instruction}")
    elif result.action == "MANUAL_CLASSIFICATION_REQUIRED":
        print("-> Low confidence / Unclassifiable. Saving manual operator label example...")
        saved = client.save_manual_sample(
            result=result,
            assigned_label=result.suggested_compartment or "General Waste",
            image_bytes=image_bytes,
            user_note="Classified by Python edge operator script",
            source="manual_unclassified",
        )
        print(f"   Saved sample {saved.sample_id}: {saved.message}")


if __name__ == "__main__":
    main()
