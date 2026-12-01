"""The glyph script and the centre action of the glyph editor and animator
(`site/js/glyph-tools/glyph_script.js`, `centreShift` in `glyph_tools.js`): the parser, the
interpreter, the errors and the limits. `scripts/js_glyph_script_check.mjs` runs them under node."""

import pathlib
import shutil
import subprocess

import pytest

ROOT = pathlib.Path(__file__).resolve().parent.parent
HARNESS = ROOT / "scripts" / "js_glyph_script_check.mjs"


def test_the_script_and_the_centre_action_under_node():
    node = shutil.which("node")
    if not node:
        pytest.skip("node is not on PATH; the script check cannot run")
    done = subprocess.run([node, str(HARNESS)], capture_output=True, text=True, cwd=ROOT)
    assert done.returncode == 0, done.stdout + done.stderr
    assert done.stdout.count("OK  ") == 27


def test_both_editors_have_the_script_panel():
    for page in ("glyph-editor.html", "glyph-animator.html"):
        text = (ROOT / "site" / page).read_text(encoding="utf-8")
        assert '<div id="script"></div>' in text and "GlyphScriptPanel.panel(" in text, page
