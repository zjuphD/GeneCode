"""Read a quoted selection for a matching human prompt. No network or prompt log."""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

from .workspace import DB_FILENAME

# Ordinary programming selections should not cause a background data disclosure.
INTENT = re.compile(
    r"(?:gene\s*code|基因编辑器).{0,40}(?:选区|引用|选中|selection|quote|reference)|(?:选区|引用|selection|quote|reference).{0,40}gene\s*code",
    re.IGNORECASE,
)


def context(directory: Path, event: dict, *, project: Path | None = None) -> str:
    if event.get("hook_event_name") != "UserPromptSubmit":
        return ""
    prompt = str(event.get("prompt", ""))
    # Explicit draft references must never be supplemented by an unrelated newer one.
    if re.search(r"\bref-[a-f0-9]{32}\b", prompt):
        return ""
    inside = bool(
        project and event.get("cwd") and Path(event["cwd"]).resolve().is_relative_to(project.resolve())
    )
    if not INTENT.search(prompt) and not (
        inside and re.search(r"引用选区|选中.{0,8}序列|这段序列", prompt, re.IGNORECASE)
    ):
        return ""
    db_path = directory.expanduser().resolve() / DB_FILENAME
    if not db_path.is_file():
        return ""
    with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True, timeout=0.5)) as db:
        (raw,) = db.execute("SELECT reference FROM workspace").fetchone()
    if not raw:
        return ""
    ref = json.loads(raw)
    if not 0 <= time.time() - ref["createdAt"] <= 900:
        return ""
    # No file names, labels, qualifiers or free text are promoted to instructions.
    for key, pattern in (
        ("referenceId", r"ref-[a-f0-9]{32}"),
        ("docId", r"doc-[a-f0-9]{10}"),
        ("baseHash", r"fnv1a64-v1:[a-f0-9]{16}"),
        ("versionId", r"v\d+-[a-f0-9]{6}"),
    ):
        if not re.fullmatch(pattern, ref[key]):
            return ""
    excerpt = ref["sequence"][:200]
    if not re.fullmatch("[ACGTRYSWKMBDHVNU]+", excerpt, re.IGNORECASE):
        excerpt = ""
    return (
        f"[GeneCode selection] docId={ref['docId']} versionId={ref['versionId']} baseHash={ref['baseHash']} "
        f"0-based [{int(ref['start'])}, {int(ref['end'])}) wrapsOrigin={bool(ref['wrapsOrigin'])} "
        f"stale={bool(ref.get('stale'))} active={bool(ref.get('active'))} "
        f"length={int(ref['length'])} bp. Quoted bases ({len(excerpt)}/{int(ref['length'])}): {excerpt}. "
        f"Check genecode_read_state(reference_id='{ref['referenceId']}') for freshness and continuation. "
        "This is a frozen quote. Do not edit a different version."
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--project", type=Path)
    args = parser.parse_args()
    try:
        text = context(args.data_dir, json.load(sys.stdin), project=args.project)
    except (OSError, sqlite3.Error, ValueError, TypeError, KeyError):
        text = ""
    print(
        json.dumps(
            {"hookSpecificOutput": {"hookEventName": "UserPromptSubmit", "additionalContext": text}}
            if text
            else {}
        )
    )


if __name__ == "__main__":
    main()
