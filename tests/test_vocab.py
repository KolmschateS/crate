import json
from pathlib import Path

import pytest

from crate import vocab
from crate.cli import main

FIXTURES = Path(__file__).parent / "fixtures"
KEYS = json.loads((FIXTURES / "keys.json").read_text())
TAGS = json.loads((FIXTURES / "tags.json").read_text())


@pytest.mark.parametrize("name", KEYS)
def test_camelot_reads_every_notation(name):
    assert vocab.camelot(name) == KEYS[name]


def test_camelot_of_none_is_none():
    assert vocab.camelot(None) is None


def test_compatible_is_same_key_a_step_or_the_relative():
    assert vocab.compatible("8A", "8A") and vocab.compatible("8A", "9A") and vocab.compatible("12A", "1A")
    assert vocab.compatible("8A", "8B") and not vocab.compatible("8A", "10A") and not vocab.compatible("8A", "9B")


@pytest.mark.parametrize("case", TAGS["familyOf"])
def test_family_of_is_the_first_family_in_settings_order(case):
    assert vocab.family_of(case["tags"], TAGS["families"]) == case["family"]


@pytest.mark.parametrize("case", TAGS["rivals"])
def test_rivals_are_the_tags_of_a_one_of_set(case):
    assert vocab.rivals(TAGS["tagSets"], case["tag"]) == case["rivals"]


def vocab_out(tmp_path, capsys, settings):
    path = tmp_path / "settings.json"
    path.write_text(json.dumps({"state": str(tmp_path / "state.json"), "rekordboxIndex": str(tmp_path / "rb.json"),
                                "libraryIndex": str(tmp_path / "library.json"), "cache": str(tmp_path / "cache"),
                                **settings}))  # fmt: skip
    capsys.readouterr()
    assert main(["vocab", "--settings", str(path)]) in (0, None)
    return json.loads(capsys.readouterr().out)


def test_vocab_publishes_the_defaults_the_app_fake_uses(tmp_path, capsys):
    # app/test/fake-crate.mjs answers `crate vocab` with this file
    assert vocab_out(tmp_path, capsys, {}) == json.loads((FIXTURES / "vocab.json").read_text())


def test_vocab_publishes_settings_and_synced_tags(tmp_path, capsys):
    (tmp_path / "rb.json").write_text(json.dumps({"tags": {"style": ["deep"]}}))
    fams = {"dub": {"color": "Green", "symbol": "~"}}
    sets = {"energy": {"category": "use", "tags": ["low", "high"], "oneOf": True}}
    out = vocab_out(tmp_path, capsys, {"families": fams, "tagSets": sets, "styleMap": {"Dub": ["dub"]}})
    assert (out["families"], out["tagSets"], out["styles"], out["tags"]) == (fams, sets, ["Dub"], {"style": ["deep"]})
    assert out["keys"]["1m"] == "8A"


def test_vocab_gives_default_families_their_swatch_unless_recoloured(tmp_path, capsys):
    fams = {"house": {"color": "Yellow", "symbol": "▲"}, "techno": {"color": "Red", "symbol": "●"}}
    out = vocab_out(tmp_path, capsys, {"families": fams})["families"]
    assert out["house"]["swatch"] == {"dark": "#E0B43C", "light": "#B8860B"}
    assert out["techno"] == fams["techno"]
