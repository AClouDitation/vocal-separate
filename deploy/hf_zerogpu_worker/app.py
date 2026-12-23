"""Standalone Hugging Face ZeroGPU Space for Vocal Separate.

Exposes two Gradio API endpoints accelerated by Hugging Face ZeroGPU:
- ``/separate_stems``: 2-stem (BS-RoFormer), 4-stem (HTDemucs), and 6-stem
  (HTDemucs 6s) music source separation returning a ZIP of all WAV stems plus
  preview audio players.
- ``/transcribe_whisper``: OpenAI Whisper lyrics transcription returning JSON
  segments + detected language.

Called remotely by the Vocal Separate Flask API Space via ``gradio_client``
when ``VOCAL_SEPARATE_GPU_SPACE`` is configured, and also usable directly in
the browser as a standalone Gradio app.
"""

from __future__ import annotations

import json
import os
import tempfile
import zipfile
from pathlib import Path

# Disable Gradio SSR mode for smoother ZeroGPU compatibility.
os.environ.setdefault("GRADIO_SSR_MODE", "false")

# IMPORTANT: `spaces` must be imported BEFORE `torch`, `audio_separator`, or `whisper`.
import spaces  # noqa: E402, I001
import gradio as gr  # noqa: E402, I001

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

WHISPER_MODELS = ("turbo", "medium", "small", "base", "tiny", "large-v3")

MODEL_DIR = Path(os.environ.get("VOCAL_SEPARATE_MODEL_DIR", "/tmp/vocal_separate_models"))
WHISPER_DIR = MODEL_DIR / "whisper"
OUTPUT_ROOT = Path(os.environ.get("VOCAL_SEPARATE_OUTPUT_DIR", "/tmp/vocal_separate_outputs"))


def _normalize_quality(raw: str) -> str:
    return "fast" if (raw or "").strip().lower() == "fast" else "quality"


def _resolve_model_key(model_key: str) -> str:
    key = (model_key or "").strip().lower()
    return key if key in MODEL_MAP else "2stems"


@spaces.GPU(duration=120)
def separate_stems(
    audio_path: str,
    model_key: str = "2stems",
    quality: str = "quality",
) -> tuple[str, str | None, str | None]:
    """Separate an audio track into 2/4/6 stems using ZeroGPU acceleration."""
    if not audio_path:
        raise gr.Error("Please provide an input audio file.")

    import torch
    from audio_separator.separator import Separator

    mkey = _resolve_model_key(model_key)
    qmode = _normalize_quality(quality)
    model_filename = MODEL_MAP[mkey]

    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    out_dir = Path(tempfile.mkdtemp(prefix="sep_", dir=str(OUTPUT_ROOT)))

    use_cuda = torch.cuda.is_available()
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

    outputs = separator.separate(audio_path, OUTPUT_NAMES[mkey])
    if not outputs:
        raise gr.Error(f"Model {model_filename} produced no output files.")

    resolved = [Path(p) if Path(p).is_absolute() else (out_dir / p) for p in outputs]
    existing = [p for p in resolved if p.exists()]
    if not existing:
        raise gr.Error(f"Separated stem files were not found: {outputs}")

    zip_path = out_dir / f"stems_{mkey}.zip"
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for stem_path in existing:
            zf.write(stem_path, arcname=stem_path.name)

    vocals_file = next((p for p in existing if "vocal" in p.name.lower()), existing[0])
    other_file = next((p for p in existing if p != vocals_file), None)
    return (
        str(zip_path),
        str(vocals_file) if vocals_file else None,
        str(other_file) if other_file else None,
    )


@spaces.GPU(duration=120)
def transcribe_whisper(
    audio_path: str,
    model_name: str = "turbo",
    language: str = "",
) -> str:
    """Transcribe an audio stem into timestamped Whisper segments (JSON)."""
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
    segments = []
    for seg in result.get("segments") or []:
        segments.append(
            {
                "start": float(seg.get("start") or 0.0),
                "end": float(seg.get("end") or 0.0),
                "text": (seg.get("text") or "").strip(),
                "no_speech_prob": float(seg.get("no_speech_prob") or 0.0),
                "avg_logprob": float(seg.get("avg_logprob") or 0.0),
                "compression_ratio": float(seg.get("compression_ratio") or 0.0),
            }
        )
    return json.dumps(
        {
            "language": result.get("language") or lang or "",
            "segments": segments,
        },
        ensure_ascii=False,
    )


with gr.Blocks(title="Vocal Separate · ZeroGPU Worker") as demo:
    gr.Markdown(
        "# Vocal Separate · ZeroGPU Worker\n"
        "GPU-accelerated stem separation (`BS-RoFormer` 2-stem, `HTDemucs` 4-stem, "
        "`HTDemucs 6s` 6-stem) and OpenAI Whisper lyrics transcription."
    )

    with gr.Tab("Stem Separation"):
        with gr.Row():
            sep_in = gr.Audio(label="Input Audio", type="filepath")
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
            sep_zip = gr.File(label="All Stems (ZIP)")
            sep_vocals = gr.Audio(label="Vocals Preview (WAV)", type="filepath")
            sep_other = gr.Audio(label="Accompaniment / Second Stem (WAV)", type="filepath")

        sep_btn.click(
            fn=separate_stems,
            inputs=[sep_in, sep_model, sep_quality],
            outputs=[sep_zip, sep_vocals, sep_other],
            api_name="separate_stems",
        )

    with gr.Tab("Whisper Lyrics Transcription"):
        with gr.Row():
            wh_in = gr.Audio(label="Vocal Stem Audio", type="filepath")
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
        wh_out = gr.Code(label="Whisper Segments JSON", language="json")

        wh_btn.click(
            fn=transcribe_whisper,
            inputs=[wh_in, wh_model, wh_lang],
            outputs=[wh_out],
            api_name="transcribe_whisper",
        )

    gr.Markdown(
        "---\n"
        "**Disclaimer:** For personal study, music practice, and research only. "
        "You are solely responsible for ensuring you own or have permission to process "
        "any uploaded audio. Provided *AS IS* without warranty under the MIT + NO CLAUDE License (MITNC-1.0 · LicenseRef-MITNC-1.0)."
    )


if __name__ == "__main__":
    demo.queue(max_size=16).launch(ssr_mode=False)
