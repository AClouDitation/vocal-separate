# Free Cloud Deployment Guide (GitHub Pages + Hugging Face Spaces ZeroGPU)

This setup serves **Vocal Separate** for **\$0/month** with GPU-accelerated stem separation (`BS-RoFormer`, `HTDemucs`, `HTDemucs 6s`) and Whisper lyrics transcription, while keeping local execution (`uv run start.py`) 100% unchanged.

## Architecture

```text
Browser (GitHub Pages: https://aclouditation.github.io/vocal-separate/)
   │  REST API + WAV/MP3 Audio (CORS)
   ▼
HF Space #1: vocal-separate-api (Docker SDK · Free CPU · 2 vCPU / 16 GB RAM)
   │  Flask + gevent + FFmpeg + yt-dlp + Library + LRCLIB + ShazamIO
   │  (no PyTorch installed — fast build & startup)
   │  gradio_client -> /separate_stems & /transcribe_whisper
   ▼
HF Space #2: vocal-separate-gpu (Gradio SDK · Free ZeroGPU · NVIDIA GPU)
   ├─ @spaces.GPU(duration=120) /separate_stems (2/4/6 stems, quality/fast) -> stems.zip
   └─ @spaces.GPU(duration=120) /transcribe_whisper (OpenAI Whisper) -> JSON segments
```

> Why two HF Spaces? Hugging Face ZeroGPU (`@spaces.GPU`) requires a pure Gradio Space lifecycle and does not support custom Flask/FastAPI servers mounted alongside it. Splitting the lean Flask API server (free CPU) from the ZeroGPU worker (free GPU) keeps both Spaces fast, reliable, and 100% free.

---

## Step 1 — Create HF Space #2: ZeroGPU Worker (`vocal-separate-gpu`)

1. Go to [huggingface.co/new-space](https://huggingface.co/new-space):
   - **Space name**: `vocal-separate-gpu`
   - **License**: `Other` *(the Space `README.md` sets `mitnc-1.0`)*
   - **SDK**: **Gradio**
   - **Hardware**: **ZeroGPU (Free)** *(if your account doesn't have ZeroGPU yet, start with **CPU basic** and switch to ZeroGPU later with zero code changes)*
   - **Visibility**: **Public** *(simplest — no `HF_TOKEN` needed for Space #1 to call it)*
2. Push or upload the 5 files from `deploy/hf_zerogpu_worker/` into the Space root:
   - `app.py`
   - `requirements.txt`
   - `packages.txt`
   - `README.md`
   - `LICENSE`

   Example:
   ```bash
   git clone https://huggingface.co/spaces/<your-hf-username>/vocal-separate-gpu /tmp/hf-gpu
   cp deploy/hf_zerogpu_worker/* /tmp/hf-gpu/
   cd /tmp/hf-gpu && git add . && git commit -m "Deploy Vocal Separate ZeroGPU worker" && git push
   ```
3. Wait for the Space to reach **Running** and test separating a short clip in its Gradio UI. Note its Space ID:
   `<your-hf-username>/vocal-separate-gpu`

---

## Step 2 — Create HF Space #1: Flask API Backend (`vocal-separate-api`)

1. Go to [huggingface.co/new-space](https://huggingface.co/new-space):
   - **Space name**: `vocal-separate-api`
   - **License**: `Other` *(the Space `README.md` sets `mitnc-1.0`)*
   - **SDK**: **Docker** → **Blank** template
   - **Hardware**: **CPU basic (Free — 2 vCPU, 16 GB RAM)**
   - **Visibility**: **Public**
2. In **Space Settings → Variables and secrets**, configure:
   - **Variable** `VOCAL_SEPARATE_GPU_SPACE` = `<your-hf-username>/vocal-separate-gpu`
   - **Variable** `VOCAL_SEPARATE_CORS_ORIGINS` = `https://aclouditation.github.io`
   - **Variable** `VOCAL_SEPARATE_MAX_UPLOAD_MB` = `50` *(optional)*
   - **Secret** `HF_TOKEN` = *(optional — only needed if Space #2 is private or for your HF account's GPU quota)*
3. Push the backend files to the `vocal-separate-api` Space repo:

   ```bash
   git clone https://huggingface.co/spaces/<your-hf-username>/vocal-separate-api /tmp/hf-api
   cp deploy/hf_api_space/Dockerfile /tmp/hf-api/Dockerfile
   cp deploy/hf_api_space/README.md /tmp/hf-api/README.md
   cp start.py LICENSE /tmp/hf-api/
   cp -r vocal templates /tmp/hf-api/
   mkdir -p /tmp/hf-api/static
   cp -r static/css static/js /tmp/hf-api/static/
   cd /tmp/hf-api && git add . && git commit -m "Deploy Vocal Separate API" && git push
   ```

4. Once running, verify the health endpoint:
   `https://<your-hf-username>-vocal-separate-api.hf.space/api/health`

   Expected response:
   ```json
   {
     "code": 0,
     "status": "ok",
     "version": "0.0.4",
     "cuda": true,
     "hardware_label": "HF ZeroGPU • Remote",
     "remote_gpu_space": "<your-hf-username>/vocal-separate-gpu",
     "max_upload_mb": 50.0
   }
   ```

---

## Step 3 — Enable GitHub Pages Frontend

1. In your GitHub repo (`https://github.com/AClouDitation/vocal-separate`):
   - Go to **Settings → Secrets and variables → Actions → Variables**
   - Add repository variable:
     - **Name**: `VOCAL_SEPARATE_API_BASE`
     - **Value**: `https://<your-hf-username>-vocal-separate-api.hf.space` *(no trailing slash)*
2. Go to **Settings → Pages**:
   - Set **Source** to **GitHub Actions**
3. Trigger the **Deploy Frontend to GitHub Pages** workflow (`.github/workflows/deploy-pages.yml`) via push to `main` or **Actions → Run workflow**.
4. Open `https://aclouditation.github.io/vocal-separate/`!

### Runtime Backend Override (Optional)

You can point any deployed frontend page at a different backend URL at runtime via query parameter:

- Point to a custom HF Space or local tunnel:
  `https://aclouditation.github.io/vocal-separate/?api=https://your-space.hf.space`
- Reset back to default / same-origin:
  `https://aclouditation.github.io/vocal-separate/?api=local`
