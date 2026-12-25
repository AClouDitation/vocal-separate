"""Standalone Hugging Face ZeroGPU Space for Vocal Separate.

Serves both as a standalone Gradio web app and as the complete $0 cloud backend
for the Vocal Separate GitHub Pages frontend via Gradio 5 REST/SSE APIs:

GPU-accelerated endpoints (``@spaces.GPU``):
- ``/separate_stems``: 2-stem (BS-RoFormer), 4-stem (HTDemucs), and 6-stem
  (HTDemucs 6s) music source separation returning all individual WAV stems,
  a ZIP archive, and audio previews.
- ``/transcribe_whisper``: OpenAI Whisper lyrics transcription with
  anti-hallucination + RMS silence filtering, returning JSON segments and
  formatted synced LRC lyrics.

Lightweight CPU endpoints (zero GPU quota used):
- ``/download_youtube``: Extract 192 kbps MP3 from a YouTube URL via ``yt-dlp``.
- ``/search_lyrics``: Search synced/plain lyrics on LRCLIB ranked by duration.
- ``/fingerprint_lyrics``: Identify song via Shazam (``shazamio``) + LRCLIB.
"""

from __future__ import annotations

import asyncio
import gc
import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

# Disable Gradio SSR mode for smoother ZeroGPU compatibility.
os.environ.setdefault("GRADIO_SSR_MODE", "false")

# IMPORTANT: `spaces` must be imported BEFORE `torch`, `audio_separator`, or `whisper`.
import spaces  # noqa: E402, I001
import gradio as gr  # noqa: E402, I001
import requests  # noqa: E402, I001

MODEL_MAP: dict[str, str] = {
    "2stems": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
    "4stems": "htdemucs.yaml",
    "6stems": "htdemucs_6s.yaml",
}

OUTPUT_NAMES: dict[str, dict[str, str]] = {
    "2stems": {"Vocals": "vocals", "Instrumental": "accompaniment"},
    "4stems": {"Vocals": "vocals", "Drums": "drums", "Bass": "bass", "Other": "other"},
    "6stems": {
        "Vocals": "vocals",
        "Drums": "drums",
        "Bass": "bass",
        "Other": "other",
        "Guitar": "guitar",
        "Piano": "piano",
    },
}

STEM_ORDER = ["vocals", "accompaniment", "instrumental", "drums", "bass", "guitar", "piano", "other"]
WHISPER_MODELS = ("turbo", "medium", "small", "base", "tiny", "large-v3")

MODEL_DIR = Path(os.environ.get("VOCAL_SEPARATE_MODEL_DIR", "/tmp/vocal_separate_models"))
WHISPER_DIR = MODEL_DIR / "whisper"
OUTPUT_ROOT = Path(os.environ.get("VOCAL_SEPARATE_OUTPUT_DIR", "/tmp/vocal_separate_outputs"))
_JOB_TOKEN_RE = re.compile(r"^(?:sep|yt|up)_[A-Za-z0-9_-]{4,64}$")
_OUTPUT_TTL_SEC = int(os.environ.get("VOCAL_SEPARATE_OUTPUT_TTL_SEC", "600"))
_OUTPUT_MAX_BYTES = int(os.environ.get("VOCAL_SEPARATE_OUTPUT_MAX_MB", "1500")) * 1024 * 1024


def _dir_size_bytes(path: Path) -> int:
    total = 0
    try:
        for entry in path.rglob("*"):
            if entry.is_file():
                total += entry.stat().st_size
    except OSError:
        pass
    return total


