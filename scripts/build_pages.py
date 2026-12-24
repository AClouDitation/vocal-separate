"""Build the static frontend bundle for GitHub Pages or Cloudflare Pages.

Usage:
    python3 scripts/build_pages.py --target github
    python3 scripts/build_pages.py --target cloudflare
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_HF_SPACE_URL = "https://aclouditation-vocal-separate-gpu.hf.space"


def read_version(root: Path = ROOT) -> str:
    init_text = (root / "vocal" / "__init__.py").read_text(encoding="utf-8")
    m = re.search(r"version_str\s*=\s*['\"]([^'\"]+)['\"]", init_text)
    return m.group(1) if m else "1.0.0"


def build_pages(
    target: str = "github",
    output_dir: Path | None = None,
    api_base: str | None = None,
    lrclib_base: str | None = None,
    root: Path = ROOT,
) -> Path:
    target = target.strip().lower()
    if target not in ("github", "cloudflare"):
        raise ValueError(f"Unsupported target: {target!r} (expected 'github' or 'cloudflare')")

    dist = output_dir if output_dir is not None else (root / "dist")
    if dist.exists():
        shutil.rmtree(dist)
    (dist / "static").mkdir(parents=True, exist_ok=True)

    # Copy only frontend static assets (css & js), never local tmp/files audio
    for sub in ("css", "js"):
        src_sub = root / "static" / sub
        if src_sub.is_dir():
            shutil.copytree(src_sub, dist / "static" / sub)

    version = read_version(root)

    # Render Jinja template placeholders into clean static HTML
    html = (root / "templates" / "index.html").read_text(encoding="utf-8")
    html = html.replace("{{ version }}", version)
    html = re.sub(
        r"\{%\s*if\s+cuda\s*%\}.*?\{%\s*endif\s*%\}",
        '<span class="hw-pill cpu" id="hwPill"><span class="hw-dot"></span>'
        '<span id="hwPillText" data-i18n="hw.connecting">Connecting...</span></span>',
        html,
        flags=re.DOTALL,
    )
    # Rewrite absolute /static/ links to relative ./static/ for both subpath & root hosting
    html = html.replace('href="/static/', 'href="./static/')
    html = html.replace('src="/static/', 'src="./static/')
    if "{{" in html or "{%" in html:
        raise RuntimeError("Unresolved Jinja template syntax in dist/index.html")
    (dist / "index.html").write_text(html, encoding="utf-8")

    # Resolve backend endpoints for the chosen hosting target
    if api_base is None:
        env_api = (
            os.environ.get("API_BASE")
            or os.environ.get("VOCAL_SEPARATE_API_BASE")
            or ""
        ).strip()
        if env_api:
            resolved_api_base = env_api.rstrip("/")
        elif target == "cloudflare":
            resolved_api_base = "/hf"
        else:
            resolved_api_base = DEFAULT_HF_SPACE_URL
    else:
        resolved_api_base = api_base.strip().rstrip("/")

    if lrclib_base is None:
        env_lrc = (os.environ.get("VOCAL_SEPARATE_LRCLIB_BASE") or "").strip()
        if env_lrc:
            resolved_lrclib_base = env_lrc.rstrip("/")
        elif target == "cloudflare":
            resolved_lrclib_base = "/lrclib"
        else:
            resolved_lrclib_base = "https://lrclib.net"
    else:
        resolved_lrclib_base = lrclib_base.strip().rstrip("/")

    config_path = dist / "static" / "js" / "config.js"
    config_js = config_path.read_text(encoding="utf-8")
    prefix = (
        f"window.__VOCAL_SEPARATE_DEFAULT_API_BASE__ = {json.dumps(resolved_api_base)};\n"
        f"window.__VOCAL_SEPARATE_BACKEND_MODE__ = \"gradio\";\n"
        f"window.__VOCAL_SEPARATE_LRCLIB_BASE__ = {json.dumps(resolved_lrclib_base)};\n"
    )
    config_path.write_text(prefix + config_js, encoding="utf-8")

    if target == "github":
        (dist / ".nojekyll").write_text("", encoding="utf-8")

    print(
        f"Built {target} Pages bundle at {dist} (v{version}) "
        f"API_BASE={resolved_api_base!r} LRCLIB_BASE={resolved_lrclib_base!r}"
    )
    return dist


def main() -> None:
    parser = argparse.ArgumentParser(description="Build static frontend for Pages hosting.")
    parser.add_argument(
        "--target",
        choices=("github", "cloudflare"),
        default="github",
        help="Deployment target ('github' for direct HF Space, 'cloudflare' for /hf + /lrclib proxy).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Output directory (defaults to <repo>/dist).",
    )
    args = parser.parse_args()
    build_pages(target=args.target, output_dir=args.output)


if __name__ == "__main__":
    main()
