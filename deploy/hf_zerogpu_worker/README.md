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

# Vocal Separate · ZeroGPU Worker

Standalone Gradio ZeroGPU worker for [Vocal Separate](https://github.com/AClouDitation/vocal-separate).

## Supported Models

### Stem Separation (`/separate_stems`)
- `2stems` — Vocals + Accompaniment (`BS-RoFormer`)
- `4stems` — Vocals + Drums + Bass + Other (`HTDemucs`)
- `6stems` — Vocals + Drums + Bass + Guitar + Piano + Other (`HTDemucs 6s`)

### Whisper Lyrics Transcription (`/transcribe_whisper`)
- `turbo`, `medium`, `small`, `base`, `tiny`, `large-v3`

## API Example (`gradio_client`)

```python
from gradio_client import Client, handle_file

client = Client("<your-hf-username>/vocal-separate-gpu")
zip_path, vocals_path, accomp_path = client.predict(
    audio_path=handle_file("song.wav"),
    model_key="2stems",
    quality="quality",
    api_name="/separate_stems",
)
```