def _cleanup_old_outputs(
    max_age_sec: int = _OUTPUT_TTL_SEC,
    max_total_bytes: int = _OUTPUT_MAX_BYTES,
) -> None:
    """Prune expired temporary stem/upload folders to keep Space disk usage minimal."""
    now = time.time()
    if OUTPUT_ROOT.is_dir():
        entries: list[tuple[float, int, Path]] = []
        for child in OUTPUT_ROOT.iterdir():
            if not child.is_dir():
                continue
            try:
                mtime = child.stat().st_mtime
            except OSError:
                continue
            if now - mtime > max_age_sec:
                shutil.rmtree(child, ignore_errors=True)
            else:
                entries.append((mtime, _dir_size_bytes(child), child))

        total_bytes = sum(sz for _, sz, _ in entries)
        if total_bytes > max_total_bytes:
            entries.sort(key=lambda x: x[0])  # oldest first
            for _, sz, child in entries:
                if total_bytes <= max_total_bytes:
                    break
                shutil.rmtree(child, ignore_errors=True)
                total_bytes -= sz

    # Also prune stale Gradio upload cache entries (>20 min old)
    gradio_tmp = Path(os.environ.get("GRADIO_TEMP_DIR", "/tmp/gradio"))
    if gradio_tmp.is_dir():
        for child in gradio_tmp.iterdir():
            try:
                if now - child.stat().st_mtime > max(1200, max_age_sec * 2):
                    if child.is_dir():
                        shutil.rmtree(child, ignore_errors=True)
                    else:
                        child.unlink(missing_ok=True)
            except OSError:
                pass


def _start_cleanup_daemon() -> None:
    def _loop() -> None:
        while True:
            time.sleep(300)
            try:
                _cleanup_old_outputs()
            except Exception:
                pass

    threading.Thread(target=_loop, daemon=True).start()


def cleanup_job(job_token: str) -> str:
    """Delete a temporary separation directory once the browser has cached the stems (CPU)."""
    token = (job_token or "").strip()
    if not _JOB_TOKEN_RE.match(token):
        return json.dumps({"code": 1, "msg": "Invalid job token"})
    target = (OUTPUT_ROOT / token).resolve()
    root = OUTPUT_ROOT.resolve()
    if target.parent != root or not target.is_dir():
        return json.dumps({"code": 0, "deleted": False})
    shutil.rmtree(target, ignore_errors=True)
    return json.dumps({"code": 0, "deleted": True})


def assemble_upload(chunk_paths_json: str, orig_filename: str = "audio.wav") -> tuple[str, str]:
    """Concatenate chunked uploads from Gradio temp dir into a single input file (CPU)."""
    try:
        chunk_paths = json.loads(chunk_paths_json or "[]")
    except json.JSONDecodeError as exc:
        raise gr.Error("Invalid chunk list payload.") from exc
    if not isinstance(chunk_paths, list) or not chunk_paths:
        raise gr.Error("No upload chunks provided.")
    if len(chunk_paths) > 250:
        raise gr.Error("Too many upload chunks (max 250).")

    gradio_tmp = Path(os.environ.get("GRADIO_TEMP_DIR", "/tmp/gradio")).resolve()
    resolved_chunks: list[Path] = []
    total_size = 0
    max_total_bytes = 250 * 1024 * 1024

    for raw in chunk_paths:
        if not isinstance(raw, str) or not raw.strip():
            raise gr.Error("Invalid chunk path.")
        p = Path(raw).resolve()
        try:
            p.relative_to(gradio_tmp)
        except ValueError as exc:
            raise gr.Error("Chunk path outside upload directory.") from exc
        if not p.is_file():
            raise gr.Error(f"Upload chunk missing: {p.name}")
        total_size += p.stat().st_size
        if total_size > max_total_bytes:
            raise gr.Error("Combined upload exceeds 250 MB limit.")
        resolved_chunks.append(p)

    _cleanup_old_outputs()
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    out_dir = Path(tempfile.mkdtemp(prefix="up_", dir=str(OUTPUT_ROOT)))
    raw_name = Path(orig_filename or "audio.wav").name
    ext = Path(raw_name).suffix.lower()
    if not re.match(r"^\.[a-z0-9]{1,8}$", ext):
        ext = ".bin"
    stem = _sanitize_title(Path(raw_name).stem, "upload")[:80]
    assembled = out_dir / f"{stem}{ext}"

    try:
        with assembled.open("wb") as dst:
            for chunk_path in resolved_chunks:
                with chunk_path.open("rb") as src:
                    shutil.copyfileobj(src, dst, length=1024 * 1024)
    except Exception:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise
    finally:
        for chunk_path in resolved_chunks:
            try:
                chunk_path.unlink(missing_ok=True)
            except OSError:
                pass

    return str(assembled), out_dir.name

