"""Read the binary sequence, notes and annotations used by GeneCode's .dna editor."""
from __future__ import annotations

import re
from struct import Struct
from typing import Any
from xml.etree import ElementTree as ET

from .schemas import ApiError
from .verify import canonical_document_dict

_PACKET = Struct(">BI")
_COOKIE = _PACKET.pack(9, 14) + b"SnapGene"
_RANGE = re.compile(r"([0-9]{1,10})(?:-([0-9]{1,10}))?")


def _xml(payload: bytes, tag: str) -> ET.Element:
    try:
        text = payload.decode("utf-8-sig")
        # SnapGene metadata is UTF-8 XML without external or internal DTDs.
        if "\0" in text or "<!DOCTYPE" in text:
            raise ApiError("Unsupported SnapGene XML declaration.")
        root = ET.fromstring(text)
    except (ET.ParseError, UnicodeError, ValueError) as exc:
        raise ApiError(f"Invalid SnapGene {tag} XML.") from exc
    if root.tag != tag:
        raise ApiError(f"Expected SnapGene {tag} XML.")
    return root


def _feature(node: ET.Element, index: int, length: int, circular: bool) -> dict[str, Any]:
    # SnapGene uses one-based inclusive segments, GeneCode uses [start, end).
    segments = []
    color = None
    for segment in node.findall("Segment"):
        match = _RANGE.fullmatch(segment.get("range", ""))
        if not match:
            raise ApiError("Invalid SnapGene segment range.")
        start = int(match[1]) - 1
        end = int(match[2] or match[1])
        if not (0 <= start < length and 0 < end <= length):
            raise ApiError("SnapGene segment is outside the sequence.")
        if end <= start:
            if not circular:
                raise ApiError("SnapGene segment wraps a linear sequence.")
            segments.append({"start": start, "end": length})
            start = 0
        segments.append({"start": start, "end": end})
        color = segment.get("color") or color
    if not segments or (not circular and segments[0]["start"] >= segments[-1]["end"]):
        raise ApiError("Invalid SnapGene feature location.")

    qualifiers: dict[str, list[str]] = {}
    for q in node.findall("Q"):
        key = q.get("name")
        if key:
            values = qualifiers.setdefault(key, [])
            for v in q.findall("V"):
                values.append(v.get("text", v.get("int", v.text or "")))
    if qualifiers.get("color"):
        color = qualifiers["color"][0]

    kind = node.get("type") or "misc_feature"
    result = {
        "id": f"feature-{index}",
        "type": kind,
        "name": node.get("name") or kind,
        "strand": -1 if node.get("directionality") == "2" else 1,
        "start": segments[0]["start"],
        "end": segments[-1]["end"],
        "qualifiers": qualifiers,
    }
    if color:
        result["color"] = color
    if len(segments) > 1:
        result["segments"] = segments
    return result


def parse_snapgene(data: bytes, fallback_name: str) -> dict[str, Any]:
    """Parse a size-limited file without decoding binary packets as text."""
    if len(data) < 19 or not data.startswith(_COOKIE) or data[13:15] != b"\x00\x01":
        raise ApiError("Invalid SnapGene .dna header. Use a binary SnapGene DNA file.")
    offset = 19  # 5-byte packet header and 14-byte file description
    sequence = None
    circular = False
    name = fallback_name
    annotations: list[ET.Element] = []
    while offset < len(data):
        if len(data) - offset < _PACKET.size:
            raise ApiError("Truncated SnapGene packet header.")
        tag, size = _PACKET.unpack_from(data, offset)
        offset += _PACKET.size
        end = offset + size
        if end > len(data):
            raise ApiError("Truncated SnapGene packet.")
        if tag == 0:
            if sequence is not None or size < 2:
                raise ApiError("Expected one nonempty SnapGene DNA sequence.")
            circular = bool(data[offset] & 1)
            bases = data[offset + 1:end].upper()
            if not re.fullmatch(rb"[ACGTURYSWKMBDHVN]+", bases):
                raise ApiError("Invalid SnapGene DNA sequence.")
            sequence = bases.decode("ascii")
        elif tag == 6:
            label = (_xml(data[offset:end], "Notes").findtext("CustomMapLabel") or "").strip()
            if label and "/" not in label and "\\" not in label:
                name = label
        elif tag == 10:
            annotations.extend(_xml(data[offset:end], "Features").findall("Feature"))
        # Skip unrelated packets (history, traces, etc.) by their declared size.
        offset = end

    if not sequence:
        raise ApiError("No supported DNA sequence in this SnapGene file.")
    return canonical_document_dict({
        "name": name,
        "sequence": sequence,
        "circular": circular,
        "features": [_feature(node, i, len(sequence), circular) for i, node in enumerate(annotations)],
    })
