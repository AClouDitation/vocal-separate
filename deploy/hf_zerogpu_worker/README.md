---
title: Vocal Separate GPU Worker
emoji: 🎵
colorFrom: indigo
colorTo: purple
sdk: gradio
sdk_version: 5.23.3
app_file: app.py
suggested_hardware: zero-a10g
license: other
license_name: mitnc-1.0
license_link: LICENSE
pinned: false
---

# Vocal Separate · ZeroGPU Backend

All-in-one Gradio ZeroGPU backend for [Vocal Separate](https://github.com/AClouDitation/vocal-separate) — connects directly to the GitHub Pages Studio UI at `https://aclouditation.github.io/vocal-separate/`.

## Endpoints

### GPU-Accelerated (`@spaces.GPU`)
- `/separate_stems` — `2stems` (`BS-RoFormer`), `4stems` (`HTDemucs`), `6stems` (`HTDemucs 6s`) with `quality`/`fast` presets; returns individual WAV stems + full ZIP archive.
- `/transcribe_whisper` — OpenAI Whisper (`turbo`, `medium`, `small`, `base`, `tiny`, `large-v3`) with hallucination & RMS silence filtering.

### CPU Helpers (Zero GPU Quota)
- `/download_youtube` — Extract 192 kbps MP3 from a YouTube URL (`yt-dlp`).
- `/search_lyrics` — Search synced/plain lyrics via LRCLIB.
- `/fingerprint_lyrics` — Identify song via Shazam (`shazamio`) + LRCLIB lookup.
