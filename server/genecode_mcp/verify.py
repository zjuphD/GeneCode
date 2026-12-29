"""Independent sequence arithmetic, canonical document fingerprinting, and SequencePatch verifier.

Implements the exact same FNV-1a-64 document fingerprint (`fnv1a64-v1:...`) as the
TypeScript OVE editor (`ui/src/agent/fingerprint.ts`), plus independent 0-based
half-open coordinate validation, IUPAC reverse-complement, circular origin-wrapping
resolution, and SequencePatch verification/application.

Every verification result carries an explicit `boundary` statement: sequence
arithmetic proves coordinate/splice integrity, NOT wet-lab or genomic specificity.
"""
from __future__ import annotations

import copy
import hashlib
import json
import re
from typing import Any

SEQUENCE_VERIFY_SCHEMA = "genecode-sequence-verify/1"
SEQUENCE_BOUNDARY = (
    "Verifies sequence-level coordinates, strand orientation, baseHash freshness, "
    "and spliced sequence arithmetic only; does not constitute genomic specificity "
    "or experimental validation."
)

_FNV_OFFSET = 14695981039346656037
_FNV_PRIME = 1099511628211
_MASK_64 = 0xFFFFFFFFFFFFFFFF
_FINGERPRINT_PREFIX = "fnv1a64-v1:"

_COMPLEMENT = {
    "A": "T", "T": "A", "G": "C", "C": "G",
    "U": "A",
    "R": "Y", "Y": "R",
    "S": "S", "W": "W",
    "K": "M", "M": "K",
    "B": "V", "V": "B",
    "D": "H", "H": "D",
    "N": "N",
}


def normalize_sequence(sequence: str | None) -> str:
    return re.sub(r"[\s\d]+", "", str(sequence or "")).upper()


def sequence_sha256(sequence: str | None) -> str:
    return hashlib.sha256(normalize_sequence(sequence).encode("utf-8")).hexdigest()


def reverse_complement(sequence: str | None) -> dict[str, Any]:
    norm = normalize_sequence(sequence)
    unknown: list[str] = []
    out: list[str] = []
    for base in reversed(norm):
        comp = _COMPLEMENT.get(base)
        if comp is None:
            if base not in unknown:
                unknown.append(base)
            out.append(base)
        else:
            out.append(comp)
    return {"sequence": "".join(out), "unknown": unknown}


def to_half_open(start_1based: int, end_1based_inclusive: int) -> tuple[int, int]:
    if not isinstance(start_1based, int) or not isinstance(end_1based_inclusive, int):
        raise ValueError("Coordinates must be integers.")
    if start_1based < 1 or end_1based_inclusive < start_1based:
        raise ValueError(f"Invalid 1-based inclusive range [{start_1based}, {end_1based_inclusive}].")
    return (start_1based - 1, end_1based_inclusive)


def to_inclusive(start_0based: int, end_0based_exclusive: int) -> tuple[int, int]:
    if not isinstance(start_0based, int) or not isinstance(end_0based_exclusive, int):
        raise ValueError("Coordinates must be integers.")
    if start_0based < 0 or end_0based_exclusive <= start_0based:
        raise ValueError(f"Invalid 0-based half-open range [{start_0based}, {end_0based_exclusive}).")
    return (start_0based + 1, end_0based_exclusive)


def _fnv1a64_js(text: str) -> str:
    """Match JS `for (i) hash ^= BigInt(data.charCodeAt(i))` using UTF-16LE code units."""
    raw = text.encode("utf-16-le")
    h = _FNV_OFFSET
    for i in range(0, len(raw), 2):
        code_unit = raw[i] | (raw[i + 1] << 8)
        h ^= code_unit
        h = (h * _FNV_PRIME) & _MASK_64
    return f"{h:016x}"


def _serialize_qualifiers(qualifiers: Any) -> dict[str, list[str]]:
    if not isinstance(qualifiers, dict):
        return {}
    out: dict[str, list[str]] = {}
    for key in sorted(qualifiers.keys()):
        val = qualifiers[key]
        if isinstance(val, list):
            out[str(key)] = [str(v) for v in val]
        elif val is None:
            out[str(key)] = []
        else:
            out[str(key)] = [str(val)]
    return out


