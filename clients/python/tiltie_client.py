"""
Tiltie Smart Bin — Zero-Dependency Python Client SDK (Python 3.9+)

Uses only the Python standard library (urllib, json, base64, dataclasses) so it
works directly on laptops, edge gateways, and Raspberry Pi bin controllers
without requiring third-party pip packages.

Quickstart:
    from tiltie_client import TiltieClient

    client = TiltieClient("http://localhost:3000", bin_id="tiltie-office-3f-01")
    client.wait_until_ready()
    result = client.classify_image_file("tray_photo.jpg")
    for line in result.lcd_display:
        print(line)
"""

from __future__ import annotations

import base64
import json
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple, Union


Compartment = Literal["Paper", "General Waste", "Packaging", "Organic Waste"]
AssignableLabel = Literal[
    "Paper",
    "Packaging",
    "Organic Waste",
    "General Waste",
    "Unsupported Waste",
]
ClassificationOutcome = Literal[
    "Paper",
    "General Waste",
    "Packaging",
    "Organic Waste",
    "Unsupported Waste",
    "Unclassifiable",
]
DispositionAction = Literal[
    "ACTUATE_COMPARTMENT",
    "MANUAL_CLASSIFICATION_REQUIRED",
    "REMOVE_ITEM",
]


class TiltieApiError(Exception):
    """Raised when the Tiltie API returns an HTTP error or invalid payload."""

    def __init__(
        self,
        message: str,
        status_code: int = 0,
        upstream_status: Optional[int] = None,
        is_starting_up: bool = False,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.upstream_status = upstream_status
        self.is_starting_up = is_starting_up


@dataclass
class HealthStatus:
    status: str
    ready: bool
    service: str
    latency_ms: int
    gemini_configured: bool
    labeled_samples_count: int
    default_confidence_threshold: float
    models_supported: List[str] = field(default_factory=list)
    starting_up: bool = False


@dataclass
class ClassifyResult:
    request_id: str
    bin_id: str
    model_used: str
    latency_ms: int
    identified_item: str
    compartment: ClassificationOutcome
    action: DispositionAction
    requires_manual_classification: bool
    confidence: float
    confidence_threshold: float
    modalities_used: List[str]
    reasoning: str
    lcd_display: List[str]
    conflict_detected: bool
    grounding_samples_used: int
    suggested_compartment: Optional[AssignableLabel] = None
    disposal_instruction: Optional[str] = None
    mfcc_summary: Optional[Dict[str, Any]] = None
    raw: Dict[str, Any] = field(default_factory=dict)


@dataclass
class SaveSampleResult:
    sample_id: str
    assigned_label: AssignableLabel
    message: str
    total_samples: int
    raw: Dict[str, Any] = field(default_factory=dict)


class TiltieClient:
    """Lightweight synchronous REST client for the Tiltie Smart Bin API."""

    def __init__(
        self,
        base_url: str = "http://localhost:3000",
        bin_id: str = "tiltie-office-3f-01",
        timeout: float = 25.0,
        headers: Optional[Dict[str, str]] = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.bin_id = bin_id
        self.timeout = timeout
        self.default_headers: Dict[str, str] = {
            "Accept": "application/json",
            "User-Agent": "tiltie-python-client/1.1.0",
        }
        if headers:
            self.default_headers.update(headers)

    def _request(
        self,
        method: str,
        path: str,
        payload: Optional[Dict[str, Any]] = None,
        timeout: Optional[float] = None,
    ) -> Tuple[int, Dict[str, str], bytes]:
        url = f"{self.base_url}{path}"
        data: Optional[bytes] = None
        req_headers = dict(self.default_headers)
        if payload is not None:
            data = json.dumps(payload).encode("utf-8")
            req_headers["Content-Type"] = "application/json"

        req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
        effective_timeout = timeout if timeout is not None else self.timeout

        try:
            with urllib.request.urlopen(req, timeout=effective_timeout) as resp:
                resp_headers = {k.lower(): v for k, v in resp.headers.items()}
                return resp.status, resp_headers, resp.read()
        except urllib.error.HTTPError as exc:
            resp_headers = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
            body = exc.read()
            return exc.code, resp_headers, body
        except urllib.error.URLError as exc:
            raise TiltieApiError(f"Connection failed for {url}: {exc.reason}") from exc

    @staticmethod
    def _is_warmup_html(status: int, headers: Dict[str, str], raw_text: str) -> bool:
        ct = headers.get("content-type", "")
        return (
            "Starting Server" in raw_text
            or "Initializing dev bundler" in raw_text
            or "text/html" in ct
            or status in (502, 503, 504)
        )

    def _decode_json(
        self, status: int, headers: Dict[str, str], body: bytes
    ) -> Dict[str, Any]:
        raw_text = body.decode("utf-8", errors="replace")
        if self._is_warmup_html(status, headers, raw_text):
            raise TiltieApiError(
                "Server is still starting up (warmup page returned).",
                status_code=status,
                is_starting_up=True,
            )

        try:
            parsed = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            raise TiltieApiError(
                f"Expected JSON (HTTP {status}), received: {raw_text[:200]}",
                status_code=status,
            ) from exc

        if status >= 400:
            raise TiltieApiError(
                parsed.get("error") or f"HTTP {status} error",
                status_code=status,
                upstream_status=parsed.get("upstream_status"),
            )
        return parsed

    def health_check(self, timeout: float = 4.5) -> HealthStatus:
        """Ping GET /api/v1/health to check if the server is ready."""
        started = time.perf_counter()
        status, headers, body = self._request("GET", "/api/v1/health", timeout=timeout)
        latency_ms = max(1, int(round((time.perf_counter() - started) * 1000)))
        raw_text = body.decode("utf-8", errors="replace")

        if self._is_warmup_html(status, headers, raw_text):
            return HealthStatus(
                status="starting",
                ready=False,
                service="tiltie-smart-bin-classifier",
                latency_ms=latency_ms,
                gemini_configured=False,
                labeled_samples_count=0,
                default_confidence_threshold=0.72,
                starting_up=True,
            )

        data = self._decode_json(status, headers, body)
        return HealthStatus(
            status=str(data.get("status", "unknown")),
            ready=bool(data.get("ready", data.get("status") == "ok")),
            service=str(data.get("service", "tiltie-smart-bin-classifier")),
            latency_ms=latency_ms,
            gemini_configured=bool(data.get("gemini_configured", False)),
            labeled_samples_count=int(data.get("labeled_samples_count", 0)),
            default_confidence_threshold=float(
                data.get("default_confidence_threshold", 0.72)
            ),
            models_supported=list(data.get("models_supported", [])),
            starting_up=False,
        )

    def wait_until_ready(
        self, max_wait_s: float = 20.0, poll_interval_s: float = 1.5
    ) -> HealthStatus:
        """Poll /api/v1/health until the server reports ready=True."""
        deadline = time.monotonic() + max_wait_s
        last_error: Optional[Exception] = None
        while time.monotonic() <= deadline:
            try:
                health = self.health_check()
                if health.ready and health.gemini_configured:
                    return health
                if health.ready and not health.gemini_configured:
                    raise TiltieApiError(
                        "Server is online, but GEMINI_API_KEY is not configured.",
                        status_code=500,
                    )
            except TiltieApiError as exc:
                last_error = exc
                if not exc.is_starting_up and exc.status_code >= 400:
                    raise
            time.sleep(poll_interval_s)

        if last_error:
            raise last_error
        raise TiltieApiError(
            f"Server did not become ready within {max_wait_s:.1f}s.",
            is_starting_up=True,
        )

    @staticmethod
    def _encode_image(
        image_bytes: bytes,
        mime_type: Literal["image/jpeg", "image/png"] = "image/jpeg",
        max_dimension: int = 512,
        jpeg_quality: int = 72,
    ) -> Tuple[Literal["image/jpeg", "image/png"], str]:
        """
        Optionally downscale and JPEG-compress via Pillow if installed to minimize
        latency and tokens. Falls back cleanly to raw bytes if Pillow is absent.
        """
        try:
            import io
            from PIL import Image  # type: ignore

            with Image.open(io.BytesIO(image_bytes)) as img:
                rgb = img.convert("RGB")
                rgb.thumbnail((max_dimension, max_dimension))
                buf = io.BytesIO()
                rgb.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
                b64 = base64.b64encode(buf.getvalue()).decode("ascii")
                return "image/jpeg", b64
        except ImportError:
            b64 = base64.b64encode(image_bytes).decode("ascii")
            return mime_type, b64

    def classify_drop(
        self,
        image_bytes: bytes,
        image_mime_type: Literal["image/jpeg", "image/png"] = "image/jpeg",
        *,
        audio_wav_bytes: Optional[bytes] = None,
        audio_sample_rate_hz: int = 16000,
        vibration_samples: Optional[Sequence[float]] = None,
        vibration_sample_rate_hz: int = 1000,
        model: str = "gemini-3.1-flash-lite",
        confidence_threshold: float = 0.72,
        include_mfcc_features: bool = True,
        enable_grounding: bool = False,
        request_id: Optional[str] = None,
        preflight_health: bool = True,
        auto_compress_image: bool = True,
    ) -> ClassifyResult:
        """
        Classify a smart bin drop event.

        When preflight_health=True (default), pings /api/v1/health before
        sending the image/audio payload so cold servers never waste uploads.
        """
        if preflight_health:
            health = self.health_check()
            if health.starting_up:
                self.wait_until_ready(max_wait_s=10.0, poll_interval_s=1.5)
            elif not health.ready:
                raise TiltieApiError("Server is unavailable.", status_code=503)

        if auto_compress_image:
            final_mime, image_b64 = self._encode_image(image_bytes, image_mime_type)
        else:
            final_mime = image_mime_type
            image_b64 = base64.b64encode(image_bytes).decode("ascii")

        payload: Dict[str, Any] = {
            "request_id": request_id or f"py_{int(time.time() * 1000)}",
            "bin_id": self.bin_id,
            "image": {
                "mime_type": final_mime,
                "data_base64": image_b64,
            },
            "impact_audio": (
                {
                    "mime_type": "audio/wav",
                    "sample_rate_hz": audio_sample_rate_hz,
                    "data_base64": base64.b64encode(audio_wav_bytes).decode("ascii"),
                }
                if audio_wav_bytes is not None
                else None
            ),
            "vibration_trace": (
                {
                    "sample_rate_hz": vibration_sample_rate_hz,
                    "samples": [float(x) for x in vibration_samples],
                }
                if vibration_samples is not None
                else None
            ),
            "options": {
                "model": model,
                "include_mfcc_features": include_mfcc_features,
                "confidence_threshold": confidence_threshold,
                "enable_grounding": enable_grounding,
            },
        }

        status, headers, body = self._request("POST", "/api/v1/classify", payload=payload)
        data = self._decode_json(status, headers, body)

        return ClassifyResult(
            request_id=str(data["request_id"]),
            bin_id=str(data["bin_id"]),
            model_used=str(data["model_used"]),
            latency_ms=int(data["latency_ms"]),
            identified_item=str(data["identified_item"]),
            compartment=data["compartment"],
            action=data["action"],
            requires_manual_classification=bool(data["requires_manual_classification"]),
            confidence=float(data["confidence"]),
            confidence_threshold=float(data["confidence_threshold"]),
            modalities_used=list(data.get("modalities_used", ["image"])),
            reasoning=str(data.get("reasoning", "")),
            lcd_display=list(data.get("lcd_display", [])),
            conflict_detected=bool(data.get("conflict_detected", False)),
            grounding_samples_used=int(data.get("grounding_samples_used", 0)),
            suggested_compartment=data.get("suggested_compartment"),
            disposal_instruction=data.get("disposal_instruction"),
            mfcc_summary=data.get("mfcc_summary"),
            raw=data,
        )

    def classify_image_file(
        self,
        image_path: Union[str, Path],
        *,
        audio_wav_path: Optional[Union[str, Path]] = None,
        **kwargs: Any,
    ) -> ClassifyResult:
        """Convenience wrapper that loads image (and optional WAV file) from disk."""
        img_file = Path(image_path)
        mime: Literal["image/jpeg", "image/png"] = (
            "image/png" if img_file.suffix.lower() == ".png" else "image/jpeg"
        )
        img_bytes = img_file.read_bytes()
        wav_bytes = Path(audio_wav_path).read_bytes() if audio_wav_path else None
        return self.classify_drop(
            img_bytes,
            image_mime_type=mime,
            audio_wav_bytes=wav_bytes,
            **kwargs,
        )

    def extract_mfcc(
        self,
        *,
        audio_wav_bytes: Optional[bytes] = None,
        audio_sample_rate_hz: int = 16000,
        vibration_samples: Optional[Sequence[float]] = None,
        vibration_sample_rate_hz: int = 1000,
    ) -> Dict[str, Any]:
        """Compute MFCC features via POST /api/v1/extract-mfcc without invoking Gemini."""
        payload: Dict[str, Any] = {
            "impact_audio": (
                {
                    "mime_type": "audio/wav",
                    "sample_rate_hz": audio_sample_rate_hz,
                    "data_base64": base64.b64encode(audio_wav_bytes).decode("ascii"),
                }
                if audio_wav_bytes is not None
                else None
            ),
            "vibration_trace": (
                {
                    "sample_rate_hz": vibration_sample_rate_hz,
                    "samples": [float(x) for x in vibration_samples],
                }
                if vibration_samples is not None
                else None
            ),
        }
        status, headers, body = self._request("POST", "/api/v1/extract-mfcc", payload=payload)
        return self._decode_json(status, headers, body)

    def save_manual_sample(
        self,
        *,
        result: ClassifyResult,
        assigned_label: AssignableLabel,
        image_bytes: bytes,
        image_mime_type: Literal["image/jpeg", "image/png"] = "image/jpeg",
        item_name: Optional[str] = None,
        user_note: str = "",
        source: Literal["manual_unclassified", "user_correction"] = "manual_unclassified",
    ) -> SaveSampleResult:
        """Persist a manual classification or user correction to the SQLite dataset."""
        final_mime, image_b64 = self._encode_image(image_bytes, image_mime_type)
        payload: Dict[str, Any] = {
            "request_id": result.request_id,
            "bin_id": result.bin_id,
            "source": source,
            "original_outcome": result.compartment,
            "original_confidence": result.confidence,
            "assigned_label": assigned_label,
            "item_name": item_name or result.identified_item,
            "user_note": user_note,
            "image": {
                "mime_type": final_mime,
                "data_base64": image_b64,
            },
            "modalities_used": result.modalities_used,
            "mfcc_summary": result.mfcc_summary,
        }
        status, headers, body = self._request("POST", "/api/v1/samples", payload=payload)
        data = self._decode_json(status, headers, body)
        return SaveSampleResult(
            sample_id=str(data["sample"]["id"]),
            assigned_label=data["sample"]["assigned_label"],
            message=str(data["message"]),
            total_samples=int(data["stats"]["total_samples"]),
            raw=data,
        )

    def list_samples(self) -> Dict[str, Any]:
        """Retrieve stored labeled samples and dataset statistics."""
        status, headers, body = self._request("GET", "/api/v1/samples")
        return self._decode_json(status, headers, body)

    def export_samples_jsonl(self, output_path: Union[str, Path]) -> Path:
        """Download the labeled dataset as JSONL for periodic model retraining."""
        status, headers, body = self._request("GET", "/api/v1/samples/export")
        if status >= 400:
            self._decode_json(status, headers, body)
        out = Path(output_path)
        out.write_bytes(body)
        return out

    def delete_sample(self, sample_id: str) -> Dict[str, Any]:
        """Delete a stored training sample by ID."""
        status, headers, body = self._request("DELETE", f"/api/v1/samples/{sample_id}")
        return self._decode_json(status, headers, body)

    def get_history(self) -> List[Dict[str, Any]]:
        """Fetch recent drop classification ledger entries."""
        status, headers, body = self._request("GET", "/api/v1/history")
        data = self._decode_json(status, headers, body)
        return list(data.get("items", []))