_LRCLIB_SEARCH_URL = "https://lrclib.net/api/search"
_LRCLIB_HEADERS = {
    "User-Agent": "VocalSeparate/1.0.0 (https://github.com/AClouDitation/vocal-separate)"
}

_WHISPER_HALLUCINATION_RE = re.compile(
    r"(?:请不吝点赞|明镜与点点|打赏支持|优优独播剧场|字幕由.{0,16}提供|中文字幕|请订阅|点赞订阅"
    r"|感谢收看|谢谢观看|谢谢大家观看|未经作者授权|amara\.org|subtitles?\s+by"
    r"|thank(?:s|\s+you)\s+for\s+watching|please\s+subscribe|like\s+and\s+subscribe"
    r"|ご視聴ありがとう|チャンネル登録)",
    re.IGNORECASE,
)


def _normalize_quality(raw: str) -> str:
    return "fast" if (raw or "").strip().lower() == "fast" else "quality"


def _resolve_model_key(model_key: str) -> str:
    key = (model_key or "").strip().lower()
    return key if key in MODEL_MAP else "2stems"


def _stem_sort_key(path: Path) -> tuple[int, str]:
    stem = path.stem.lower()
    idx = STEM_ORDER.index(stem) if stem in STEM_ORDER else 99
    return (idx, stem)


def _ensure_wav_input(audio_path: str, work_dir: Path) -> str:
    """Convert video or non-WAV containers to WAV via ffmpeg if needed."""
    src = Path(audio_path)
    ext = src.suffix.lower()
    if ext == ".wav":
        return str(src)
    wav_out = work_dir / "input_converted.wav"
    cmd = ["ffmpeg", "-hide_banner", "-y", "-i", str(src)]
    if ext in {".mp4", ".mov", ".avi", ".mkv", ".mpeg", ".webm"}:
        cmd.append("-vn")
    cmd.append(str(wav_out))
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if proc.returncode == 0 and wav_out.is_file() and wav_out.stat().st_size > 0:
        return str(wav_out)
    return str(src)


