from __future__ import annotations

import asyncio
import base64
import importlib.util
import logging
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Any, Optional

import httpx
import numpy as np
import soundfile as sf

logger = logging.getLogger(__name__)

_DEMUCS_MODEL_LOCK = threading.Lock()
_DEMUCS_MODEL: Any = None


def _get_ffmpeg() -> str:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg binary not found in PATH")
    return ffmpeg_bin


def _run_ffmpeg(args: list[str]) -> None:
    ffmpeg_bin = _get_ffmpeg()
    cmd = [ffmpeg_bin, "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *args]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg failed ({proc.returncode}): {proc.stderr.strip()}")


def _extract_audio_sync(input_media_path: Path, target_path: Path, codec: str) -> None:
    if codec == "wav":
        _run_ffmpeg(
            [
                "-i",
                str(input_media_path),
                "-vn",
                "-ac",
                "2",
                "-ar",
                "44100",
                "-c:a",
                "pcm_s16le",
                str(target_path),
            ]
        )
    else:
        _run_ffmpeg(
            [
                "-i",
                str(input_media_path),
                "-vn",
                "-ac",
                "2",
                "-ar",
                "44100",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                str(target_path),
            ]
        )


def _transcode_to_m4a_sync(src_audio: Path, dest_m4a: Path) -> None:
    dest_m4a.parent.mkdir(parents=True, exist_ok=True)
    tmp_out = dest_m4a.with_name(f".{dest_m4a.stem}.tmp.m4a")
    tmp_out.unlink(missing_ok=True)
    try:
        _run_ffmpeg(
            [
                "-i",
                str(src_audio),
                "-vn",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                str(tmp_out),
            ]
        )
        tmp_out.replace(dest_m4a)
    finally:
        tmp_out.unlink(missing_ok=True)


def _load_demucs_model() -> Any:
    global _DEMUCS_MODEL
    if _DEMUCS_MODEL is not None:
        return _DEMUCS_MODEL
    with _DEMUCS_MODEL_LOCK:
        if _DEMUCS_MODEL is not None:
            return _DEMUCS_MODEL
        from demucs.pretrained import get_model

        model = get_model("htdemucs")
        model.eval()
        _DEMUCS_MODEL = model
        return _DEMUCS_MODEL


def _separate_local_sync(input_media_path: Path, output_dir: Path) -> tuple[Path, Path]:
    if importlib.util.find_spec("demucs") is None or importlib.util.find_spec("torch") is None:
        raise RuntimeError(
            "Local stem separation requires 'demucs' and 'torch'. "
            "Configure a cloud stems provider (Replicate or fal.ai) in Settings."
        )

    import torch
    from demucs.apply import apply_model

    output_dir.mkdir(parents=True, exist_ok=True)
    inst_m4a = output_dir / "instrumental.m4a"
    voc_m4a = output_dir / "vocals.m4a"

    with tempfile.TemporaryDirectory(prefix="karaoke_stems_") as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        src_wav = tmp_dir / "source.wav"
        inst_wav = tmp_dir / "instrumental.wav"
        voc_wav = tmp_dir / "vocals.wav"

        if input_media_path.suffix.lower() == ".wav":
            # Verify sample rate / channels via ffmpeg normalization into temp wav
            _extract_audio_sync(input_media_path, src_wav, codec="wav")
        else:
            _extract_audio_sync(input_media_path, src_wav, codec="wav")

        audio_np, sample_rate = sf.read(str(src_wav), dtype="float32", always_2d=True)
        # Convert (samples, channels) -> (channels, samples)
        wav_tensor = torch.from_numpy(audio_np.T.copy())

        model = _load_demucs_model()
        if wav_tensor.shape[0] == 1 and model.audio_channels == 2:
            wav_tensor = wav_tensor.repeat(2, 1)
        elif wav_tensor.shape[0] > model.audio_channels:
            wav_tensor = wav_tensor[: model.audio_channels]

        if sample_rate != model.samplerate:
            import torch.nn.functional as F

            target_len = max(1, int(round(wav_tensor.shape[1] * model.samplerate / sample_rate)))
            wav_tensor = F.interpolate(
                wav_tensor.unsqueeze(0), size=target_len, mode="linear", align_corners=False
            ).squeeze(0)

        ref = wav_tensor.mean(0)
        ref_mean = ref.mean()
        ref_std = ref.std() + 1e-8
        norm_wav = (wav_tensor - ref_mean) / ref_std

        device = "mps" if torch.backends.mps.is_available() else "cpu"
        with torch.no_grad():
            try:
                sources = apply_model(
                    model,
                    norm_wav[None],
                    device=device,
                    split=True,
                    overlap=0.25,
                    progress=False,
                )[0]
            except RuntimeError as exc:
                if device == "mps":
                    logger.warning("Demucs MPS execution failed (%s); retrying on CPU", exc)
                    sources = apply_model(
                        model,
                        norm_wav[None],
                        device="cpu",
                        split=True,
                        overlap=0.25,
                        progress=False,
                    )[0]
                else:
                    raise

        sources = (sources.cpu() * ref_std) + ref_mean
        source_names = list(model.sources)
        if "vocals" not in source_names:
            raise RuntimeError(f"Unexpected Demucs model sources: {source_names}")
        voc_idx = source_names.index("vocals")
        vocals_tensor = sources[voc_idx]
        no_vocals_tensor = sum(
            sources[i] for i in range(len(source_names)) if i != voc_idx
        )

        voc_out = np.clip(vocals_tensor.numpy().T, -1.0, 1.0)
        inst_out = np.clip(no_vocals_tensor.numpy().T, -1.0, 1.0)
        sf.write(str(voc_wav), voc_out, model.samplerate, subtype="PCM_16")
        sf.write(str(inst_wav), inst_out, model.samplerate, subtype="PCM_16")

        _transcode_to_m4a_sync(inst_wav, inst_m4a)
        _transcode_to_m4a_sync(voc_wav, voc_m4a)

    return inst_m4a, voc_m4a


