"""Windows configuration compatibility and file integrity across desktop upgrades."""
import codecs
import hashlib
import json
from pathlib import Path
import socket
import tomllib

import pytest

from genecode_mcp import workbuddy_windows
from genecode_mcp.pair import install
from genecode_mcp.schemas import ApiError
from genecode_mcp.store import GeneCodeStore

CODES = "NNRYWSKMBDHVNN"
GB = b"""LOCUS       Review    14 bp    DNA   circular
COMMENT     Keep this header.
FEATURES             Location/Qualifiers
     misc_feature    2..8
                     /label="Original"
ORIGIN
        1 nnrywskmbd hvnn
//
"""
SNAP = Path(__file__).resolve().parents[1] / "ui/tests/fixtures/snapgene-fwd-feature-circular.dna"


@pytest.fixture
def store(tmp_path):
    instance = GeneCodeStore(trusted_roots=[tmp_path], data_dir=tmp_path / "private")
    try:
        yield instance
    finally:
        instance.journal.close()


def test_windows_header_and_line_endings_survive_save(store, tmp_path):
    path = tmp_path / "中文 文件.GBK"
    data = codecs.BOM_UTF8 + GB.replace(b"\n", b"\r\n")
    path.write_bytes(data)
    rec = store.open_file(str(path))
    assert rec.document["circular"] and rec.document["sequence"] == CODES
    assert rec.document["features"][0]["name"] == "Original"
    store.save_document_to_file(rec.doc_id)
    assert path.read_bytes() == data


@pytest.mark.parametrize("name, data", [
    ("input.gb", GB),
    ("input.fa", b">testSnapGene [topology=circular]\nnnrywskmbdhvnn\n"),
    ("input.fna", codecs.BOM_UTF8 + b"; comment\n>qa [topology=circular]\nNNRYWSKMBDHVNN\n"),
])
def test_ambiguity_codes_round_trip(store, tmp_path, name, data):
    (tmp_path / name).write_bytes(data)
    rec = store.open_file(name)
    assert rec.document["sequence"] == CODES
    store.save_document_to_file(rec.doc_id, path="copy-" + name)
    after = store.open_file("copy-" + name).document
    assert after["sequence"] == CODES and after["circular"]
    assert (tmp_path / name).read_bytes() == data


@pytest.mark.parametrize("name, data", [
    ("wrong.gb", SNAP.read_bytes()),
    ("truncated.gb", GB.replace(b"14 bp", b"15 bp")),
    ("missing.gb", b"LOCUS       Review    14 bp    DNA\n//\n"),
    ("wrong.fa", b"not a FASTA file\n"),
    ("bad.fa", b">test\nNN?NN\n"),
    ("invalid.txt", b"NN\xffNN"),
    ("binary.seq", b"NN\x00NN"),
    ("other.txt", b"not a sequence document."),
])
def test_incompatible_files_leave_active_document_and_disk_untouched(store, tmp_path, name, data):
    (tmp_path / "ok.gb").write_bytes(GB)
    active = store.open_file("ok.gb")
    (tmp_path / name).write_bytes(data)
    with pytest.raises(ApiError):
        store.open_file(name)
    assert store.get_document().doc_id == active.doc_id
    assert (tmp_path / name).read_bytes() == data


def test_disallow_overwrite_from_legacy_session_with_a_matching_file_digest(store, tmp_path):
    path = tmp_path / "before.fa"
    data = b">qa\nNNRYWSKMBDHVNN\n"
    path.write_bytes(data)
    rec = store.create_or_activate_document(
        {"name": "qa", "sequence": "NNNN", "features": []},
        file_path=str(path), file_sha256=hashlib.sha256(data).hexdigest(), source="file",
    )
    with pytest.raises(ApiError, match="saved session"):
        store.save_document_to_file(rec.doc_id)
    assert path.read_bytes() == data
    reopened = store.open_file(str(path))
    store.save_document_to_file(reopened.doc_id)
    assert store.open_file(str(path)).document["sequence"] == CODES


def test_bom_does_not_hide_a_second_record(store, tmp_path):
    data = codecs.BOM_UTF8 + b">first\nNNN\n  >second\nNNNN\n"
    (tmp_path / "multi.fa").write_bytes(data)
    rec = store.open_file("multi.fa")
    with pytest.raises(ApiError, match="多条记录"):
        store.save_document_to_file(rec.doc_id)
    assert (tmp_path / "multi.fa").read_bytes() == data


def pairing_paths(tmp_path):
    return tmp_path / "项目 [QA]", tmp_path / "private", tmp_path / "c", tmp_path / "d"


def test_pairing_preserves_other_settings_and_repairs_missing_folder(tmp_path):
    args = pairing_paths(tmp_path)
    project, data, codex, _ = args
    codex.mkdir()
    path = codex / "config.toml"
    old = r"""[mcp_servers.genecode] # installed
  args = [
    "-I", "-m", "genecode_mcp", # previous [project]
    "--root", 'D:\projects [archive]\old'
  ]
  command = "old"

  [mcp_servers.other]
  command = "untouched"
"""
    path.write_text(old, encoding="utf-8-sig")
    backup = install(*args, apply=True, client="codex", codex_app=True)
    manifest = json.loads((backup / "restore.json").read_text(encoding="utf-8"))
    assert (backup / manifest[str(path)]).read_text(encoding="utf-8") == "\ufeff" + old
    servers = tomllib.loads(path.read_text(encoding="utf-8"))["mcp_servers"]
    assert str(project.resolve()) in servers["genecode"]["args"]
    assert servers["other"] == {"command": "untouched"}
    original = path.read_bytes()
    moved = tmp_path / "moved"
    project.rename(moved)
    install(*args, apply=False, client="codex", codex_app=True)
    assert not project.exists()
    assert install(*args, apply=True, client="codex", codex_app=True) is None
    assert project.is_dir() and moved.is_dir() and path.read_bytes() == original
    assert list(data.glob("config-backup-*")) == [backup]


def test_pairing_handles_windows_harness_and_workbuddy_profiles(tmp_path):
    args = pairing_paths(tmp_path)
    patch = args[3] / "profiles/desktop/cordis.patch.yml"
    patch.parent.mkdir(parents=True)
    patch.write_text("[]\n", encoding="utf-8-sig")
    install(*args, apply=True, client="deepseek")
    assert patch.read_text(encoding="utf-8").count("id: mcp-genecode") == 1
    assert install(*args, apply=True, client="deepseek") is None

    home = tmp_path / "workbuddy"
    home.mkdir()
    config = home / "mcp.json"
    config.write_text('{"mcpServers":{"other":{"command":"keep"}}}', encoding="utf-8-sig")
    assert workbuddy_windows.connector(home) is None
    install(*args, apply=True, workbuddy=home, workbuddy_only=True, workbuddy_port=14567)
    config.write_bytes(codecs.BOM_UTF8 + config.read_bytes())
    assert workbuddy_windows.connector(home)["url"] == "http://127.0.0.1:14567/mcp"
    assert workbuddy_windows.select_port(home, None) == 14567
    assert json.loads(config.read_text(encoding="utf-8-sig"))["mcpServers"]["other"]["command"] == "keep"


def test_unresponsive_port_cannot_report_success():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        with pytest.raises(RuntimeError, match="No new process started"):
            workbuddy_windows._check_existing_port(sock.getsockname()[1])
