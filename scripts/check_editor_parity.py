"""Compare the Python/TypeScript engines on synthetic documents only. Run with the wheel installed, on a disposable source tree with npm dependencies."""

import json
import subprocess
import sys
import tempfile
from contextlib import ExitStack
from pathlib import Path

from genecode_mcp.store import (
    GeneCodeStore,
    export_canonical_document,
    parse_text_to_canonical_document,
)
from genecode_mcp.verify import (
    canonical_document_dict,
    fingerprint_document,
    verify_and_preview_patch,
)

root = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]).resolve()
ui = root / "ui"
feat = dict(
    id="m", name="marker", type="misc_feature", start=3, end=7, strand=1, qualifiers={}
)
seg = dict(
    feat, start=1, end=11, segments=[dict(start=1, end=3), dict(start=8, end=11)]
)


def sample(f):
    return canonical_document_dict(
        {"name": "Synthetic", "sequence": "ACGT" * 4, "circular": True, "features": [f]}
    )


def ins(pos=3, s="AA"):
    return {
        "id": "ins",
        "reason": "test",
        "kind": "insert",
        "position": pos,
        "sequence": s,
    }


wrap = dict(feat, start=12, end=3, segments=[dict(start=12, end=16), dict(start=0, end=3)])
data = []
for name, f, ops in [
    ("interior", feat, [ins(4)]),
    ("at_end", feat, [ins(7)]),
    ("origin_head", wrap, [ins(0)]),
    ("origin_tail", wrap, [ins(16)]),
    ("gap", seg, [ins(5)]),
    ("delete_segment", seg, [dict(id="del", kind="delete", start=1, end=3, expectedSequence="CG", reason="test")]),
    ("remove_origin_tail", wrap, [dict(id="del", kind="delete", start=12, end=16, expectedSequence="ACGT", reason="test")]),
    ("duplicate_annotation", feat, [dict(id="a", kind="add_feature", feature=feat, reason="test")]),
    ("at_start", feat, [ins()]),
    ("before_join", seg, [ins(0)]),
    ("invalid_symbol", feat, [ins(4, "?")]),
    ("duplicate_op_id", feat, [ins(1), ins(2)]),
    (
        "replace_exact",
        feat,
        [
            dict(
                id="rep",
                kind="replace",
                start=3,
                end=7,
                expectedSequence="TACG",
                sequence="CCCC",
                reason="test",
            )
        ],
    ),
]:
    doc = sample(f)
    patch = dict(
        schemaVersion=1,
        id="qa",
        title="QA",
        summary=name,
        baseHash=fingerprint_document(doc),
        operations=ops,
    )
    data.append(dict(name=name, document=doc, patch=patch))
ts = """
import {parseAndValidatePatch} from '../src/agent/patchEngine'
import {fingerprintDocument} from '../src/agent/fingerprint'
const cases = DATA
console.log(JSON.stringify(cases.map(({document,patch})=>{
  const v=parseAndValidatePatch(patch,document)
  const r=v.ok?v.result:v
  return r.ok?{ok:true,features:r.document.features,hash:fingerprintDocument(r.document)}:{ok:false,errors:r.errors}
})))
"""
with tempfile.TemporaryDirectory(dir=ui) as case_dir:
    # Close the file before launching Node. Windows cannot execute the POSIX .bin shim.
    script = Path(case_dir) / "parity.ts"
    script.write_text(ts.replace("DATA", json.dumps(data)), encoding="utf-8")
    js = json.loads(
        subprocess.check_output(
            ["node", "node_modules/vite-node/vite-node.mjs", str(script)], cwd=ui, encoding="utf-8"
        ).splitlines()[-1]
    )
results = {}
for c, v in zip(data, js, strict=True):
    py = verify_and_preview_patch(c["document"], c["patch"])
    results[c["name"]] = {
        "python_ok": py["ok"],
        "typescript_ok": v["ok"],
        "match": (
            py["ok"] == v["ok"] and (not py["ok"] or py["afterHash"] == v["hash"])
        ),
        "python_ranges": [
            [f["start"], f["end"], f.get("segments")]
            for f in py["resultingDocument"]["features"]
        ]
        if py["ok"]
        else None,
        "typescript_ranges": [
            [f["start"], f["end"], f.get("segments")] for f in v.get("features", [])
        ]
        if v["ok"]
        else None,
    }
with ExitStack() as cleanup:
    tmp = cleanup.enter_context(tempfile.TemporaryDirectory())
    store = GeneCodeStore(trusted_roots=[tmp], data_dir=Path(tmp))
    cleanup.callback(store.journal.close)  # Release SQLite before deleting its directory.
    rec = store.create_or_activate_document(sample(seg))
    store.sync_from_ui(rec.doc_id, selection={"start": 4, "end": 6})
    results["join_gap"] = {
        "selection": [4, 6],
        "segments": seg["segments"],
        "returned_names": [
            f["name"] for f in store.describe_selection(rec)["overlappingFeatures"]
        ],
    }
    stale = dict(data[0]["patch"], baseHash="old")
    results["stale_rejected"] = not verify_and_preview_patch(sample(feat), stale)["ok"]
    rec2 = store.create_or_activate_document(
        sample(dict(feat, qualifiers={"note": ["n1", "n2"]}))
    )
    exported = export_canonical_document(rec2.document)["content"]
    rr = parse_text_to_canonical_document(exported)
    results["multi_note"] = {
        "before": rec2.document["features"][0]["qualifiers"]["note"],
        "after": rr["features"][-1]["qualifiers"].get("note"),
    }
print(json.dumps(results, indent=2))
assert all(results[c["name"]]["match"] for c in data), "Python and TypeScript differ"
assert results["join_gap"]["returned_names"] == []
assert results["stale_rejected"]
assert results["multi_note"]["before"] == results["multi_note"]["after"]