def _format_lrc_timestamp(seconds: float) -> str:
    sec = max(0.0, float(seconds))
    mins = int(sec // 60)
    rem = sec - mins * 60
    return f"[{mins:02d}:{rem:05.2f}]"


def _load_mono_for_rms(audio_path: str):
    try:
        import soundfile as sf

        data, sr = sf.read(audio_path, dtype="float32", always_2d=True)
        return data.mean(axis=1), sr
    except Exception:
        return None, None


def _segment_rms(mono, sr: int | None, start: float, end: float) -> float | None:
    if mono is None or not sr:
        return None
    s_idx = max(0, int(float(start) * sr))
    e_idx = min(len(mono), int(float(end) * sr))
    if e_idx <= s_idx:
        return 0.0
    import numpy as np

    seg_audio = mono[s_idx:e_idx]
    return float(np.sqrt(np.mean(seg_audio * seg_audio)))


def _is_hallucinated_segment(seg: dict, text: str, rms: float | None) -> bool:
    if not text:
        return True
    if _WHISPER_HALLUCINATION_RE.search(text):
        return True
    no_speech = float(seg.get("no_speech_prob") or 0.0)
    avg_logprob = float(seg.get("avg_logprob") or 0.0)
    comp_ratio = float(seg.get("compression_ratio") or 0.0)
    if no_speech > 0.65:
        return True
    if no_speech > 0.4 and avg_logprob < -1.1:
        return True
    if comp_ratio > 2.4:
        return True
    if rms is not None and rms < 0.004:
        return True
    return False


def _is_youtube_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = (parsed.hostname or "").lower()
    return host in {
        "youtube.com",
        "www.youtube.com",
        "m.youtube.com",
        "music.youtube.com",
        "youtu.be",
    } or host.endswith(".youtube.com")


def _sanitize_title(title: str, fallback_id: str = "youtube_audio") -> str:
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', " ", title or "")
    s = re.sub(r"\s+", " ", s).strip(" .")
    if len(s) > 120:
        s = s[:120].rstrip(" .")
    return s or fallback_id


def _query_lrclib(query: str, duration: float | None = None) -> list[dict]:
    resp = requests.get(
        _LRCLIB_SEARCH_URL,
        params={"q": query},
        headers=_LRCLIB_HEADERS,
        timeout=10,
    )
    resp.raise_for_status()
    raw_items = resp.json()
    if not isinstance(raw_items, list):
        return []

    candidates = []
    for item in raw_items:
        synced = (item.get("syncedLyrics") or "").strip() or None
        plain = (item.get("plainLyrics") or "").strip() or None
        if not synced and not plain:
            continue
        item_dur = item.get("duration")
        dur_diff = (
            abs(float(item_dur) - float(duration))
            if (duration is not None and item_dur is not None)
            else 999.0
        )
        candidates.append(
            {
                "id": item.get("id"),
                "trackName": item.get("trackName") or "",
                "artistName": item.get("artistName") or "",
                "albumName": item.get("albumName") or "",
                "duration": item_dur,
                "syncedLyrics": synced,
                "plainLyrics": plain,
                "source": "LRCLIB",
                "_score": (
                    0 if synced else 1,
                    0 if dur_diff <= 5.0 else (1 if dur_diff <= 15.0 else 2),
                    dur_diff,
                ),
            }
        )

    candidates.sort(key=lambda c: c["_score"])
    for c in candidates:
        c.pop("_score", None)
    return candidates


def _parse_optional_float(raw: str | float | int | None) -> float | None:
    if raw in (None, "", "null"):
        return None
    try:
        return float(raw)
    except (TypeError, ValueError):
        return None


@spaces.GPU(duration=120)
def separate_stems(
    audio_path: str,
    model_key: str = "2stems",
    quality: str = "quality",
) -> tuple[list[str], str, str | None, str | None]:
    """Separate an audio/video track into 2/4/6 WAV stems using ZeroGPU acceleration."""
    if not audio_path:
        raise gr.Error("Please provide an input audio or video file.")

    import torch
    from audio_separator.separator import Separator

    _cleanup_old_outputs()
    mkey = _resolve_model_key(model_key)
    qmode = _normalize_quality(quality)
    model_filename = MODEL_MAP[mkey]

    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    out_dir = Path(tempfile.mkdtemp(prefix="sep_", dir=str(OUTPUT_ROOT)))
    job_token = out_dir.name

    prepared_input = _ensure_wav_input(audio_path, out_dir)
    use_cuda = torch.cuda.is_available()
    separator = None
    try:
        separator = Separator(
            output_dir=str(out_dir),
            model_file_dir=str(MODEL_DIR),
            output_format="WAV",
            use_autocast=use_cuda,
            use_soundfile=True,
        )
        separator.load_model(model_filename=model_filename)

        inst = getattr(separator, "model_instance", None)
        if inst is not None:
            inst.output_dir = str(out_dir)
            if hasattr(inst, "shifts"):
                inst.shifts = 1 if qmode == "fast" else 2
            elif hasattr(inst, "is_roformer"):
                inst.overlap = 2 if qmode == "fast" else 4

        outputs = separator.separate(prepared_input, OUTPUT_NAMES[mkey])
    finally:
        # Remove temporary converted input WAV and release GPU/CPU memory immediately
        converted_wav = out_dir / "input_converted.wav"
        if converted_wav.is_file():
            try:
                converted_wav.unlink()
            except OSError:
                pass
        if separator is not None:
            del separator
        gc.collect()
        if use_cuda:
            try:
                torch.cuda.empty_cache()
            except Exception:
                pass

    if not outputs:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise gr.Error(f"Model {model_filename} produced no output files.")

    resolved = [Path(p) if Path(p).is_absolute() else (out_dir / p) for p in outputs]
    existing = sorted((p for p in resolved if p.exists()), key=_stem_sort_key)
    if not existing:
        shutil.rmtree(out_dir, ignore_errors=True)
        raise gr.Error(f"Separated stem files were not found: {outputs}")

    vocals_file = next((p for p in existing if "vocal" in p.name.lower()), existing[0])
    other_file = next((p for p in existing if p != vocals_file), None)
    return (
        [str(p) for p in existing],
        job_token,
        str(vocals_file) if vocals_file else None,
        str(other_file) if other_file else None,
    )


@spaces.GPU(duration=120)
def transcribe_whisper(
    audio_path: str,
    model_name: str = "turbo",
    language: str = "",
) -> str:
    """Transcribe an audio stem into filtered Whisper segments + synced LRC (JSON)."""
    if not audio_path:
        raise gr.Error("Please provide an input audio file.")

    import torch
    import whisper

    mname = (model_name or "turbo").strip().lower()
    if mname not in WHISPER_MODELS:
        raise gr.Error(f"Unsupported Whisper model: {mname}")

    lang = (language or "").strip().lower()
    use_cuda = torch.cuda.is_available()
    WHISPER_DIR.mkdir(parents=True, exist_ok=True)
    model = None
    try:
        model = whisper.load_model(
            mname,
            device="cuda" if use_cuda else "cpu",
            download_root=str(WHISPER_DIR),
        )

        opts: dict[str, object] = {
            "fp16": use_cuda,
            "condition_on_previous_text": False,
            "no_speech_threshold": 0.6,
            "logprob_threshold": -1.0,
            "compression_ratio_threshold": 2.2,
            "word_timestamps": True,
            "hallucination_silence_threshold": 2.0,
            "verbose": False,
        }
        if lang:
            opts["language"] = lang
            if lang == "zh":
                opts["initial_prompt"] = "以下是歌曲的中文歌词。"

        result = model.transcribe(audio_path, **opts)
    finally:
        if model is not None:
            del model
        gc.collect()
        if use_cuda:
            try:
                torch.cuda.empty_cache()
            except Exception:
                pass
    mono, sr = _load_mono_for_rms(audio_path)

    segments = []
    lrc_lines = []
    plain_lines = []
    for seg in result.get("segments") or []:
        text = (seg.get("text") or "").strip()
        start = float(seg.get("start") or 0.0)
        end = float(seg.get("end") or 0.0)
        rms = _segment_rms(mono, sr, start, end)
        if _is_hallucinated_segment(seg, text, rms):
            continue
        segments.append(
            {
                "start": start,
                "end": end,
                "text": text,
                "no_speech_prob": float(seg.get("no_speech_prob") or 0.0),
                "avg_logprob": float(seg.get("avg_logprob") or 0.0),
                "compression_ratio": float(seg.get("compression_ratio") or 0.0),
            }
        )
        lrc_lines.append(f"{_format_lrc_timestamp(start)} {text}")
        plain_lines.append(text)

    return json.dumps(
        {
            "language": result.get("language") or lang or "",
            "segments": segments,
            "syncedLyrics": "\n".join(lrc_lines) if lrc_lines else None,
            "plainLyrics": "\n".join(plain_lines) if plain_lines else None,
            "line_count": len(lrc_lines),
        },
        ensure_ascii=False,
    )


def download_youtube(url: str) -> tuple[str | None, str]:
    """Download audio from a YouTube URL as a 192 kbps MP3 (runs on CPU, 0 GPU quota)."""
    cleaned_url = (url or "").strip()
    if not cleaned_url or not _is_youtube_url(cleaned_url):
        return None, json.dumps(
            {
                "code": 1,
                "msg": "Please enter a valid YouTube URL (youtube.com or youtu.be).",
            }
        )

    import yt_dlp

    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    out_dir = Path(tempfile.mkdtemp(prefix="yt_", dir=str(OUTPUT_ROOT)))
    cookie_file: Path | None = None

    try:
        common_opts: dict[str, object] = {
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "extractor_args": {
                "youtube": {
                    "player_client": ["android_vr", "tv", "web"],
                }
            },
        }
        yt_proxy = os.environ.get("YT_PROXY", "").strip()
        if yt_proxy:
            common_opts["proxy"] = yt_proxy

        yt_cookies = os.environ.get("YT_COOKIES", "").strip()
        if yt_cookies:
            cookie_file = out_dir / "cookies.txt"
            cookie_file.write_text(yt_cookies + "\n", encoding="utf-8")
            common_opts["cookiefile"] = str(cookie_file)

        meta_opts = {**common_opts, "skip_download": True}
        with yt_dlp.YoutubeDL(meta_opts) as ydl:
            info = ydl.extract_info(cleaned_url, download=False)
        if not info:
            return None, json.dumps(
                {"code": 1, "msg": "Could not read video metadata from YouTube."}
            )

        video_id = info.get("id") or "youtube_audio"
        safe_title = _sanitize_title(info.get("title") or video_id, fallback_id=video_id)
        uploader = info.get("uploader") or info.get("channel") or ""
        duration = info.get("duration")

        dl_opts = {
            **common_opts,
            "format": "bestaudio/best",
            "outtmpl": str(out_dir / "audio.%(ext)s"),
            "postprocessors": [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "192",
                }
            ],
        }
        with yt_dlp.YoutubeDL(dl_opts) as ydl:
            ydl.download([cleaned_url])

        produced = out_dir / "audio.mp3"
        if not produced.is_file():
            mp3s = list(out_dir.glob("*.mp3"))
            if not mp3s:
                return None, json.dumps(
                    {"code": 1, "msg": "MP3 conversion did not produce an output file."}
                )
            produced = mp3s[0]

        mp3_name = f"{safe_title}.mp3"
        final_mp3 = out_dir / mp3_name
        shutil.move(str(produced), str(final_mp3))

        meta = {
            "code": 0,
            "title": safe_title,
            "uploader": uploader,
            "duration": duration,
            "mp3_name": mp3_name,
        }
        return str(final_mp3), json.dumps(meta, ensure_ascii=False)
    except Exception as exc:
        err_text = str(exc)
        low = err_text.lower()
        if "sign in to confirm" in low or "not a bot" in low or "cookies" in low:
            msg = (
                "YouTube blocked this Hugging Face cloud IP (bot verification). "
                "Please download the MP3 locally and drop it into the upload area above "
                "(or add a YT_PROXY / YT_COOKIES secret in HF Space Settings)."
            )
        else:
            msg = f"YouTube download failed: {err_text}"
        return None, json.dumps({"code": 1, "msg": msg}, ensure_ascii=False)
    finally:
        if cookie_file and cookie_file.exists():
            try:
                cookie_file.unlink()
            except OSError:
                pass


