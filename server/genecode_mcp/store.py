"""Canonical document store, version history, pending patch ledger, and trusted-root filesystem I/O."""
from __future__ import annotations

import codecs
import copy
import hashlib
import os
import re
import threading
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .bio import detect_sequence_format, export_sequence_response, parse_location_spans, parse_sequence_document
from .config import DATA_DIR
from .run_journal import RunJournal
from .schemas import ApiError
from .schemas import SequenceDocument as BioSequenceDocument
from .snapgene import parse_snapgene
from .verify import (
    SEQUENCE_BOUNDARY,
    canonical_document_dict,
    fingerprint_document,
    normalize_patch_operations,
    resolve_interval,
    sequence_sha256,
    verify_and_preview_patch,
)
from .workspace import SharedWorkspace

FASTA_EXTS = {".fa", ".fasta", ".fna", ".fas"}
GENBANK_EXTS = {".gb", ".gbk", ".genbank"}
TEXT_SEQUENCE_EXTS = GENBANK_EXTS | FASTA_EXTS | {".seq", ".txt"}
SUPPORTED_SEQUENCE_EXTS = TEXT_SEQUENCE_EXTS | {".dna"}


def _sequence_file_text(data: bytes, suffix: str) -> str:
    if data.startswith(b"\x09\x00\x00\x00\x0eSnapGene"):
        raise ApiError("This is a SnapGene binary. Open the original .dna file or export GenBank in SnapGene.")
    if b"\x00" in data:
        raise ApiError("Expected a UTF-8 sequence file, not binary data.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ApiError("Cannot read this sequence file as UTF-8. Export a UTF-8 copy.") from exc
    if suffix in GENBANK_EXTS and detect_sequence_format(text) != "genbank":
        raise ApiError("Expected a GenBank file containing LOCUS and ORIGIN. Check the original file.")
    if suffix in FASTA_EXTS:
        header = next((line for line in map(str.strip, text.splitlines()) if line and not line.startswith(";")), "")
        if not header.startswith(">"):
            raise ApiError("Expected a FASTA file with a > header.")
    return text


def _display_name(qualifiers: dict[str, list[str]], fallback: str) -> str:
    for key in ("label", "gene", "product", "note"):
        values = qualifiers.get(key)
        if values and values[0]:
            return values[0]
    return fallback


def _parse_bio_features_to_canonical(bio_doc: BioSequenceDocument) -> list[dict[str, Any]]:
    """Convert 1-based inclusive GenBank features into canonical 0-based half-open GeneCode features."""
    out: list[dict[str, Any]] = []
    seq_len = len(bio_doc.sequence or "")
    for idx, feat in enumerate(bio_doc.features or []):
        loc = str(feat.location or "")
        strand = -1 if "complement(" in loc.lower() else 1
        spans = parse_location_spans(loc)
        if not spans:
            continue
        # parse_location_spans returns 1-based inclusive tuples (start, end)
        segments: list[dict[str, int]] = []
        for s1, e1 in spans:
            s0 = max(0, min(seq_len, int(s1) - 1))
            e0 = max(0, min(seq_len, int(e1)))
            if s0 != e0:
                segments.append({"start": s0, "end": e0})
        if not segments:
            continue
        if len(segments) == 1:
            start, end = segments[0]["start"], segments[0]["end"]
            extra_segs = None
        elif (
            bio_doc.topology == "circular"
            and len(segments) == 2
            and segments[0]["end"] == seq_len
            and segments[1]["start"] == 0
        ):
            # Origin-spanning feature: start > end
            start, end = segments[0]["start"], segments[1]["end"]
            extra_segs = segments
        else:
            start, end = segments[0]["start"], segments[-1]["end"]
            extra_segs = segments

        raw_quals = feat.qualifiers or {}
        qualifiers: dict[str, list[str]] = {}
        for k, v in raw_quals.items():
            if isinstance(v, list):
                qualifiers[str(k)] = [str(item) for item in v]
            else:
                qualifiers[str(k)] = [str(v)]
        label = _display_name(qualifiers, feat.type or f"feature_{idx + 1}")
        entry: dict[str, Any] = {
            "id": f"gb-feat-{idx + 1}",
            "name": str(label),
            "type": str(feat.type or "misc_feature"),
            "start": start,
            "end": end,
            "strand": strand,
            "qualifiers": qualifiers,
        }
        if extra_segs is not None:
            entry["segments"] = extra_segs
        out.append(entry)
    return out


def parse_text_to_canonical_document(raw_text: str, fallback_name: str = "Untitled") -> dict[str, Any]:
    bio_doc = parse_sequence_document(raw_text, fallback_name=fallback_name, strict=True)
    return canonical_document_dict(
        {
            "name": bio_doc.name or fallback_name,
            "sequence": bio_doc.sequence or "",
            "circular": (bio_doc.topology or "").lower() == "circular",
            "accession": bio_doc.accession,
            "version": bio_doc.version,
            "features": _parse_bio_features_to_canonical(bio_doc),
        }
    )


def _file_qualifiers(f: dict[str, Any]) -> dict[str, list[str]]:
    quals = {key: values for key, values in f["qualifiers"].items() if values}
    # Older panels renamed only the display field. Keep extra labels and notes
    # intact, and don't invent a label for an unedited source/gene/note.
    if f["name"] and f["name"] != _display_name(quals, f["type"]):
        quals["label"] = [f["name"], *quals.get("label", [])[1:]]
    return quals


def export_canonical_document(doc: dict[str, Any], fmt: str = "genbank") -> dict[str, Any]:
    """Export canonical document to GenBank or FASTA preserving qualifiers and topology."""
    norm = canonical_document_dict(doc)
    seq = norm["sequence"]
    bio_features: list[dict[str, Any]] = []
    for f in norm["features"]:
        s1 = int(f["start"]) + 1
        e1 = int(f["end"])
        if f.get("segments"):
            parts = [f"{int(seg['start']) + 1}..{int(seg['end'])}" for seg in f["segments"]]
            loc = f"join({','.join(parts)})" if len(parts) > 1 else parts[0]
        elif int(f["start"]) > int(f["end"]) and norm["circular"]:
            loc = f"join({s1}..{len(seq)},1..{e1})"
        else:
            loc = f"{s1}..{e1}"
        if int(f.get("strand", 1)) < 0:
            loc = f"complement({loc})"
        quals = _file_qualifiers(f)
        bio_features.append({"type": f.get("type") or "misc_feature", "location": loc, "qualifiers": quals})

    return export_sequence_response(
        {
            "format": fmt,
            "document": {
                "name": norm["name"],
                "sequence": seq,
                "topology": "circular" if norm["circular"] else "linear",
                "accession": norm.get("accession"),
                "version": norm.get("version"),
                "features": bio_features,
            },
        }
    )


def _preserve_file_metadata(original: str, content: str, fmt: str, doc: dict[str, Any]) -> str:
    """Keep the source record's descriptive fields when only annotations changed."""
    if fmt == "fasta" and original.startswith(">"):
        before = parse_text_to_canonical_document(original)
        if all(before[k] == doc[k] for k in ("name", "circular")):
            return original.splitlines()[0] + "\n" + content.partition("\n")[2]
    if fmt != "genbank" or not original.startswith("LOCUS"):
        return content
    header, features, body = original.partition("\nFEATURES")
    _, origin, tail = body.partition("\nORIGIN")
    if not features or not origin:
        return content
    before = parse_text_to_canonical_document(original)
    if any(before[k] != doc[k] for k in ("name", "circular", "accession", "version", "sequence")):
        return content
    # For a simple rename edit only the matching label line. This preserves
    # location syntax, qualifier order and whitespace even for third-party files.
    blocks = re.split(r"(?m)(?=^ {5}\S)", body.partition("\nORIGIN")[0])
    if len(blocks) - 1 == len(before["features"]) == len(doc["features"]):
        for i, (old, new) in enumerate(zip(before["features"], doc["features"]), 1):
            if old == new:
                continue
            labels = old["qualifiers"].get("label")
            if not labels or not new["name"] or any(c in new["name"] for c in '"\n\r'):
                break
            renamed = {**old["qualifiers"], "label": [new["name"], *labels[1:]]}
            if {**old, "name": new["name"], "qualifiers": renamed} != {**new, "qualifiers": _file_qualifiers(new)}:
                break
            pattern = r'(?m)^ {21}/label="' + re.escape(labels[0]) + r'"(?=\r?$)'
            blocks[i], count = re.subn(pattern, lambda _: ' ' * 21 + f'/label="{new["name"]}"', blocks[i], count=1)
            if not count:
                break
        else:
            return header + features + "".join(blocks) + origin + tail
    # Keep original line endings, references, comments and the unedited ORIGIN.
    block = content.partition("\nFEATURES")[2].partition("\nORIGIN")[0]
    if header.endswith("\r"):
        block = block.replace("\n", "\r\n") + "\r"
    return header + features + block + origin + tail


def _check_saved_record(doc: dict[str, Any], content: str, fmt: str) -> None:
    """Reject a bad round trip before replacing a user's file or clearing dirty."""
    reopened = parse_text_to_canonical_document(content)
    if reopened["sequence"] != doc["sequence"] or reopened["circular"] != doc["circular"]:
        raise ApiError("保存校验失败，重新读取的序列或拓扑不一致。没有写入文件。")
    if fmt != "genbank":
        return
    expected, actual = doc["features"], reopened["features"]
    # The GenBank writer adds a source feature to records without one.
    if not any(f["type"] == "source" for f in expected) and actual and actual[0]["type"] == "source":
        actual = actual[1:]
    fields = ("type", "start", "end", "strand")
    if len(expected) != len(actual) or any(
        (old["name"] and old["name"] != new["name"]) or any(old[k] != new[k] for k in fields)
        or (old.get("segments") and old["segments"] != new.get("segments"))
        or _file_qualifiers(old) != new["qualifiers"]
        for old, new in zip(expected, actual)
    ):
        raise ApiError("保存校验失败，重新读取的注释与当前文档不一致。没有写入文件。")


@dataclass
class VersionEntry:
    version_id: str
    created_at: float
    summary: str
    source: str
    base_hash: str
    length: int
    document: dict[str, Any]


@dataclass
class PendingPatchRecord:
    request_id: str
    doc_id: str
    patch: dict[str, Any]
    verification: dict[str, Any]
    created_at: float
    status: str = "pending"  # pending | applied | rejected
    detail: str = ""


@dataclass
class DocumentRecord:
    doc_id: str
    document: dict[str, Any]
    file_path: str | None = None
    file_sha256: str | None = None
    dirty: bool = False
    selection: dict[str, Any] | None = None
    editor_ui: dict[str, str] = field(default_factory=lambda: {"viewMode": "split", "translationMode": "cds"})
    versions: list[VersionEntry] = field(default_factory=list)
    updated_at: float = field(default_factory=time.time)

    @property
    def base_hash(self) -> str:
        return fingerprint_document(self.document)


class GeneCodeStore:
    """Thread-safe document session store, pending patch queue, version history, and trusted-root FS."""

    def __init__(
        self,
        *,
        trusted_roots: list[str | Path] | None = None,
        data_dir: Path | None = None,
        shared: bool = False,
    ) -> None:
        if shared and not data_dir:
            raise ApiError("Pairing requires an explicit --data-dir.")
        self._reference: dict[str, Any] | None = None
        self._lock = threading.RLock()
        self._docs: dict[str, DocumentRecord] = {}
        self._active_doc_id: str | None = None
        self._pending: dict[str, PendingPatchRecord] = {}
        self._ui_revision: int = 0
        self._ui_commands: list[dict[str, Any]] = []
        self._data_dir = (data_dir or DATA_DIR).expanduser().resolve()
        self._data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.journal = RunJournal(self._data_dir / "run_journal.sqlite3")

        roots: list[Path] = []
        raw_roots = list(trusted_roots or [])
        env_roots = os.environ.get("GENECODE_TRUSTED_ROOTS", "")
        if env_roots:
            raw_roots.extend([item for item in env_roots.split(os.pathsep) if item.strip()])
        if not raw_roots:
            here = Path.cwd().resolve()
            if here in (Path.home().resolve(), Path(here.anchor)):
                here = self._data_dir / "documents"
                here.mkdir(mode=0o700, exist_ok=True)
            raw_roots.append(here)
        for item in raw_roots:
            try:
                p = Path(item).expanduser().resolve()
                if p.exists() and p.is_dir() and p not in roots:
                    roots.append(p)
            except OSError:
                continue
        if not roots:
            raise ApiError("No trusted directory exists. Create the project folder first.")
        self._trusted_roots: list[Path] = roots
        self.workspace = SharedWorkspace(self._data_dir, roots) if shared else None

    @contextmanager
    def _transaction(self, *, write=False):
        with self._lock:
            if self.workspace:
                with self.workspace.transaction(self, write):
                    yield
            else:
                yield

    def _snapshot(self):
        return {"docs": self._docs, "active": self._active_doc_id, "pending": self._pending,
                "revision": self._ui_revision, "commands": self._ui_commands}

    def _restore(self, data):
        self._docs = {}
        for key, item in data.get("docs", {}).items():
            item["versions"] = [VersionEntry(**v) for v in item["versions"]]
            self._docs[key] = DocumentRecord(**item)
        self._active_doc_id = data.get("active")
        self._pending = {k: PendingPatchRecord(**v) for k, v in data.get("pending", {}).items()}
        self._ui_commands = data.get("commands", [])
        self._ui_revision = data.get("revision", 0)

    def pin_selection(self, doc_id: str, base_hash: str, selection: dict | None) -> dict:
        """Freeze only the explicitly quoted bases, independent of the live cursor."""
        with self._transaction(write=True):
            rec = self.get_document(doc_id)
            if not rec or doc_id != self._active_doc_id or base_hash != rec.base_hash:
                raise ApiError("Document or version changed. Select again.")
            seq = rec.document["sequence"]
            if selection is None:
                selection = {"start": 0, "end": len(seq)}
            if not isinstance(selection, dict):
                raise ApiError("Invalid selection.")
            start, end = selection.get("start"), selection.get("end")
            interval = resolve_interval(seq, start, end, circular=rec.document["circular"])
            if not interval["ok"] or bool(selection.get("wrapsOrigin", start > end)) != interval["wrapsOrigin"]:
                raise ApiError("Invalid selection coordinates.")
            self._reference = {
                "referenceId": f"ref-{uuid.uuid4().hex}", "docId": doc_id,
                "versionId": rec.versions[-1].version_id, "baseHash": base_hash,
                "start": start, "end": end, "length": interval["length"],
                "wrapsOrigin": interval["wrapsOrigin"], "sequence": interval["sequence"],
                "createdAt": time.time(),
            }
            self._ui_revision += 1
            return self.reference()

    def clear_reference(self, reference_id: str) -> None:
        with self._transaction(write=True):
            if self._reference and self._reference["referenceId"] != reference_id:
                raise ApiError("Reference replaced in another window. Refresh before clearing.")
            self._reference = None
            self._ui_revision += 1

    def reference(self, reference_id: str = "latest", offset: int = 0) -> dict | None:
        with self._transaction():
            ref = self._reference
            if not ref or reference_id not in ("latest", ref["referenceId"]):
                return None
            if offset < 0 or offset >= ref["length"]:
                raise ApiError("Invalid reference offset.")
            rec = self._docs.get(ref["docId"])
            current = bool(rec and rec.versions[-1].version_id == ref["versionId"] and rec.base_hash == ref["baseHash"])
            chunk = ref["sequence"][offset:offset + 200]
            end = offset + len(chunk)
            return {**ref, "sequence": chunk, "offset": offset, "nextOffset": end if end < ref["length"] else None,
                    "stale": not current, "active": ref["docId"] == self._active_doc_id}


    @property
    def trusted_roots(self) -> list[str]:
        with self._transaction():
            return [str(r) for r in self._trusted_roots]

    def add_trusted_root(self, root: str | Path) -> str:
        resolved = Path(root).expanduser().resolve()
        if not resolved.exists() or not resolved.is_dir():
            raise ApiError(f"Trusted root is not an existing directory: {root}")
        with self._transaction():
            if resolved not in self._trusted_roots:
                if self.workspace:
                    raise ApiError("Paired workspace roots cannot be changed during a session.")
                self._trusted_roots.append(resolved)
        return str(resolved)

    def _resolve_trusted_path(self, raw_path: str, *, must_exist: bool) -> Path:
        if not isinstance(raw_path, str) or not raw_path.strip():
            raise ApiError("Path must be a non-empty string.")
        candidate = Path(raw_path).expanduser()
        if not candidate.is_absolute():
            with self._transaction():
                base = self._trusted_roots[0] if self._trusted_roots else Path.cwd()
            candidate = base / candidate
        try:
            resolved = candidate.resolve(strict=must_exist)
        except OSError as exc:
            raise ApiError(f"Path not accessible: {raw_path} ({exc})") from exc

        with self._transaction():
            roots = list(self._trusted_roots)
        if not any(resolved == root or root in resolved.parents for root in roots):
            raise ApiError(
                f"Path '{resolved}' is outside trusted roots ({', '.join(str(r) for r in roots)}). "
                "Start genecode-mcp with --root <dir> or set GENECODE_TRUSTED_ROOTS."
            )
        # Never allow reading/writing sensitive credential or host config directories
        sensitive_parts = {".ssh", ".aws", ".gnupg", ".kube"}
        if any(part in sensitive_parts for part in resolved.parts) or resolved.name == "config.json" and ".gemini" in resolved.parts:
            raise ApiError(f"Access to sensitive path is denied: {resolved}")
        return resolved

    def list_files(self, directory: str | None = None) -> dict[str, Any]:
        with self._transaction():
            roots = list(self._trusted_roots)
        default_root = next((r for r in roots if ".gemini" not in r.parts), roots[0] if roots else Path.cwd())
        target = self._resolve_trusted_path(directory, must_exist=True) if directory else default_root
        if not target.is_dir():
            raise ApiError(f"Not a directory: {target}")
        entries: list[dict[str, Any]] = []
        for child in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            if child.name.startswith("."):
                continue
            if child.is_dir():
                entries.append({"name": child.name, "path": str(child), "isDir": True})
            elif child.is_file() and child.suffix.lower() in SUPPORTED_SEQUENCE_EXTS:
                entries.append({
                    "name": child.name,
                    "path": str(child),
                    "isDir": False,
                    "size": child.stat().st_size,
                    "ext": child.suffix.lower(),
                })
        return {"directory": str(target), "trustedRoots": [str(r) for r in roots], "entries": entries}

    def open_file(self, raw_path: str) -> DocumentRecord:
        resolved = self._resolve_trusted_path(raw_path, must_exist=True)
        if not resolved.is_file():
            raise ApiError(f"Not a regular file: {resolved}")
        if resolved.suffix.lower() not in SUPPORTED_SEQUENCE_EXTS:
            raise ApiError("Please choose a supported sequence file.")
        with resolved.open("rb") as stream:
            raw_bytes = stream.read(10 * 1024 * 1024 + 1)
        if len(raw_bytes) > 10 * 1024 * 1024:
            raise ApiError("Sequence file exceeds 10 MB limit.")
        if resolved.suffix.lower() == ".dna":
            doc = parse_snapgene(raw_bytes, fallback_name=resolved.stem)
        else:
            text = _sequence_file_text(raw_bytes, resolved.suffix.lower())
            doc = parse_text_to_canonical_document(text, fallback_name=resolved.stem)
        file_sha = hashlib.sha256(raw_bytes).hexdigest()
        return self.create_or_activate_document(
            doc,
            file_path=str(resolved),
            file_sha256=file_sha,
            summary=f"Opened {resolved.name}",
            source="file",
        )

    def open_demo_plasmid(self) -> DocumentRecord:
        demo_path = Path(__file__).resolve().parent / "examples" / "pUC19_demo.gb"
        if not demo_path.exists():
            demo_path = Path(__file__).resolve().parents[2] / "examples" / "pUC19_demo.gb"
        if not demo_path.exists():
            raise ApiError("Bundled pUC19 demo plasmid not found.")
        text = demo_path.read_text(encoding="utf-8")
        doc = parse_text_to_canonical_document(text, fallback_name="pUC19")
        return self.create_or_activate_document(doc, summary="Loaded bundled pUC19 demo plasmid", source="demo")

    def create_or_activate_document(
        self,
        doc: dict[str, Any],
        *,
        doc_id: str | None = None,
        file_path: str | None = None,
        file_sha256: str | None = None,
        summary: str = "Initial document",
        source: str = "agent",
        bump_ui_revision: bool = True,
    ) -> DocumentRecord:
        norm = canonical_document_dict(doc)
        with self._transaction(write=True):
            if doc_id and doc_id in self._docs:
                rec = self._docs[doc_id]
                if rec.base_hash != fingerprint_document(norm):
                    raise ApiError("Existing document differs. Use version-checked sync.")
                if file_path is not None:
                    rec.file_path = file_path
                if file_sha256 is not None:
                    rec.file_sha256 = file_sha256
                rec.updated_at = time.time()
                self._active_doc_id = rec.doc_id
                if bump_ui_revision:
                    self._ui_revision += 1
                return rec
            new_id = doc_id or f"doc-{uuid.uuid4().hex[:10]}"
            rec = DocumentRecord(
                doc_id=new_id,
                document=norm,
                file_path=file_path,
                file_sha256=file_sha256,
                dirty=file_path is None,
            )
            self._append_version_locked(rec, summary=summary, source=source)
            self._docs[new_id] = rec
            self._active_doc_id = new_id
            if bump_ui_revision:
                self._ui_revision += 1
            self._audit("document.open", {"docId": new_id, "name": norm["name"], "length": len(norm["sequence"]), "baseHash": rec.base_hash, "source": source})
            return rec

    def _append_version_locked(self, rec: DocumentRecord, *, summary: str, source: str) -> VersionEntry:
        ver = VersionEntry(
            version_id=f"v{len(rec.versions) + 1}-{uuid.uuid4().hex[:6]}",
            created_at=time.time(),
            summary=summary,
            source=source,
            base_hash=rec.base_hash,
            length=len(rec.document["sequence"]),
            document=copy.deepcopy(rec.document),
        )
        rec.versions.append(ver)
        if len(rec.versions) > 60:
            rec.versions = rec.versions[-60:]
        return ver

    def get_document(self, doc_id: str | None = None) -> DocumentRecord | None:
        with self._transaction():
            target = doc_id or self._active_doc_id
            if not target:
                return None
            return self._docs.get(target)

    def list_documents(self) -> list[dict[str, Any]]:
        with self._transaction():
            return [
                {
                    "docId": rec.doc_id,
                    "name": rec.document["name"],
                    "length": len(rec.document["sequence"]),
                    "circular": rec.document["circular"],
                    "featureCount": len(rec.document["features"]),
                    "baseHash": rec.base_hash,
                    "filePath": rec.file_path,
                    "dirty": rec.dirty,
                    "active": rec.doc_id == self._active_doc_id,
                }
                for rec in self._docs.values()
            ]

    def sync_from_ui(
        self,
        doc_id: str | None,
        *,
        document: dict[str, Any] | None = None,
        selection: dict[str, Any] | None = None,
        clear_selection: bool = False,
        editor_ui: dict[str, Any] | None = None,
        file_path: str | None = None,
        create_new: bool = False,
        expected_hash: str | None = None,
        summary: str = "Manual edit in editor",
    ) -> DocumentRecord:
        with self._transaction(write=True):
            if create_new:
                if document is None:
                    raise ApiError("Cannot create a new document session without a document payload.")
                rec = self.create_or_activate_document(
                    document,
                    doc_id=None,
                    file_path=file_path,
                    summary=summary,
                    source="ui",
                    bump_ui_revision=bool(self.workspace),
                )
            else:
                rec = self._docs.get(doc_id) if doc_id else self.get_document(None)
                if expected_hash and (not rec or rec.base_hash != expected_hash):
                    raise ApiError("Version changed in another editor. Reload before syncing.")
                if rec is None and doc_id:
                    raise ApiError("Unknown document. Reopen it before syncing.")
                if rec is None:
                    if document is None:
                        raise ApiError("No active document to sync.")
                    rec = self.create_or_activate_document(
                        document,
                        doc_id=doc_id,
                        file_path=file_path,
                        summary=summary,
                        source="ui",
                        bump_ui_revision=bool(self.workspace),
                    )
                else:
                    if document is not None:
                        norm = canonical_document_dict(document)
                        old_hash = rec.base_hash
                        new_hash = fingerprint_document(norm)
                        if new_hash != old_hash:
                            self._ui_revision += 1
                            rec.document = norm
                            rec.dirty = True
                            rec.updated_at = time.time()
                            self._append_version_locked(rec, summary=summary, source="ui")
                            # Invalidate any stale pending patches for this document
                            for pend in self._pending.values():
                                if pend.doc_id == rec.doc_id and pend.status == "pending":
                                    pend.status = "rejected"
                                    pend.detail = "Superseded by manual edit in editor."
                    if file_path is not None and not rec.file_path:
                        rec.file_path = file_path
            if clear_selection:
                rec.selection = None
            elif selection is not None:
                rec.selection = selection
            if isinstance(editor_ui, dict):
                rec.editor_ui = {
                    "viewMode": str(editor_ui.get("viewMode") or rec.editor_ui.get("viewMode", "split")),
                    "translationMode": str(editor_ui.get("translationMode") or rec.editor_ui.get("translationMode", "cds")),
                }
            if self._active_doc_id != rec.doc_id:
                self._ui_revision += 1
            self._active_doc_id = rec.doc_id
            return rec

    def propose_patch(self, patch: dict[str, Any], *, doc_id: str | None = None) -> PendingPatchRecord:
        with self._transaction(write=True):
            rec = self.get_document(doc_id)
            if rec is None:
                raise ApiError("No open document. Call genecode_open first.")
            if self.workspace and rec.doc_id != self._active_doc_id:
                raise ApiError("Inactive document. Activate the target tab first.")
            canonical_patch = copy.deepcopy(patch)
            if isinstance(canonical_patch.get("operations"), list):
                canonical_patch["operations"] = normalize_patch_operations(canonical_patch["operations"])
            verification = verify_and_preview_patch(rec.document, canonical_patch)
            request_id = f"patch-{uuid.uuid4().hex[:10]}"
            record = PendingPatchRecord(
                request_id=request_id,
                doc_id=rec.doc_id,
                patch=canonical_patch,
                verification=verification,
                created_at=time.time(),
                status="pending" if verification["ok"] else "rejected",
                detail="Waiting for human confirmation in GeneCode editor." if verification["ok"] else "; ".join(verification["errors"]),
            )
            if verification["ok"]:
                for previous in self._pending.values():
                    if previous.doc_id == rec.doc_id and previous.status == "pending":
                        previous.status, previous.detail = "rejected", "Superseded by a new preview."
            # Recheck on confirmation. A large preview copy need not stay in the ledger.
            if self.workspace:
                record.verification = {k: v for k, v in verification.items() if k != "resultingDocument"}
            self._pending[request_id] = record
            archived = [key for key, value in self._pending.items() if value.status != "pending"]
            for key in archived[:-32]:
                del self._pending[key]
            if verification["ok"]:
                self._ui_revision += 1
            self._audit("patch.propose", {
                "requestId": request_id,
                "docId": rec.doc_id,
                "ok": verification["ok"],
                "beforeHash": verification.get("beforeHash"),
                "afterHash": verification.get("afterHash"),
                "errors": verification.get("errors"),
            })
            return record

    def get_pending_patch(self, doc_id: str | None = None) -> PendingPatchRecord | None:
        with self._transaction():
            rec = self.get_document(doc_id)
            if rec is None:
                return None
            pending = [p for p in self._pending.values() if p.doc_id == rec.doc_id and p.status == "pending"]
            if not pending:
                return None
            pending.sort(key=lambda p: p.created_at, reverse=True)
            return pending[0]

    def apply_confirmed_patch(
        self,
        request_id: str,
        *,
        resulting_document: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """App-only mutation: apply a human-confirmed pending patch and record a new version."""
        with self._transaction(write=True):
            pend = self._pending.get(request_id)
            if pend is None:
                raise ApiError(f"Unknown patch requestId: {request_id}")
            if pend.status != "pending":
                raise ApiError(f"Patch {request_id} is already {pend.status}: {pend.detail}")
            rec = self._docs.get(pend.doc_id)
            if rec is None:
                raise ApiError(f"Document {pend.doc_id} no longer exists.")

            # Re-verify against the LIVE document right before commit (single-writer baseHash lock!)
            recheck = verify_and_preview_patch(rec.document, pend.patch)
            if not recheck["ok"] or recheck["resultingDocument"] is None:
                pend.status = "rejected"
                pend.detail = "; ".join(recheck["errors"])
                raise ApiError(f"Patch rejected on commit: {pend.detail}")

            expected_doc = recheck["resultingDocument"]
            if self._active_doc_id != rec.doc_id:
                raise ApiError("Activate the original document before confirming.")
            if resulting_document is not None:
                def content(doc):
                    norm = canonical_document_dict(doc)
                    for feature in norm["features"]:
                        feature.pop("color", None)  # OVE assigns presentation colors.
                    return {k: norm[k] for k in ("sequence", "name", "circular", "features")}
                if content(resulting_document) != content(expected_doc):
                    raise ApiError("Independent verifier mismatch: preview and server annotations or sequence differ.")
            rec.document = expected_doc
            self._ui_revision += 1
            rec.dirty = True
            rec.updated_at = time.time()
            ver = self._append_version_locked(
                rec,
                summary=str(pend.patch.get("title") or pend.patch.get("summary") or f"Applied patch {request_id}"),
                source="confirmed-patch",
            )
            pend.status = "applied"
            pend.detail = f"Applied as version {ver.version_id} ({len(rec.document['sequence'])} bp)"
            self._audit("patch.apply", {
                "requestId": request_id,
                "docId": rec.doc_id,
                "versionId": ver.version_id,
                "beforeHash": recheck["beforeHash"],
                "afterHash": rec.base_hash,
                "length": len(rec.document["sequence"]),
            })
            return {
                "ok": True,
                "docId": rec.doc_id,
                "requestId": request_id,
                "versionId": ver.version_id,
                "baseHash": rec.base_hash,
                "length": len(rec.document["sequence"]),
                "document": copy.deepcopy(rec.document),
                "boundary": SEQUENCE_BOUNDARY,
            }

    def reject_pending_patch(self, request_id: str, reason: str = "Declined by user") -> dict[str, Any]:
        with self._transaction(write=True):
            pend = self._pending.get(request_id)
            if pend is None:
                return {"ok": True, "requestId": request_id, "status": "unknown"}
            if pend.status != "pending":
                return {"ok": True, "requestId": request_id, "status": pend.status, "detail": pend.detail}
            pend.status = "rejected"
            pend.detail = reason
            self._ui_revision += 1
            self._audit("patch.reject", {"requestId": request_id, "docId": pend.doc_id, "reason": reason})
            return {"ok": True, "requestId": request_id, "status": "rejected", "detail": reason}

    def rollback_version(self, doc_id: str | None, version_id: str) -> dict[str, Any]:
        """App-only mutation: restore a previous version by appending a new version (non-destructive)."""
        with self._transaction(write=True):
            rec = self.get_document(doc_id)
            if rec is None:
                raise ApiError("No open document.")
            match = next((v for v in rec.versions if v.version_id == version_id), None)
            if match is None:
                raise ApiError(f"Version {version_id!r} not found.")
            for item in self._pending.values():
                if item.doc_id == rec.doc_id and item.status == "pending":
                    item.status, item.detail = "rejected", "Document rolled back."
            rec.selection = None
            rec.document = copy.deepcopy(match.document)
            rec.dirty = True
            rec.updated_at = time.time()
            ver = self._append_version_locked(rec, summary=f"Rolled back to {version_id}", source="rollback")
            self._ui_revision += 1
            self._audit("document.rollback", {"docId": rec.doc_id, "targetVersion": version_id, "newVersion": ver.version_id, "baseHash": rec.base_hash})
            return {
                "ok": True,
                "docId": rec.doc_id,
                "versionId": ver.version_id,
                "baseHash": rec.base_hash,
                "document": copy.deepcopy(rec.document),
            }

    def save_document_to_file(
        self,
        doc_id: str | None,
        *,
        path: str | None = None,
        fmt: str | None = None,
        allow_lossy: bool = False,
        overwrite: bool = False,
        expected_hash: str | None = None,
    ) -> dict[str, Any]:
        """App-only mutation: export and atomically write document inside trusted roots."""
        with self._transaction(write=True):
            rec = self.get_document(doc_id)
            if rec is None:
                raise ApiError("No open document to save.")
            # Hold the workspace write transaction across validation and the atomic file replace.
            if self.workspace and (not doc_id or self._active_doc_id != doc_id or not expected_hash):
                raise ApiError("Confirm the active document and its version before saving.")
            if expected_hash is not None and rec.base_hash != expected_hash:
                raise ApiError("Version changed in another editor. Reload before saving.")
            target_raw = path or rec.file_path
            if not target_raw:
                raise ApiError("Specify a destination path inside trusted roots.")
            resolved = self._resolve_trusted_path(target_raw, must_exist=False)
            ext = resolved.suffix.lower()
            if ext == ".dna":
                raise ApiError("SnapGene .dna files are read-only here. Save as .gb or export .dna from the editor.")
            if ext not in TEXT_SEQUENCE_EXTS:
                raise ApiError("Use a supported sequence file extension.")
            inferred_fmt = (fmt or ("fasta" if ext in FASTA_EXTS else "genbank")).strip().lower()
            if ((ext in FASTA_EXTS and inferred_fmt != "fasta")
                    or (ext in GENBANK_EXTS and inferred_fmt != "genbank")):
                raise ApiError("Save format and file extension must match.")
            if inferred_fmt == "fasta" and rec.document["features"] and not allow_lossy:
                raise ApiError("FASTA export drops annotations. Export as .gb or pass allowLossy=true.")
            original = None
            keep_bom = False
            same_file = bool(rec.file_path and Path(rec.file_path).resolve() == resolved)
            if resolved.exists():
                if same_file:
                    previous = resolved.read_bytes()
                    if not rec.file_sha256 or hashlib.sha256(previous).hexdigest() != rec.file_sha256:
                        raise ApiError("File changed on disk. Reopen it or save under a different name.")
                    original = _sequence_file_text(previous, ext)
                    keep_bom = previous.startswith(codecs.BOM_UTF8)
                    if len(re.findall(r"^[ \t]*(?:>|LOCUS\s)", original, re.MULTILINE)) > 1:
                        raise ApiError("原文件含多条记录。请将当前记录另存为新文件，保留原文件。")
                    # An older build may have imported a different sequence from
                    # these exact bytes. The file digest alone won't catch that.
                    # Only compare complete histories (older entries can expire).
                    if rec.versions and rec.versions[0].source == "file":
                        on_disk = parse_sequence_document(original, strict=True).sequence
                        if not any(v.document["sequence"] == on_disk for v in rec.versions):
                            raise ApiError("The saved session does not match the original sequence. "
                                           "Reopen the file or save to a different name.")
                elif self.workspace or not overwrite:
                    raise ApiError(f"File already exists: {resolved}. Choose a new filename.")

            # Save As can reuse the original header only if it still belongs to
            # the exact record we opened. Never copy a different on-disk revision.
            source_text = original
            if (not same_file and rec.file_path and rec.file_sha256
                    and Path(rec.file_path).suffix.lower() in TEXT_SEQUENCE_EXTS):
                try:
                    source = self._resolve_trusted_path(rec.file_path, must_exist=True)
                    with source.open("rb") as stream:
                        previous = stream.read(10 * 1024 * 1024 + 1)
                    if hashlib.sha256(previous).hexdigest() == rec.file_sha256:
                        source_text = _sequence_file_text(previous, source.suffix.lower())
                except (ApiError, OSError):
                    pass  # Moving/removing the source should not prevent Save As.
            exported = export_canonical_document(rec.document, fmt=inferred_fmt)
            content = exported.get("content") or ""
            if source_text is not None and len(re.findall(r"^[ \t]*(?:>|LOCUS\s)", source_text, re.MULTILINE)) <= 1:
                content = _preserve_file_metadata(source_text, content, inferred_fmt, rec.document)
            _check_saved_record(rec.document, content, inferred_fmt)
            raw_bytes = content.encode("utf-8-sig" if keep_bom else "utf-8")
            resolved.parent.mkdir(parents=True, exist_ok=True)
            tmp = resolved.parent / f".{resolved.name}.tmp-{os.getpid()}-{uuid.uuid4().hex[:6]}"
            try:
                tmp.write_bytes(raw_bytes)
                if original is not None:
                    if not resolved.is_file() or hashlib.sha256(resolved.read_bytes()).hexdigest() != rec.file_sha256:
                        raise ApiError("File changed on disk. Reopen it or save under a different name.")
                    tmp.chmod(resolved.stat().st_mode & 0o777)
                tmp.replace(resolved)
            finally:
                tmp.unlink(missing_ok=True)
            rec.file_path = str(resolved)
            rec.file_sha256 = hashlib.sha256(raw_bytes).hexdigest()
            rec.dirty = False
            self._audit("document.save", {"docId": rec.doc_id, "path": str(resolved), "format": inferred_fmt, "bytes": len(raw_bytes)})
            return {
                "ok": True,
                "docId": rec.doc_id,
                "path": str(resolved),
                "format": inferred_fmt,
                "bytes": len(raw_bytes),
                "sha256": rec.file_sha256,
            }

    def enqueue_ui_commands(
        self, doc_id: str, request_id: str, commands: list[dict[str, Any]], *, expected_hash: str | None = None,
    ) -> int:
        with self._transaction(write=True):
            rec = self._docs.get(doc_id)
            if not rec or (self.workspace and self._active_doc_id != doc_id) or (expected_hash and expected_hash != rec.base_hash):
                raise ApiError("Command target changed. Read the active tab again.")
            self._ui_revision += 1
            self._ui_commands.append({
                "revision": self._ui_revision,
                "createdAt": time.time(),
                "baseHash": rec.base_hash,
                "docId": doc_id,
                "requestId": request_id,
                "commands": copy.deepcopy(commands),
            })
            if len(self._ui_commands) > 32:
                self._ui_commands = self._ui_commands[-32:]
            return self._ui_revision

    def acknowledge(self, request_id: str, doc_id: str, base_hash: str) -> None:
        with self._transaction(write=True):
            rec = self.get_document()
            for cmd in self._ui_commands:
                if (cmd["requestId"] == request_id and cmd["docId"] == doc_id and rec
                        and rec.doc_id == doc_id and cmd["baseHash"] == rec.base_hash == base_hash):
                    cmd["ack"] = True
                    return
            raise ApiError("Command target changed before acknowledgement.")

    def command_status(self, doc_id):
        with self._transaction():
            return [{"requestId": c["requestId"], "acknowledged": bool(c.get("ack"))}
                    for c in self._ui_commands if c["docId"] == doc_id][-5:]

    def poll_ui_updates(self, since_revision: int = 0) -> dict[str, Any]:
        with self._transaction():
            restarted = since_revision > self._ui_revision
            if self._ui_revision == since_revision and not self.workspace:
                return {"changed": False, "revision": self._ui_revision}
            rec = self.get_document()
            # A single poll only carries one active document. Commands belonging to
            # another tab must never be replayed against the active document.
            new_commands = [
                c for c in self._ui_commands
                if rec is not None and c["docId"] == rec.doc_id
                and not c.get("ack") and time.time() - c.get("createdAt", 0) < 90
                and c["baseHash"] == rec.versions[-1].base_hash
                and (self.workspace or restarted or c["revision"] > since_revision)
            ]
            if self._ui_revision == since_revision and not new_commands:
                return {"changed": False, "revision": self._ui_revision}
            pending = self.get_pending_patch(rec.doc_id) if rec else None
            return {
                "changed": True,
                "restarted": restarted,
                "revision": self._ui_revision,
                "docId": rec.doc_id if rec else None,
                "baseHash": rec.base_hash if rec else None,
                "document": copy.deepcopy(rec.document) if rec else None,
                "filePath": rec.file_path if rec else None,
                "dirty": rec.dirty if rec else False,
                "versions": self.version_summary(rec.doc_id) if rec else [],
                "documents": self.list_documents(),
                "pendingPatch": {
                    "requestId": pending.request_id,
                    "patch": pending.patch,
                    "verification": {k: v for k, v in pending.verification.items() if k != "resultingDocument"},
                }
                if pending
                else None,
                "commands": new_commands,
                "reference": self.reference(),
            }

    def version_summary(self, doc_id: str | None = None) -> list[dict[str, Any]]:
        with self._transaction():
            rec = self.get_document(doc_id)
            if rec is None:
                return []
            return [
                {
                    "versionId": v.version_id,
                    "createdAt": v.created_at,
                    "summary": v.summary,
                    "source": v.source,
                    "baseHash": v.base_hash,
                    "length": v.length,
                }
                for v in reversed(rec.versions)
            ]

    def compact_document_summary(self, rec: DocumentRecord, *, include_sequence_limit: int = 0) -> dict[str, Any]:
        seq = rec.document["sequence"]
        truncated = len(seq) > include_sequence_limit
        return {
            "docId": rec.doc_id,
            "name": rec.document["name"],
            "length": len(seq),
            "circular": rec.document["circular"],
            "baseHash": rec.base_hash,
            "dnaSha256": sequence_sha256(seq),
            "filePath": rec.file_path,
            "dirty": rec.dirty,
            "featureCount": len(rec.document["features"]),
            "features": [{k: f[k] for k in ("id", "name", "type", "start", "end", "strand", "segments") if k in f}
                         for f in rec.document["features"][:20]],
            "selection": rec.selection,
            "editorUi": rec.editor_ui,
            "versionCount": len(rec.versions),
            "truncated": truncated,
            "document": None if truncated else copy.deepcopy(rec.document),
        }

    def describe_selection(self, rec: DocumentRecord) -> dict[str, Any] | None:
        sel = rec.selection
        if not isinstance(sel, dict):
            return None
        start = sel.get("start")
        end = sel.get("end")
        if not isinstance(start, (int, float)) or not isinstance(end, (int, float)):
            return None
        s, e = int(start), int(end)
        if s == e:
            return None
        seq = rec.document["sequence"]
        n = len(seq)
        if n == 0:
            return None
        wraps = bool(sel.get("wrapsOrigin")) or (s > e and rec.document["circular"])
        if wraps and rec.document["circular"]:
            sub = seq[max(0, s):] + seq[:max(0, min(e, n))]
            sel_intervals = [(max(0, s), n), (0, max(0, min(e, n)))]
        else:
            lo, hi = max(0, min(s, e)), min(n, max(s, e))
            sub = seq[lo:hi]
            sel_intervals = [(lo, hi)]
        if not sub:
            return None
        gc = sum(1 for ch in sub.upper() if ch in ("G", "C"))
        gc_pct = round((gc / len(sub)) * 100.0, 1)
        overlapping: list[dict[str, Any]] = []
        for feat in rec.document["features"]:
            fs, fe = int(feat.get("start", 0)), int(feat.get("end", 0))
            parts = feat.get("segments") or ([{"start": fs, "end": n}, {"start": 0, "end": fe}]
                                            if fs > fe else [feat])
            if any(max(lo, part["start"]) < min(hi, part["end"]) for lo, hi in sel_intervals for part in parts):
                overlapping.append({
                    "name": feat.get("name"),
                    "type": feat.get("type"),
                    "start": fs,
                    "end": fe,
                    "strand": feat.get("strand", 1),
                })
        excerpt = sub if len(sub) <= 300 else f"{sub[:150]}...{sub[-150:]}"
        return {
            "start": s,
            "end": e,
            "wrapsOrigin": wraps,
            "length": len(sub),
            "gcPercent": gc_pct,
            "overlappingFeatures": overlapping[:20],
            "sequenceExcerpt": excerpt,
        }

    def _audit(self, event_type: str, payload: dict[str, Any]) -> None:
        try:
            self.journal.append_event({
                "run_id": str(payload.get("docId") or "genecode"),
                "event_id": f"evt-{uuid.uuid4().hex[:10]}",
                "sequence": self._ui_revision,
                "event_type": event_type,
                "tool": "genecode_mcp",
                "status": "ok",
                "timestamp": time.time(),
                "payload": payload,
            })
        except Exception:
            pass