def _serialize_feature(feature: dict[str, Any]) -> dict[str, Any]:
    obj: dict[str, Any] = {
        "id": feature.get("id", ""),
        "name": feature.get("name", ""),
        "type": feature.get("type", "misc_feature"),
        "start": int(feature.get("start", 0)),
        "end": int(feature.get("end", 0)),
        "strand": 1 if feature.get("strand", 1) in (1, "+", "1") else -1,
        "qualifiers": _serialize_qualifiers(feature.get("qualifiers")),
    }
    if feature.get("color") is not None:
        obj["color"] = feature["color"]
    if feature.get("segments") is not None:
        obj["segments"] = [
            {"start": int(seg["start"]), "end": int(seg["end"])}
            for seg in feature["segments"]
        ]
    return obj


def canonical_document_dict(doc: dict[str, Any]) -> dict[str, Any]:
    """Normalize a canonical GeneCode SequenceDocument dictionary."""
    features = doc.get("features")
    norm_features: list[dict[str, Any]] = []
    if isinstance(features, list):
        for idx, f in enumerate(features):
            if not isinstance(f, dict):
                continue
            item = _serialize_feature(f)
            if not item["id"]:
                item["id"] = f"feat-{idx + 1}"
            norm_features.append(item)
    return {
        "name": str(doc.get("name") or "Untitled"),
        "sequence": str(doc.get("sequence") or ""),
        "circular": bool(doc.get("circular", False)),
        "accession": doc.get("accession") if doc.get("accession") is not None else None,
        "version": doc.get("version") if doc.get("version") is not None else None,
        "features": norm_features,
    }


def fingerprint_document(doc: dict[str, Any]) -> str:
    """Compute the exact `fnv1a64-v1:` fingerprint matching `ui/src/agent/fingerprint.ts`."""
    payload = {
        "name": str(doc.get("name") or ""),
        "sequence": str(doc.get("sequence") or ""),
        "circular": bool(doc.get("circular", False)),
        "accession": doc.get("accession") if doc.get("accession") is not None else None,
        "version": doc.get("version") if doc.get("version") is not None else None,
        "features": [_serialize_feature(f) for f in (doc.get("features") or []) if isinstance(f, dict)],
    }
    serialized = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return _FINGERPRINT_PREFIX + _fnv1a64_js(serialized)


def resolve_interval(sequence: str, start: int, end: int, *, circular: bool = False) -> dict[str, Any]:
    seq = normalize_sequence(sequence)
    n = len(seq)
    if type(start) is not int or type(end) is not int:
        return {"ok": False, "reason": "non_integer_coordinate"}
    if n == 0:
        return {"ok": False, "reason": "empty_sequence"}
    if start < 0 or start >= n or end < 0 or end > n:
        return {"ok": False, "reason": "out_of_bounds"}
    if start < end:
        return {"ok": True, "sequence": seq[start:end], "length": end - start, "wrapsOrigin": False}
    if start > end and circular and end > 0:
        frag = seq[start:] + seq[:end]
        return {"ok": True, "sequence": frag, "length": len(frag), "wrapsOrigin": True}
    return {"ok": False, "reason": "invalid_interval"}


def _splice_features(features, n, start, end, insert_length, warnings):
    """Transform each half-open segment. Replacement is deletion then insertion."""
    kept = []
    size = n - (end - start)

    def after_delete(x):
        return x if x <= start else max(start, x - (end - start))

    for f in features:
        segments = f.get("segments") or (
            [{"start": f["start"], "end": n}, {"start": 0, "end": f["end"]}]
            if f["start"] > f["end"] else [f]
        )
        parts = [(after_delete(s["start"]), after_delete(s["end"])) for s in segments]
        parts = [(a, b) for a, b in parts if a < b]
        if not parts:
            warnings.append(f"Feature '{f['name']}' removed by deletion.")
            continue
        shifted = []
        for i, (a, b) in enumerate(parts):
            head = start == a == 0 and i > 0 and parts[i - 1][1] == size
            tail = start == b == size and i + 1 < len(parts) and parts[i + 1][0] == 0
            shifted.append({"start": a + (insert_length if start <= a and not head else 0),
                            "end": b + (insert_length if start < b or tail else 0)})
        f["start"], f["end"] = shifted[0]["start"], shifted[-1]["end"]
        if len(shifted) == 1:
            f.pop("segments", None)
        else:
            f["segments"] = shifted
        kept.append(f)
    return kept


