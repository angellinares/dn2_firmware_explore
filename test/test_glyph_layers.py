"""The glyph tools' layers (docs/design/glyph-layers.md). The model (`site/js/glyph-tools/glyph_layers.js`):
the four 1-bit modes, the fuse of a stack, the layer actions, held and moving layers, the project file.
The Layers panel (`glyph_layers_panel.js`) on a small fake page, the browser's storage, and the files:
a layered picture writes the same glyphs.js and glyph-anims.js text as one layer.
`scripts/js_glyph_layers_check.mjs` and `scripts/js_glyph_layers_panel_check.mjs` run them under node."""

import pathlib
import shutil
import subprocess

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
HARNESS = ROOT / "scripts" / "js_glyph_layers_check.mjs"
PANEL = ROOT / "scripts" / "js_glyph_layers_panel_check.mjs"
SOURCE = ROOT / "site/js/glyph-tools/glyph_layers.js"
PANEL_SOURCE = ROOT / "site/js/glyph-tools/glyph_layers_panel.js"


def _node(harness, count):
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not on PATH; the layers check cannot run")
    done = subprocess.run([node, str(harness)], capture_output=True, text=True, cwd=ROOT)
    assert done.returncode == 0, done.stdout + done.stderr
    assert done.stdout.count("OK  ") == count, done.stdout


def test_layers_under_node():
    _node(HARNESS, 66)


def test_the_layers_panel_on_a_fake_page():
    _node(PANEL, 35)


def test_the_model_has_no_page_code():
    """One subject: the model. The panel and the pages hold the DOM code."""
    text = SOURCE.read_text(encoding="utf-8")
    assert "document" not in text and "localStorage" not in text and "eval(" not in text


def test_no_random_numbers_and_no_code_from_text():
    for path in (SOURCE, PANEL_SOURCE):
        text = path.read_text(encoding="utf-8")
        assert "Math.random" not in text and "eval(" not in text and "Function(" not in text, path.name


def test_both_editors_have_the_layers_panel():
    for page in ("glyph-editor.html", "glyph-animator.html"):
        text = (ROOT / "site" / page).read_text(encoding="utf-8")
        assert '<div id="layers"></div>' in text and "GlyphLayersPanel.panel(" in text, page
        for src in ("glyph_layers.js", "glyph_layers_panel.js"):
            assert f'<script src="js/glyph-tools/{src}"></script>' in text, (page, src)
    # the still editor writes glyphs.js through the core, which the node check compares with the old write
    assert "G.writeStill(source, glyphs)" in (ROOT / "site/glyph-editor.html").read_text(encoding="utf-8")
