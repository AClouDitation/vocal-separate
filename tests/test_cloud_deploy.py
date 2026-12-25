"""Unit tests for Hugging Face Spaces + GitHub Pages deployment support."""

from __future__ import annotations

import io
import json
import os
import re
import sys
import tempfile
import types
import unittest
import wave
import zipfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import start  # noqa: E402
from vocal import cfg  # noqa: E402


def _make_dummy_wav_bytes(duration_s: float = 0.25, sr: int = 8000) -> bytes:
    buf = io.BytesIO()
    nframes = int(duration_s * sr)
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(b"\x00\x01" * nframes)
    return buf.getvalue()


class CloudDeployTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = start.app.test_client()

    def test_health_and_default_cors_for_github_pages(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("VOCAL_SEPARATE_CORS_ORIGINS", None)
            resp = self.client.get(
                "/api/health",
                headers={"Origin": "https://aclouditation.github.io"},
            )
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["code"], 0)
        self.assertEqual(data["status"], "ok")
        self.assertIn("models", data)
        self.assertEqual(
            resp.headers.get("Access-Control-Allow-Origin"),
            "https://aclouditation.github.io",
        )

        # OPTIONS preflight should return 204 with CORS headers
        opt_resp = self.client.options(
            "/upload",
            headers={"Origin": "https://aclouditation.github.io"},
        )
        self.assertEqual(opt_resp.status_code, 204)
        self.assertEqual(
            opt_resp.headers.get("Access-Control-Allow-Origin"),
            "https://aclouditation.github.io",
        )

    def test_custom_cors_origin_override(self) -> None:
        with mock.patch.dict(
            os.environ,
            {"VOCAL_SEPARATE_CORS_ORIGINS": "https://example.com"},
            clear=False,
        ):
            ok_resp = self.client.get(
                "/api/health", headers={"Origin": "https://example.com"}
            )
            self.assertEqual(
                ok_resp.headers.get("Access-Control-Allow-Origin"),
                "https://example.com",
            )
            blocked_resp = self.client.get(
                "/api/health", headers={"Origin": "https://aclouditation.github.io"}
            )
            self.assertIsNone(blocked_resp.headers.get("Access-Control-Allow-Origin"))

    def test_upload_size_limit_returns_413(self) -> None:
        with mock.patch.dict(
            os.environ,
            {"VOCAL_SEPARATE_MAX_UPLOAD_MB": "0.001"},  # ~1 KB
            clear=False,
        ):
            big_payload = b"0" * 4096
            resp = self.client.post(
                "/upload",
                data={"audio": (io.BytesIO(big_payload), "too_big.wav")},
                content_type="multipart/form-data",
            )
        self.assertEqual(resp.status_code, 413)
        body = resp.get_json()
        self.assertEqual(body["code"], 1)
        self.assertIn("maximum upload size", body["msg"])

    def test_remote_zerogpu_separation_and_whisper_delegation(self) -> None:
        wav_bytes = _make_dummy_wav_bytes()
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            tmp_dir = tmp_path / "tmp"
            files_dir = tmp_path / "files"
            tmp_dir.mkdir()
            files_dir.mkdir()

            in_wav = tmp_dir / "cloud_test_song.wav"
            in_wav.write_bytes(wav_bytes)

            vocals_src = tmp_path / "vocals.wav"
            accomp_src = tmp_path / "accompaniment.wav"
            vocals_src.write_bytes(wav_bytes)
            accomp_src.write_bytes(wav_bytes)

            fake_zip = tmp_path / "stems_2stems.zip"
            with zipfile.ZipFile(fake_zip, "w") as zf:
                zf.writestr("vocals.wav", wav_bytes)
                zf.writestr("accompaniment.wav", wav_bytes)

            calls = []

            class FakeClient:
                def __init__(self, space_id: str, token: str | None = None) -> None:
                    self.space_id = space_id
                    self.token = token

                def predict(self, **kwargs):
                    calls.append((self.space_id, kwargs))
                    if kwargs.get("api_name") == "/separate_stems":
                        return ([str(vocals_src), str(accomp_src)], str(fake_zip), None, None)
                    if kwargs.get("api_name") == "/transcribe_whisper":
                        return json.dumps(
                            {
                                "language": "en",
                                "segments": [
                                    {
                                        "start": 0.0,
                                        "end": 0.25,
                                        "text": "hello world",
                                        "no_speech_prob": 0.05,
                                        "avg_logprob": -0.2,
                                        "compression_ratio": 1.1,
                                    }
                                ],
                            }
                        )
                    raise AssertionError(f"Unexpected api_name: {kwargs}")

            fake_gradio_client = types.ModuleType("gradio_client")
            fake_gradio_client.Client = FakeClient
            fake_gradio_client.handle_file = lambda p: f"handle({p})"

            with (
                mock.patch.dict(
                    os.environ,
                    {"VOCAL_SEPARATE_GPU_SPACE": "AClouDitation/vocal-separate-gpu"},
                    clear=False,
                ),
                mock.patch.dict(sys.modules, {"gradio_client": fake_gradio_client}),
                mock.patch.object(cfg, "TMP_DIR", str(tmp_dir)),
                mock.patch.object(cfg, "FILES_DIR", str(files_dir)),
            ):
                # 1) /models/status and /api/health reflect remote ZeroGPU
                status_resp = self.client.get("/models/status").get_json()
                self.assertEqual(status_resp["models"]["2stems"]["state"], "remote")
                health_resp = self.client.get("/api/health").get_json()
                self.assertEqual(
                    health_resp["remote_gpu_space"], "AClouDitation/vocal-separate-gpu"
                )
                self.assertTrue(health_resp["cuda"])

                # 2) /process delegates to remote ZeroGPU Space and extracts stems
                proc_resp = self.client.post(
                    "/process",
                    data={
                        "wav_name": "cloud_test_song.wav",
                        "model": "2stems",
                        "quality": "fast",
                    },
                )
                self.assertEqual(proc_resp.status_code, 200)
                proc_data = proc_resp.get_json()
                self.assertEqual(proc_data["code"], 0)
                self.assertEqual(sorted(proc_data["data"]), ["accompaniment", "vocals"])
                track_dir = files_dir / "cloud_test_song"
                self.assertTrue((track_dir / "vocals.wav").is_file())
                self.assertTrue((track_dir / "accompaniment.wav").is_file())

                # 3) Whisper job delegates to /transcribe_whisper and writes lyrics.json
                job_id = "test_whisper_remote"
                start._jobs[job_id] = {
                    "job_id": job_id,
                    "mode": "whisper",
                    "status": "queued",
                    "step": 1,
                    "progress": 0,
                    "stage": "",
                    "started_at": 0.0,
                    "finished_at": None,
                    "result": None,
                    "error": None,
                }
                start._run_whisper_job(
                    job_id, "cloud_test_song", str(track_dir), "turbo", "en"
                )
                job = start._jobs[job_id]
                self.assertEqual(job["status"], "done", msg=job.get("error"))
                self.assertIn("hello world", job["result"]["syncedLyrics"])
                self.assertTrue((track_dir / "lyrics.json").is_file())

            api_names = [c[1]["api_name"] for c in calls]
            self.assertEqual(api_names, ["/separate_stems", "/transcribe_whisper"])

    def test_index_template_scripts_disclaimer_and_static_pages_render(self) -> None:
        html = (ROOT / "templates" / "index.html").read_text(encoding="utf-8")
        cfg_pos = html.find("/static/js/config.js")
        app_pos = html.find("/static/js/app.js")
        self.assertGreater(cfg_pos, 0)
        self.assertGreater(app_pos, cfg_pos)
        self.assertIn("Disclaimer &amp; Legal Notice", html)

        # Simulate the GitHub Pages build substitution to guarantee no leftover Jinja tags
        rendered = html.replace("{{ version }}", "1.0.0")
        rendered = re.sub(
            r"\{%\s*if\s+cuda\s*%\}.*?\{%\s*endif\s*%\}",
            '<span class="hw-pill cpu" id="hwPill"><span class="hw-dot"></span>Connecting...</span>',
            rendered,
            flags=re.DOTALL,
        )
        self.assertNotIn("{{", rendered)
        self.assertNotIn("{%", rendered)

    def test_build_pages_github_and_cloudflare_targets(self) -> None:
        from scripts.build_pages import build_pages

        with tempfile.TemporaryDirectory() as tmp:
            gh_out = Path(tmp) / "gh"
            build_pages(target="github", output_dir=gh_out)
            gh_html = (gh_out / "index.html").read_text(encoding="utf-8")
            gh_cfg = (gh_out / "static" / "js" / "config.js").read_text(encoding="utf-8")
            self.assertNotIn("{{", gh_html)
            self.assertNotIn("{%", gh_html)
            self.assertIn("./static/js/config.js", gh_html)
            self.assertTrue((gh_out / ".nojekyll").is_file())
            self.assertIn(
                'window.__VOCAL_SEPARATE_DEFAULT_API_BASE__ = "https://aclouditation-vocal-separate-gpu.hf.space";',
                gh_cfg,
            )
            self.assertIn('window.__VOCAL_SEPARATE_BACKEND_MODE__ = "gradio";', gh_cfg)
            self.assertIn('window.__VOCAL_SEPARATE_LRCLIB_BASE__ = "https://lrclib.net";', gh_cfg)

            cf_out = Path(tmp) / "cf"
            build_pages(target="cloudflare", output_dir=cf_out)
            cf_html = (cf_out / "index.html").read_text(encoding="utf-8")
            cf_cfg = (cf_out / "static" / "js" / "config.js").read_text(encoding="utf-8")
            self.assertNotIn("{{", cf_html)
            self.assertNotIn("{%", cf_html)
            self.assertFalse((cf_out / ".nojekyll").exists())
            self.assertIn('window.__VOCAL_SEPARATE_DEFAULT_API_BASE__ = "/hf";', cf_cfg)
            self.assertIn('window.__VOCAL_SEPARATE_BACKEND_MODE__ = "gradio";', cf_cfg)
            self.assertIn('window.__VOCAL_SEPARATE_LRCLIB_BASE__ = "/lrclib";', cf_cfg)

    def test_cloudflare_worker_and_wrangler_config(self) -> None:
        wrangler = json.loads((ROOT / "wrangler.jsonc").read_text(encoding="utf-8"))
        self.assertEqual(wrangler["name"], "vocal-separate")
        self.assertEqual(wrangler["main"], "cloudflare/worker.js")
        self.assertTrue(wrangler["observability"]["enabled"])
        self.assertEqual(wrangler["assets"]["directory"], "./dist")
        self.assertIn("/hf/*", wrangler["assets"]["run_worker_first"])
        self.assertIn("/lrclib/*", wrangler["assets"]["run_worker_first"])

        worker_js = (ROOT / "cloudflare" / "worker.js").read_text(encoding="utf-8")
        self.assertIn("HF_ALLOWED_PREFIXES", worker_js)
        self.assertIn("classifyHfEvent", worker_js)
        self.assertIn("hf_separate_start", worker_js)
        self.assertIn("hf_upload_chunk", worker_js)
        self.assertIn("/gradio_api/", worker_js)
        self.assertIn("text/event-stream", worker_js)
        self.assertIn("https://aclouditation-vocal-separate-gpu.hf.space", worker_js)
        self.assertIn("https://lrclib.net", worker_js)
        self.assertIn("/api/search", worker_js)


if __name__ == "__main__":
    unittest.main()