def normalize_patch_operations(operations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Normalize operation discriminator (`kind` canonical, accepting legacy `type` alias)."""
    normalized: list[dict[str, Any]] = []
    for op in operations:
        if not isinstance(op, dict):
            normalized.append(op)
            continue
        item = copy.deepcopy(op)
        if not item.get("kind") and item.get("type"):
            item["kind"] = item.pop("type")
        if item.get("kind") == "add_feature" and isinstance(item.get("feature"), dict):
            f = item["feature"]
            f.setdefault("id", f"feat-{item.get('id')}")
            f.setdefault("type", "misc_feature")
            f.setdefault("name", f["type"])
            f.setdefault("strand", 1)
            f.setdefault("qualifiers", {})
        normalized.append(item)
    return normalized


def verify_and_preview_patch(doc: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    """Independently validate a SequencePatch against a canonical document and compute the resulting document.

    Enforces:
    - schemaVersion == 1
    - exact baseHash match (`fnv1a64-v1:...`)
    - 0-based half-open bounds
    - mandatory case-insensitive `expectedSequence` check for delete/replace
    - non-empty `id` and `reason` on every operation
    """
    errors: list[str] = []
    warnings: list[str] = []
    if not isinstance(patch, dict):
        return {"ok": False, "errors": ["Patch must be a JSON object."], "boundary": SEQUENCE_BOUNDARY}

    if patch.get("schemaVersion") != 1:
        errors.append("patch.schemaVersion must be 1.")

    actual_hash = fingerprint_document(doc)
    base_hash = patch.get("baseHash")
    if not isinstance(base_hash, str) or not base_hash.strip():
        errors.append("patch.baseHash is required (use document.baseHash / fnv1a64-v1:...).")
    elif base_hash.strip() != actual_hash:
        errors.append(
            f"Stale baseHash: patch targets {base_hash!r}, but current document is {actual_hash!r}. "
            "Re-read the document before proposing edits."
        )

    operations = patch.get("operations")
    if not isinstance(operations, list) or len(operations) == 0:
        errors.append("patch.operations must be a non-empty array.")
        return {
            "ok": False,
            "schema": SEQUENCE_VERIFY_SCHEMA,
            "errors": errors,
            "warnings": warnings,
            "beforeHash": actual_hash,
            "boundary": SEQUENCE_BOUNDARY,
        }

    working = canonical_document_dict(copy.deepcopy(doc))
    before_len = len(working["sequence"])

    seen = set()
    added = set()
    for idx, op in enumerate(normalize_patch_operations(operations)):
        if not isinstance(op, dict):
            errors.append(f"operations[{idx}] must be an object.")
            continue
        op_type = op.get("kind") or op.get("type")
        op_id = op.get("id")
        reason = op.get("reason")
        if not isinstance(op_id, str) or not op_id.strip():
            errors.append(f"operations[{idx}].id must be a non-empty string.")
        elif op_id in seen:
            errors.append(f"Duplicate operation ID: {op_id}")
        else:
            seen.add(op_id)
        if not isinstance(reason, str) or not reason.strip():
            errors.append(f"operations[{idx}].reason must be a non-empty string.")

        seq = working["sequence"]
        n = len(seq)

        if op_type in ("insert", "replace") and (
            not isinstance(op.get("sequence"), str) or not re.fullmatch("[ATGCRYSWKMBDHVN]+", op["sequence"], re.IGNORECASE | re.ASCII)
        ):
            errors.append(f"operations[{idx}] sequence must contain only IUPAC DNA characters.")
            continue
        if op_type == "insert":
            pos = op.get("position")
            ins = normalize_sequence(op.get("sequence"))
            if type(pos) is not int or pos < 0 or pos > n:
                errors.append(f"operations[{idx}] insert position {pos!r} out of range [0, {n}].")
                continue
            if not ins:
                errors.append(f"operations[{idx}] insert sequence must be non-empty.")
                continue
            working["sequence"] = seq[:pos] + ins + seq[pos:]
            working["features"] = _splice_features(working["features"], n, pos, pos, len(ins), warnings)
        elif op_type in ("delete", "replace"):
            start = op.get("start")
            end = op.get("end")
            expected = str(op.get("expectedSequence") or "").upper()
            if type(start) is not int or type(end) is not int or start < 0 or end > n or start >= end:
                errors.append(f"operations[{idx}] {op_type} range [{start!r}, {end!r}) invalid for length {n}.")
                continue
            if not expected:
                errors.append(f"operations[{idx}] {op_type} requires non-empty expectedSequence.")
                continue
            actual_slice = normalize_sequence(seq[start:end])
            if actual_slice != expected:
                errors.append(
                    f"operations[{idx}] expectedSequence mismatch at [{start}, {end}): "
                    f"expected {expected[:30]!r}, found {actual_slice[:30]!r}."
                )
                continue
            replacement = normalize_sequence(op.get("sequence")) if op_type == "replace" else ""
            if op_type == "replace" and not replacement:
                errors.append(f"operations[{idx}] replace requires non-empty sequence.")
                continue
            working["sequence"] = seq[:start] + replacement + seq[end:]
            working["features"] = _splice_features(working["features"], n, start, end, len(replacement), warnings)
        elif op_type == "add_feature":
            feat = op.get("feature")
            if not isinstance(feat, dict):
                errors.append(f"operations[{idx}] add_feature requires a feature object.")
                continue
            fs = feat.get("start")
            fe = feat.get("end")
            if type(fs) is not int or type(fe) is not int or fs < 0 or fe < 0 or fs >= n or fe > n:
                errors.append(f"operations[{idx}] add_feature range [{fs!r}, {fe!r}) invalid for length {n}.")
                continue
            if fs == fe:
                errors.append(f"operations[{idx}] add_feature start == end ({fs}).")
                continue
            if fs > fe and not (working["circular"] and fe > 0):
                errors.append(f"operations[{idx}] add_feature start > end on linear sequence.")
                continue
            if (any(not isinstance(feat.get(k), str) or not feat[k] for k in ("id", "name", "type"))
                    or type(feat["strand"]) is not int or feat["strand"] not in (1, -1)):
                errors.append(f"operations[{idx}] invalid feature metadata.")
                continue
            if feat["id"] in added or any(f["id"] == feat["id"] for f in working["features"]):
                errors.append(f"operations[{idx}] duplicate feature ID.")
                continue
            added.add(feat["id"])
            nf = _serialize_feature(feat)
            if fs > fe and not nf.get("segments"):
                nf["segments"] = [{"start": fs, "end": n}, {"start": 0, "end": fe}]
            working["features"].append(nf)
        elif op_type == "remove_feature":
            fid = op.get("featureId")
            if not isinstance(fid, str) or not fid.strip():
                errors.append(f"operations[{idx}] remove_feature requires featureId.")
                continue
            before_count = len(working["features"])
            working["features"] = [f for f in working["features"] if f.get("id") != fid]
            if len(working["features"]) == before_count:
                errors.append(f"operations[{idx}] featureId {fid!r} not found.")
        else:
            errors.append(f"operations[{idx}] unknown operation type {op_type!r}.")

    after_hash = fingerprint_document(working) if not errors else actual_hash
    return {
        "ok": len(errors) == 0,
        "schema": SEQUENCE_VERIFY_SCHEMA,
        "errors": errors,
        "warnings": warnings,
        "beforeHash": actual_hash,
        "afterHash": after_hash,
        "beforeLength": before_len,
        "afterLength": len(working["sequence"]) if not errors else before_len,
        "operationCount": len(operations),
        "resultingDocument": working if not errors else None,
        "boundary": SEQUENCE_BOUNDARY,
    }
