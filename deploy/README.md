# Free Cloud Deployment Guide (GitHub Pages + Single HF ZeroGPU Space)

This setup serves **Vocal Separate** for **\$0/month** using **only one free Hugging Face ZeroGPU Space** + **GitHub Pages**, while keeping local execution (`uv run start.py`) 100% unchanged.

## Architecture (Zero Extra Servers)

```text
Browser (GitHub Pages: https://aclouditation.github.io/vocal-separate/)
   │  Direct Gradio 5 REST/SSE API (CORS natively enabled)
   ▼
HF Space: aclouditation/vocal-separate-gpu (Gradio SDK · Free ZeroGPU)
   ├─ @spaces.GPU(duration=120) /separate_stems      -> 2/4/6 WAV stems + ZIP
   ├─ @spaces.GPU(duration=120) /transcribe_whisper  -> Whisper segments + synced LRC JSON
   ├─ CPU (0 GPU quota)         /download_youtube    -> yt-dlp 192 kbps MP3
   ├─ CPU (0 GPU quota)         /search_lyrics       -> LRCLIB synced lyrics lookup
   └─ CPU (0 GPU quota)         /fingerprint_lyrics  -> Shazam audio fingerprint + LRCLIB
```

---

## Step 1 — Deploy the Hugging Face ZeroGPU Space (`vocal-separate-gpu`)

1. Go to [huggingface.co/new-space](https://huggingface.co/new-space):
   - **Space name**: `vocal-separate-gpu`
   - **License**: `Other` *(the Space `README.md` sets `mitnc-1.0`)*
   - **SDK**: **Gradio**
   - **Hardware**: **ZeroGPU (Free)**
   - **Visibility**: **Public**
2. Push the 5 files from `deploy/hf_zerogpu_worker/` into the Space root:
   - `app.py`
   - `requirements.txt`
   - `packages.txt`
   - `README.md`
   - `LICENSE`

   ```bash
   git clone https://huggingface.co/spaces/<your-hf-username>/vocal-separate-gpu ~/.cache/hf-deploy/vocal-separate-gpu
   cp deploy/hf_zerogpu_worker/app.py deploy/hf_zerogpu_worker/requirements.txt \
      deploy/hf_zerogpu_worker/packages.txt deploy/hf_zerogpu_worker/README.md \
      deploy/hf_zerogpu_worker/LICENSE ~/.cache/hf-deploy/vocal-separate-gpu/
   cd ~/.cache/hf-deploy/vocal-separate-gpu
   git add . && git commit -m "Deploy Vocal Separate ZeroGPU backend" && git push
   ```
3. Wait for the Space status to reach **Running**. Your Space endpoint URL is:
   `https://<your-hf-username>-vocal-separate-gpu.hf.space`

---

## Step 2 — Enable GitHub Pages Frontend

1. In your GitHub repo (`https://github.com/AClouDitation/vocal-separate`):
   - Go to **Settings → Pages** → set **Build and deployment → Source** to **GitHub Actions**.
   - *(Optional)* In **Settings → Secrets and variables → Actions → Variables**, add `VOCAL_SEPARATE_API_BASE` if you want to override the default (`https://aclouditation-vocal-separate-gpu.hf.space`).
2. Merge `deploy/hf-github-pages` into `main` (or trigger **Actions → Deploy Frontend to GitHub Pages → Run workflow**).
3. Open `https://aclouditation.github.io/vocal-separate/`!

### Runtime Backend Override (Optional)

You can point the deployed frontend at any HF Space or local Flask backend via URL query parameters:

- Point to a Gradio ZeroGPU Space:
  `https://aclouditation.github.io/vocal-separate/?api=https://aclouditation-vocal-separate-gpu.hf.space`
- Point to a custom Flask backend (e.g. Render / Docker):
  `https://aclouditation.github.io/vocal-separate/?api=https://your-flask-host&mode=flask`
- Reset back to default:
  `https://aclouditation.github.io/vocal-separate/?api=local`

---

## Optional Alternative: Self-Hosted / Render Docker API

If you prefer running the full persistent Flask server (`start.py`) separately (e.g. on Render Free Tier or your own VPS) while delegating only GPU work to `vocal-separate-gpu`, see `deploy/hf_api_space/Dockerfile` and configure `VOCAL_SEPARATE_GPU_SPACE=aclouditation/vocal-separate-gpu`.