def search_lyrics(query: str, duration_str: str = "") -> str:
    """Search LRCLIB for synced/plain lyrics (runs on CPU, 0 GPU quota)."""
    q = (query or "").strip()
    if not q:
        return json.dumps({"code": 1, "msg": "Search query is required", "results": []})
    duration = _parse_optional_float(duration_str)
    try:
        results = _query_lrclib(q, duration)
        return json.dumps({"code": 0, "results": results}, ensure_ascii=False)
    except Exception as exc:
        return json.dumps(
            {"code": 1, "msg": f"Lyrics lookup failed: {exc}", "results": []},
            ensure_ascii=False,
        )


def fingerprint_lyrics(audio_path: str, duration_str: str = "") -> str:
    """Identify a song via Shazam audio fingerprint and fetch LRCLIB lyrics (CPU)."""
    if not audio_path:
        return json.dumps(
            {"code": 1, "msg": "No audio file available to fingerprint", "results": []}
        )

    duration = _parse_optional_float(duration_str)

    async def _recognize(path: str):
        from shazamio import Shazam

        async with Shazam() as shazam:
            return await shazam.recognize(path)

    try:
        out = asyncio.run(_recognize(audio_path))
    except Exception as exc:
        return json.dumps(
            {"code": 1, "msg": f"Audio fingerprinting failed: {exc}", "results": []},
            ensure_ascii=False,
        )

    track_info = (out or {}).get("track") or {}
    title = (track_info.get("title") or "").strip()
    artist = (track_info.get("subtitle") or "").strip()
    if not title:
        return json.dumps(
            {
                "code": 1,
                "msg": "Audio fingerprint did not match any known song. Try Whisper instead.",
                "results": [],
            },
            ensure_ascii=False,
        )

    shazam_plain = None
    for sec in track_info.get("sections") or []:
        if sec.get("type") == "LYRICS" and sec.get("text"):
            shazam_plain = "\n".join(sec["text"]).strip()
            break

    query = f"{title} {artist}".strip()
    results: list[dict] = []
    try:
        results = _query_lrclib(query, duration)
        if not results and artist:
            results = _query_lrclib(title, duration)
        for item in results:
            item["source"] = "Shazam + LRCLIB"
    except Exception:
        pass

    if shazam_plain:
        results.append(
            {
                "id": f"shazam:{track_info.get('key', title)}",
                "trackName": title,
                "artistName": artist,
                "albumName": "",
                "duration": duration,
                "syncedLyrics": None,
                "plainLyrics": shazam_plain,
                "source": "Shazam",
            }
        )

    return json.dumps(
        {
            "code": 0,
            "identified": {"title": title, "artist": artist},
            "query": query,
            "results": results,
        },
        ensure_ascii=False,
    )


