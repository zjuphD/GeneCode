"""Save and reopen checks using the bundled fixture and annotation-only edits."""
from copy import deepcopy
from pathlib import Path

import pytest

from genecode_mcp.schemas import ApiError
from genecode_mcp.store import GeneCodeStore, export_canonical_document, parse_text_to_canonical_document


def test_write_reopen_preserves_feature_coordinates(tmp_path: Path) -> None:
    store = GeneCodeStore(trusted_roots=[tmp_path], data_dir=tmp_path / "data")
    original = store.open_demo_plasmid()
    out = tmp_path / "roundtrip.gb"
    store.save_document_to_file(original.doc_id, path=str(out))
    lines = out.read_text(encoding="utf-8").splitlines()
    assert any(line.startswith("     source          1..2686") for line in lines)

    before = original.document
    after = store.open_file(str(out)).document
    assert after["sequence"] == before["sequence"]
    assert after["circular"] == before["circular"]

    def annotations(doc: dict) -> list[dict]:
        # The exporter adds a source entry. Generated IDs may be renumbered.
        return [
            {key: value for key, value in feature.items() if key != "id"}
            for feature in doc["features"]
            if feature["type"] != "source"
        ]

    assert len(annotations(before)) == 8
    assert annotations(after) == annotations(before)


SAMPLE = b"""LOCUS       Review    12 bp    DNA   linear
DEFINITION  A long definition that must survive.
COMMENT     Original header.
FEATURES             Location/Qualifiers
     misc_feature    2..8
                     /note="first"
                     /label="Review_A"
                     /label="alias"
                     /note="second"
ORIGIN
        1 nnnnnnnnnn nn
//
"""


@pytest.mark.parametrize("save_as", [False, True])
@pytest.mark.parametrize("legacy_panel", [False, True])
def test_rename_preserves_other_bytes(tmp_path, save_as, legacy_panel):
    store = GeneCodeStore(trusted_roots=[tmp_path], data_dir=tmp_path / "state", shared=True)
    path = tmp_path / "review.gb"
    original = SAMPLE.replace(b"\n", b"\r\n")
    path.write_bytes(original)
    rec = store.open_file(str(path))
    doc = deepcopy(rec.document)
    f = doc["features"][0]
    f["name"] = "Review_B"
    if not legacy_panel:
        f["qualifiers"]["label"][0] = f["name"]
    edit = store.sync_from_ui(rec.doc_id, document=doc, expected_hash=rec.base_hash)
    target = tmp_path / "copy.gb" if save_as else path
    assert edit.dirty and path.read_bytes() == original
    store.save_document_to_file(rec.doc_id, path=str(target), expected_hash=edit.base_hash)
    assert target.read_bytes() == original.replace(b"Review_A", b"Review_B")
    if save_as:
        assert path.read_bytes() == original
    reopened = store.open_file(str(target))
    assert not reopened.dirty
    saved = reopened.document["features"][0]
    assert saved["name"] == "Review_B"
    assert saved["qualifiers"] == {"label": ["Review_B", "alias"], "note": ["first", "second"]}


def test_export_without_original_handles_legacy_label_and_note():
    doc = parse_text_to_canonical_document(SAMPLE.decode())
    doc["features"][0]["name"] = "Review_C"
    snapshot = deepcopy(doc)
    result = parse_text_to_canonical_document(export_canonical_document(doc)["content"])
    assert doc == snapshot
    assert result["features"][-1]["qualifiers"]["label"] == ["Review_C", "alias"]
    assert result["features"][-1]["qualifiers"]["note"] == ["first", "second"]


def test_conflicts_do_not_replace_file_or_clear_unsaved_changes(tmp_path):
    store = GeneCodeStore(trusted_roots=[tmp_path], data_dir=tmp_path / "state", shared=True)
    path = tmp_path / "review.gb"
    path.write_bytes(SAMPLE)
    rec = store.open_file(str(path))
    doc = deepcopy(rec.document)
    doc["features"][0]["name"] = "Review_B"
    opened_hash = rec.base_hash
    current = store.sync_from_ui(rec.doc_id, document=doc, expected_hash=opened_hash)
    assert current.base_hash != opened_hash
    with pytest.raises(ApiError, match="Version changed"):
        store.save_document_to_file(rec.doc_id, expected_hash=opened_hash)
    assert path.read_bytes() == SAMPLE
    edited = SAMPLE.replace(b"Review_A", b"Elsewhere")
    path.write_bytes(edited)
    with pytest.raises(ApiError, match="changed on disk"):
        store.save_document_to_file(rec.doc_id, expected_hash=current.base_hash, overwrite=True)
    assert path.read_bytes() == edited and store.get_document().dirty
    with pytest.raises(ApiError, match="drops annotations"):
        store.save_document_to_file(rec.doc_id, path=str(tmp_path / "review.fa"), expected_hash=current.base_hash)
    assert not (tmp_path / "review.fa").exists()


def test_multi_record_save_protects_original_and_allows_copy(tmp_path):
    store = GeneCodeStore(trusted_roots=[tmp_path], data_dir=tmp_path / "state")
    src, out = tmp_path / "two.fa", tmp_path / "copy.fa"
    src.write_text(">first [topology=circular]\nNNNN\n>second\nNN\n")
    rec = store.open_file(str(src))
    with pytest.raises(ApiError, match="多条记录"):
        store.save_document_to_file(rec.doc_id)
    assert ">second" in src.read_text()
    store.save_document_to_file(rec.doc_id, path=str(out))
    assert store.open_file(str(out)).document["circular"]
    assert ">second" not in out.read_text()


def test_bad_round_trip_keeps_dirty_version_and_original(tmp_path, monkeypatch):
    store = GeneCodeStore(trusted_roots=[tmp_path], data_dir=tmp_path / "state")
    path = tmp_path / "review.gb"
    path.write_bytes(SAMPLE)
    rec = store.open_file(str(path))
    doc = deepcopy(rec.document)
    doc["features"][0]["qualifiers"]["note"].append("required")
    store.sync_from_ui(rec.doc_id, document=doc)
    monkeypatch.setattr("genecode_mcp.store.export_canonical_document",
                        lambda *a, **kw: {"content": SAMPLE.decode()})
    with pytest.raises(ApiError, match="校验失败"):
        store.save_document_to_file(rec.doc_id)
    assert path.read_bytes() == SAMPLE and store.get_document().dirty
