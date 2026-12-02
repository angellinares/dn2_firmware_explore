"""The glyph tools' layers (`site/js/glyph-tools/glyph_layers.js`, docs/design/glyph-layers.md): the
four 1-bit modes, the fuse of a stack, the layer actions, held and moving layers, the project file.
`scripts/js_glyph_layers_check.mjs` runs them under node."""

import pathlib
import shutil
import subprocess

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
HARNESS = ROOT / "scripts" / "js_glyph_layers_check.mjs"
SOURCE = ROOT / "site/js/glyph-tools/glyph_layers.js"


def test_layers_under_node():
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not on PATH; the layers check cannot run")
    done = subprocess.run([node, str(HARNESS)], capture_output=True, text=True, cwd=ROOT)
    assert done.returncode == 0, done.stdout + done.stderr
    assert done.stdout.count("OK  ") == 63


def test_the_model_has_no_page_code():
    """One subject: the model. The panel and the pages hold the DOM code."""
    text = SOURCE.read_text(encoding="utf-8")
    assert "document" not in text and "localStorage" not in text and "eval(" not in text
