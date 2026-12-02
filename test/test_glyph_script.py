"""The glyph script and the centre action of the glyph editor and animator
(`site/js/glyph-tools/glyph_script.js`, `centreShift` in `glyph_tools.js`): the parser, the
interpreter, the random numbers, the noise, the errors and the limits. The Script panel
(`glyph_script_panel.js`) on a small fake page. `scripts/js_glyph_script_check.mjs` and
`scripts/js_glyph_script_panel_check.mjs` run them under node."""

import pathlib
import shutil
import subprocess

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
HARNESS = ROOT / "scripts" / "js_glyph_script_check.mjs"
PANEL = ROOT / "scripts" / "js_glyph_script_panel_check.mjs"


def _node(harness, count):
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not on PATH; the script check cannot run")
    done = subprocess.run([node, str(harness)], capture_output=True, text=True, cwd=ROOT)
    assert done.returncode == 0, done.stdout + done.stderr
    assert done.stdout.count("OK  ") == count, done.stdout


def test_the_script_and_the_centre_action_under_node():
    _node(HARNESS, 47)


def test_the_script_panel_on_a_fake_page():
    _node(PANEL, 9)


def test_both_editors_have_the_script_panel():
    for page in ("glyph-editor.html", "glyph-animator.html"):
        text = (ROOT / "site" / page).read_text(encoding="utf-8")
        assert '<div id="script"></div>' in text and "GlyphScriptPanel.panel(" in text, page
