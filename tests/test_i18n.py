"""Tests for client-side en-US / zh-CN i18n catalog parity and key coverage."""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _extract_catalogs() -> dict[str, dict[str, str]]:
    js = (ROOT / "static" / "js" / "i18n.js").read_text(encoding="utf-8")
    # Parse each locale object literal ("en-US": { ... }, "zh-CN": { ... })
    catalogs: dict[str, dict[str, str]] = {}
    for locale in ("en-US", "zh-CN"):
        m = re.search(rf'"{re.escape(locale)}"\s*:\s*\{{(.*?)\n\s*\}}', js, flags=re.DOTALL)
        assert m is not None, f"Locale block {locale!r} not found in i18n.js"
        body = m.group(1)
        entries: dict[str, str] = {}
        for line in body.splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("//"):
                continue
            kv = re.match(r'^"([^"]+)"\s*:\s*(".*"),?$', stripped)
            assert kv is not None, f"Unparseable i18n line in {locale}: {stripped}"
            entries[kv.group(1)] = json.loads(kv.group(2))
        catalogs[locale] = entries
    return catalogs


class I18nTests(unittest.TestCase):
    def test_en_and_zh_catalog_key_and_placeholder_parity(self) -> None:
        catalogs = _extract_catalogs()
        en_keys = set(catalogs["en-US"].keys())
        zh_keys = set(catalogs["zh-CN"].keys())
        self.assertEqual(en_keys, zh_keys)
        self.assertGreater(len(en_keys), 100)

        placeholder_re = re.compile(r"\{(\w+)\}")
        for key in sorted(en_keys):
            en_ph = set(placeholder_re.findall(catalogs["en-US"][key]))
            zh_ph = set(placeholder_re.findall(catalogs["zh-CN"][key]))
            self.assertEqual(
                en_ph,
                zh_ph,
                msg=f"Placeholder mismatch for key {key!r}: en={en_ph}, zh={zh_ph}",
            )

    def test_html_and_js_keys_exist_in_catalog(self) -> None:
        catalogs = _extract_catalogs()
        valid_keys = set(catalogs["en-US"].keys())

        html = (ROOT / "templates" / "index.html").read_text(encoding="utf-8")
        html_keys = set(
            re.findall(r'data-i18n(?:-(?:html|placeholder|title|aria))?="([^"]+)"', html)
        )
        missing_html = html_keys - valid_keys
        self.assertEqual(missing_html, set(), msg=f"Missing HTML i18n keys: {missing_html}")

        app_js = (ROOT / "static" / "js" / "app.js").read_text(encoding="utf-8")
        js_keys = set(re.findall(r'\bt\("([a-zA-Z0-9_.]+)"', app_js))
        missing_js = js_keys - valid_keys
        self.assertEqual(missing_js, set(), msg=f"Missing JS i18n keys: {missing_js}")

    def test_script_order_and_lang_switcher(self) -> None:
        html = (ROOT / "templates" / "index.html").read_text(encoding="utf-8")
        cfg_pos = html.find("/static/js/config.js")
        i18n_pos = html.find("/static/js/i18n.js")
        app_pos = html.find("/static/js/app.js")
        self.assertGreater(cfg_pos, 0)
        self.assertGreater(i18n_pos, cfg_pos)
        self.assertGreater(app_pos, i18n_pos)
        self.assertIn('data-lang="en-US"', html)
        self.assertIn('data-lang="zh-CN"', html)


if __name__ == "__main__":
    unittest.main()
