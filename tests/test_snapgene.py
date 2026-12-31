"""Binary import, validation and preservation of the original SnapGene file."""
import hashlib
from pathlib import Path
from struct import pack

import pytest

from genecode_mcp.schemas import ApiError
from genecode_mcp.store import GeneCodeStore

FIXTURE = Path(__file__).resolve().parents[1] / "ui/tests/fixtures/snapgene-fwd-feature-circular.dna"


def block(tag, data):
    return pack(">BI", tag, len(data)) + data


COOKIE = block(9, b"SnapGene" + pack(">HHH", 1, 13, 12))
SEQUENCE = block(0, b"\x03" + b"N" * 12)


@pytest.fixture
def store(tmp_path):
    return GeneCodeStore(trusted_roots=[tmp_path], data_dir=tmp_path / ".state", shared=True)


def test_project_list_open_and_save_as_preserve_original(store, tmp_path):
    original = FIXTURE.read_bytes()
    path = tmp_path / "待审核 (copy).DNA"
    path.write_bytes(original)
    assert store.list_files()["entries"] == [
        {"name": path.name, "path": str(path), "isDir": False, "size": len(original), "ext": ".dna"}
    ]
    record = store.open_file(path.name)
    assert record.file_sha256 == hashlib.sha256(original).hexdigest()
    assert not record.dirty and record.file_path == str(path)
    doc = record.document
    assert doc["name"] == path.stem
    assert doc["circular"] and len(doc["sequence"]) == 1280
    assert doc["features"] == [{
        "id": "feature-0", "name": "fwdFeature", "type": "misc_feature",
        "start": 299, "end": 400, "strand": 1, "color": "#a6acb3", "qualifiers": {},
    }]
    for dest in (None, "not-genbank.dna"):
        with pytest.raises(ApiError, match="SnapGene"):
            store.save_document_to_file(record.doc_id, path=dest, expected_hash=record.base_hash, overwrite=True)
    assert not (tmp_path / "not-genbank.dna").exists()
    store.save_document_to_file(record.doc_id, path="copy.gb", expected_hash=record.base_hash)
    copy = store.open_file("copy.gb").document
    assert copy["sequence"] == doc["sequence"] and copy["circular"]
    feature, = [f for f in copy["features"] if f["type"] != "source"]
    assert (feature["name"], feature["start"], feature["end"]) == ("fwdFeature", 299, 400)
    assert path.read_bytes() == original


def test_notes_qualifiers_segments_and_out_of_order_blocks(store, tmp_path):
    # Only placeholder bases. Both the editor's text values and SnapGene attributes occur.
    notes = "<Notes><CustomMapLabel>测试 &amp; QA</CustomMapLabel></Notes>".encode()
    xml = b"""<Features><Feature name="A &amp; B" type="misc_feature" directionality="2">
      <Segment range="10-12"/><Segment range="1-2"/>
      <Q name="note"><V>one</V><V text="two"/></Q><Q name="note"><V int="3"/></Q>
    </Feature></Features>"""
    path = tmp_path / "record.dna"
    path.write_bytes(COOKIE + block(6, notes) + block(2, b"\xff") + block(10, xml) + SEQUENCE)
    doc = store.open_file(str(path)).document
    assert doc["name"] == "测试 & QA" and doc["sequence"] == "N" * 12 and doc["circular"]
    f, = doc["features"]
    assert (f["name"], f["start"], f["end"], f["strand"]) == ("A & B", 9, 2, -1)
    assert f["segments"] == [{"start": 9, "end": 12}, {"start": 0, "end": 2}]
    assert f["qualifiers"] == {"note": ["one", "two", "3"]}


def test_linear_without_features_and_private_label_fallback(store, tmp_path):
    notes = b"<Notes><CustomMapLabel>C:\\private\\file.dna</CustomMapLabel></Notes>"
    (tmp_path / "linear.dna").write_bytes(COOKIE + block(0, b"\x02nnnn") + block(6, notes))
    doc = store.open_file("linear.dna").document
    assert doc["name"] == "linear" and doc["sequence"] == "NNNN"
    assert not doc["circular"] and not doc["features"]


@pytest.mark.parametrize("bad", [
    b"", b">not-a-binary-file\nNNNN", COOKIE, COOKIE + SEQUENCE[:-1],
    COOKIE + SEQUENCE + b"\x00", COOKIE + SEQUENCE + SEQUENCE,
    COOKIE + block(0, b"\x01"), COOKIE + block(0, b"\x00N?\xff"),
    COOKIE + SEQUENCE + block(10, b"<Features>"),
    COOKIE + SEQUENCE + block(6, b'<!DOCTYPE Notes [<!ENTITY x "x">]><Notes/>'),
    COOKIE + SEQUENCE + block(10, b'<Features><Feature><Segment range="1-13"/></Feature></Features>'),
], ids=["empty", "renamed-text", "no-dna", "cut-payload", "cut-header", "duplicate",
        "no-bases", "invalid-bytes", "invalid-xml", "doctype", "invalid-range"])
def test_bad_binary_is_rejected_without_replacing_active_document(store, tmp_path, bad):
    path = tmp_path / "input.dna"
    path.write_bytes(FIXTURE.read_bytes())
    good = store.open_file(str(path))
    path.write_bytes(bad)
    with pytest.raises(ApiError, match="SnapGene"):
        store.open_file(str(path))
    assert store.get_document().doc_id == good.doc_id
    assert path.read_bytes() == bad


def test_import_enforces_file_size_and_trusted_roots(tmp_path):
    root = tmp_path / "sandbox"
    root.mkdir()
    store = GeneCodeStore(trusted_roots=[root], data_dir=tmp_path / "state")
    (tmp_path / "external.dna").write_bytes(FIXTURE.read_bytes())
    with pytest.raises(ApiError, match="outside trusted roots"):
        store.open_file("../external.dna")
    with (root / "large.dna").open("wb") as f:
        f.truncate(10 * 1024 * 1024 + 1)
    with pytest.raises(ApiError, match="10 MB"):
        store.open_file("large.dna")
