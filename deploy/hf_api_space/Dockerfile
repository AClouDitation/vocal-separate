# Lean Flask + gevent API backend for Hugging Face Docker Spaces (Free CPU tier).
# Heavy GPU inference (audio-separator 2/4/6 stems & OpenAI Whisper) is delegated
# to the companion ZeroGPU Gradio Space via gradio_client, so PyTorch / CUDA (~2.6 GB)
# is NOT installed in this image.

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    VOCAL_SEPARATE_HOST="0.0.0.0" \
    PORT="7860" \
    VOCAL_SEPARATE_NO_BROWSER="1" \
    VOCAL_SEPARATE_CORS_ORIGINS="https://aclouditation.github.io" \
    VOCAL_SEPARATE_MAX_UPLOAD_MB="50"

RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg libsndfile1 && \
    rm -rf /var/lib/apt/lists/*

# Hugging Face Docker Spaces runs containers as non-root UID 1000.
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH="/home/user/.local/bin:$PATH"

WORKDIR /home/user/app

# Install lean runtime dependencies (no torch / audio-separator / whisper).
RUN pip install --user --no-cache-dir \
    "flask>=3.0" \
    "gevent>=24.0" \
    "requests>=2.31" \
    "tqdm>=4.66" \
    "numpy>=1.26" \
    "soundfile>=0.12" \
    "shazamio>=0.9.0" \
    "yt-dlp>=2026.10.21" \
    "gradio-client>=1.5"

COPY --chown=user:user start.py LICENSE ./
COPY --chown=user:user vocal ./vocal
COPY --chown=user:user templates ./templates
COPY --chown=user:user static/css ./static/css
COPY --chown=user:user static/js ./static/js

RUN mkdir -p static/tmp static/files pretrained_models

EXPOSE 7860

CMD ["python", "start.py"]