class StemSeparator:
    """Separates vocals and instrumental stems using Replicate, fal.ai, or local Demucs."""

    def __init__(self, settings_manager: Any) -> None:
        self.settings_manager = settings_manager

    def _resolve_provider(self) -> tuple[str, str, Optional[str]]:
        settings = self.settings_manager.get_settings()
        ai = settings.ai
        provider = (ai.stems_provider or "local").strip().lower()
        api_key = (ai.stems_api_key or "").strip()
        if not api_key and ai.use_shared_key:
            api_key = (ai.shared_api_key or "").strip()
        proxy = (
            self.settings_manager.get_effective_proxy()
            if hasattr(self.settings_manager, "get_effective_proxy")
            else (getattr(settings, "network_proxy", "") or "").strip() or None
        )
        if provider in ("replicate", "fal") and not api_key:
            logger.info("Stems provider '%s' has blank API key; falling back to local Demucs", provider)
            provider = "local"
        return provider, api_key, proxy

    async def separate(self, input_media_path: Path, output_dir: Path) -> tuple[Path, Path]:
        input_path = Path(input_media_path)
        out_dir = Path(output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)

        provider, api_key, proxy = self._resolve_provider()
        if provider == "replicate":
            return await self._separate_replicate(input_path, out_dir, api_key, proxy)
        if provider == "fal":
            return await self._separate_fal(input_path, out_dir, api_key, proxy)
        return await asyncio.to_thread(_separate_local_sync, input_path, out_dir)

    async def _download_and_transcode_stems(
        self,
        client: httpx.AsyncClient,
        inst_url: str,
        voc_url: str,
        output_dir: Path,
    ) -> tuple[Path, Path]:
        inst_m4a = output_dir / "instrumental.m4a"
        voc_m4a = output_dir / "vocals.m4a"

        with tempfile.TemporaryDirectory(prefix="karaoke_cloud_stems_") as tmp_dir_str:
            tmp_dir = Path(tmp_dir_str)
            inst_raw = tmp_dir / "instrumental_raw.audio"
            voc_raw = tmp_dir / "vocals_raw.audio"

            inst_resp, voc_resp = await asyncio.gather(
                client.get(inst_url, follow_redirects=True),
                client.get(voc_url, follow_redirects=True),
            )
            inst_resp.raise_for_status()
            voc_resp.raise_for_status()
            inst_raw.write_bytes(inst_resp.content)
            voc_raw.write_bytes(voc_resp.content)

            await asyncio.to_thread(_transcode_to_m4a_sync, inst_raw, inst_m4a)
            await asyncio.to_thread(_transcode_to_m4a_sync, voc_raw, voc_m4a)

        return inst_m4a, voc_m4a

    async def _separate_replicate(
        self,
        input_media_path: Path,
        output_dir: Path,
        api_key: str,
        proxy: Optional[str],
    ) -> tuple[Path, Path]:
        headers = {"Authorization": f"Bearer {api_key}"}

        with tempfile.TemporaryDirectory(prefix="karaoke_rep_in_") as tmp_dir_str:
            tmp_mp3 = Path(tmp_dir_str) / "input.mp3"
            if input_media_path.suffix.lower() in (".mp3", ".wav"):
                upload_path = input_media_path
            else:
                await asyncio.to_thread(_extract_audio_sync, input_media_path, tmp_mp3, "mp3")
                upload_path = tmp_mp3

            async with httpx.AsyncClient(timeout=120.0, proxy=proxy) as client:
                with upload_path.open("rb") as fh:
                    mime = "audio/wav" if upload_path.suffix.lower() == ".wav" else "audio/mpeg"
                    upload_resp = await client.post(
                        "https://api.replicate.com/v1/files",
                        headers=headers,
                        files={"content": (upload_path.name, fh, mime)},
                    )
                upload_resp.raise_for_status()
                audio_url = upload_resp.json()["urls"]["get"]

                model_resp = await client.get(
                    "https://api.replicate.com/v1/models/cjwbw/demucs",
                    headers=headers,
                )
                model_resp.raise_for_status()
                version_id = model_resp.json()["latest_version"]["id"]

                pred_resp = await client.post(
                    "https://api.replicate.com/v1/predictions",
                    headers={**headers, "Content-Type": "application/json"},
                    json={
                        "version": version_id,
                        "input": {
                            "audio": audio_url,
                            "model_name": "htdemucs",
                            "stem": "vocals",
                        },
                    },
                )
                pred_resp.raise_for_status()
                pred = pred_resp.json()
                poll_url = pred["urls"]["get"]

                for _ in range(180):
                    status = pred.get("status")
                    if status == "succeeded":
                        break
                    if status in ("failed", "canceled"):
                        raise RuntimeError(f"Replicate Demucs {status}: {pred.get('error')}")
                    await asyncio.sleep(2.0)
                    poll_resp = await client.get(poll_url, headers=headers)
                    poll_resp.raise_for_status()
                    pred = poll_resp.json()
                else:
                    raise TimeoutError("Replicate Demucs prediction timed out")

                output = pred.get("output") or {}
                if not isinstance(output, dict):
                    raise RuntimeError(f"Unexpected Replicate output format: {type(output)}")
                voc_url = output.get("vocals")
                inst_url = output.get("no_vocals") or output.get("instrumental") or output.get("other")
                if not voc_url or not inst_url:
                    raise RuntimeError(f"Missing stem URLs in Replicate output: {list(output.keys())}")

                return await self._download_and_transcode_stems(client, inst_url, voc_url, output_dir)

    async def _separate_fal(
        self,
        input_media_path: Path,
        output_dir: Path,
        api_key: str,
        proxy: Optional[str],
    ) -> tuple[Path, Path]:
        headers = {"Authorization": f"Key {api_key}"}

        with tempfile.TemporaryDirectory(prefix="karaoke_fal_in_") as tmp_dir_str:
            tmp_mp3 = Path(tmp_dir_str) / "input.mp3"
            if input_media_path.suffix.lower() in (".mp3", ".wav"):
                upload_path = input_media_path
            else:
                await asyncio.to_thread(_extract_audio_sync, input_media_path, tmp_mp3, "mp3")
                upload_path = tmp_mp3

            raw_bytes = upload_path.read_bytes()
            mime = "audio/wav" if upload_path.suffix.lower() == ".wav" else "audio/mpeg"
            data_uri = f"data:{mime};base64,{base64.b64encode(raw_bytes).decode('ascii')}"

        async with httpx.AsyncClient(timeout=120.0, proxy=proxy) as client:
            submit_resp = await client.post(
                "https://queue.fal.run/fal-ai/demucs",
                headers={**headers, "Content-Type": "application/json"},
                json={
                    "audio_url": data_uri,
                    "model": "htdemucs",
                    "stems": ["vocals"],
                },
            )
            submit_resp.raise_for_status()
            job = submit_resp.json()
            status_url = job["status_url"]
            response_url = job["response_url"]

            for _ in range(180):
                st_resp = await client.get(status_url, headers=headers)
                st_resp.raise_for_status()
                st_data = st_resp.json()
                status = (st_data.get("status") or "").upper()
                if status == "COMPLETED":
                    break
                if status in ("FAILED", "CANCELLED"):
                    raise RuntimeError(f"fal.ai Demucs {status}: {st_data}")
                await asyncio.sleep(2.0)
            else:
                raise TimeoutError("fal.ai Demucs request timed out")

            res_resp = await client.get(response_url, headers=headers)
            res_resp.raise_for_status()
            res_data = res_resp.json()

            def _extract_url(val: Any) -> Optional[str]:
                if isinstance(val, str):
                    return val
                if isinstance(val, dict):
                    return val.get("url")
                return None

            voc_url = _extract_url(res_data.get("vocals"))
            inst_url = (
                _extract_url(res_data.get("no_vocals"))
                or _extract_url(res_data.get("instrumental"))
                or _extract_url(res_data.get("other"))
            )
            if not voc_url or not inst_url:
                raise RuntimeError(f"Missing stem URLs in fal.ai output: {list(res_data.keys())}")

            return await self._download_and_transcode_stems(client, inst_url, voc_url, output_dir)
