---
title: Vocal Separate API
emoji: 🎧
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
suggested_hardware: cpu-basic
license: other
license_name: mitnc-1.0
license_link: LICENSE
pinned: false
---

# Vocal Separate · Flask API Backend

Lean Docker Space running the Vocal Separate REST API, FFmpeg conversion,
YouTube MP3 import, multi-stem hosting, library, LRCLIB synced lyrics search,
and Shazam audio fingerprinting. Heavy GPU inference (`audio-separator` and
`openai-whisper`) is delegated to the companion Hugging Face ZeroGPU Space.

## Required Space Variables & Secrets

Configure these in **Space Settings → Variables and secrets**:

| Name | Type | Description |
| --- | --- | --- |
| `VOCAL_SEPARATE_GPU_SPACE` | Variable | Companion ZeroGPU Space ID, e.g. `AClouDitation/vocal-separate-gpu` |
| `VOCAL_SEPARATE_CORS_ORIGINS` | Variable | Allowed frontend origins (comma-separated), e.g. `https://aclouditation.github.io` |
| `VOCAL_SEPARATE_MAX_UPLOAD_MB` | Variable | Optional max upload size in MB (default `50` in Docker) |
| `HF_TOKEN` | Secret | Optional HF token (needed only if your ZeroGPU Space is private or for higher quota) |