with gr.Blocks(title="Vocal Separate · ZeroGPU Worker") as demo:
    gr.Markdown(
        "# Vocal Separate · ZeroGPU Backend\n"
        "GPU-accelerated stem separation (`BS-RoFormer` 2-stem, `HTDemucs` 4-stem, "
        "`HTDemucs 6s` 6-stem), OpenAI Whisper lyrics transcription, YouTube MP3 import, "
        "LRCLIB search, and Shazam audio fingerprinting.\n\n"
        "Use the full interactive multi-stem mixer at "
        "[aclouditation.github.io/vocal-separate](https://aclouditation.github.io/vocal-separate/) "
        "or test endpoints directly below."
    )

    with gr.Tab("Stem Separation"):
        with gr.Row():
            sep_in = gr.File(label="Input Audio / Video", type="filepath")
            with gr.Column():
                sep_model = gr.Dropdown(
                    choices=list(MODEL_MAP.keys()),
                    value="2stems",
                    label="Separation Model",
                )
                sep_quality = gr.Radio(
                    choices=["quality", "fast"],
                    value="quality",
                    label="Quality Preset",
                )
                sep_btn = gr.Button("Separate Stems", variant="primary")
        with gr.Row():
            sep_stems = gr.Files(label="Separated Stems (WAV)")
            sep_job_token = gr.Textbox(label="Temp Job Token", visible=False)
        with gr.Row():
            sep_vocals = gr.Audio(label="Vocals Preview (WAV)", type="filepath")
            sep_other = gr.Audio(label="Accompaniment / Second Stem (WAV)", type="filepath")

        sep_btn.click(
            fn=separate_stems,
            inputs=[sep_in, sep_model, sep_quality],
            outputs=[sep_stems, sep_job_token, sep_vocals, sep_other],
            api_name="separate_stems",
        )

    with gr.Tab("Whisper Lyrics Transcription"):
        with gr.Row():
            wh_in = gr.File(label="Vocal Stem Audio", type="filepath")
            with gr.Column():
                wh_model = gr.Dropdown(
                    choices=list(WHISPER_MODELS),
                    value="turbo",
                    label="Whisper Model",
                )
                wh_lang = gr.Textbox(
                    value="",
                    label="Language Code (optional, e.g. zh, en, ja, ko)",
                )
                wh_btn = gr.Button("Transcribe", variant="primary")
        wh_out = gr.Code(label="Whisper Segments + LRC JSON", language="json")

        wh_btn.click(
            fn=transcribe_whisper,
            inputs=[wh_in, wh_model, wh_lang],
            outputs=[wh_out],
            api_name="transcribe_whisper",
        )

    with gr.Tab("YouTube & Lyrics Tools (CPU)"):
        with gr.Row():
            yt_url = gr.Textbox(label="YouTube URL")
            yt_btn = gr.Button("Download MP3")
        with gr.Row():
            yt_file = gr.File(label="Extracted MP3")
            yt_meta = gr.Code(label="Metadata JSON", language="json")
        yt_btn.click(
            fn=download_youtube,
            inputs=[yt_url],
            outputs=[yt_file, yt_meta],
            api_name="download_youtube",
        )

        with gr.Row():
            lrc_q = gr.Textbox(label="LRCLIB Search Query")
            lrc_dur = gr.Textbox(value="", label="Duration (sec, optional)")
            lrc_btn = gr.Button("Search LRCLIB")
        lrc_out = gr.Code(label="LRCLIB Results JSON", language="json")
        lrc_btn.click(
            fn=search_lyrics,
            inputs=[lrc_q, lrc_dur],
            outputs=[lrc_out],
            api_name="search_lyrics",
        )

        with gr.Row():
            fp_in = gr.File(label="Audio to Fingerprint (Shazam)", type="filepath")
            fp_dur = gr.Textbox(value="", label="Duration (sec, optional)")
            fp_btn = gr.Button("Identify & Fetch Lyrics")
        fp_out = gr.Code(label="Fingerprint Results JSON", language="json")
        fp_btn.click(
            fn=fingerprint_lyrics,
            inputs=[fp_in, fp_dur],
            outputs=[fp_out],
            api_name="fingerprint_lyrics",
        )

        # Hidden cleanup hook called by the browser once stems are saved to IndexedDB
        cleanup_in = gr.Textbox(visible=False)
        cleanup_out = gr.Textbox(visible=False)
        cleanup_btn = gr.Button("Cleanup Temp Job", visible=False)
        cleanup_btn.click(
            fn=cleanup_job,
            inputs=[cleanup_in],
            outputs=[cleanup_out],
            api_name="cleanup_job",
        )

        # Hidden chunk assembly hook for resilient mobile / cross-border chunked uploads
        asm_chunks_in = gr.Textbox(visible=False)
        asm_name_in = gr.Textbox(visible=False)
        asm_file_out = gr.File(visible=False)
        asm_token_out = gr.Textbox(visible=False)
        asm_btn = gr.Button("Assemble Chunked Upload", visible=False)
        asm_btn.click(
            fn=assemble_upload,
            inputs=[asm_chunks_in, asm_name_in],
            outputs=[asm_file_out, asm_token_out],
            api_name="assemble_upload",
        )

    gr.Markdown(
        "---\n"
        "**Disclaimer:** For personal study, music practice, and research only. "
        "You are solely responsible for ensuring you own or have permission to process "
        "any uploaded audio or YouTube URLs. Provided *AS IS* without warranty under "
        "the MIT + NO CLAUDE License (MITNC-1.0 · LicenseRef-MITNC-1.0)."
    )


if __name__ == "__main__":
    _start_cleanup_daemon()
    demo.queue(max_size=16).launch(ssr_mode=False)
