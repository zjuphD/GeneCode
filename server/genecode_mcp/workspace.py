"""One private, explicitly paired local workspace per data directory.

An outer transaction owns the SQLite write reservation while the store checks
the live version and commits. Read-only polls only fetch a generation number.
"""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from .schemas import ApiError

DB_FILENAME = "workspace-v1.sqlite3"


class SharedWorkspace:
    def __init__(self, directory: Path, roots: list[Path]) -> None:
        self.path = directory / DB_FILENAME
        self.generation = -1
        self.depth = 0
        self.roots = json.dumps(sorted(map(str, roots)))
        fd = os.open(self.path, os.O_CREAT | os.O_RDWR, 0o600)
        os.close(fd)
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS workspace (
                id INTEGER PRIMARY KEY CHECK(id=1), roots TEXT, generation INTEGER,
                state TEXT, reference TEXT, heartbeat REAL DEFAULT 0)""")
            db.execute("INSERT OR IGNORE INTO workspace(id,roots,generation) VALUES(1,?,0)", (self.roots,))
            if db.execute("SELECT roots FROM workspace").fetchone()[0] != self.roots:
                raise ApiError(
                    "This workspace belongs to different trusted roots. Use a separate --data-dir."
                )
            db.commit()

    @contextmanager
    def transaction(self, store, write=False):
        # Calls are serialized within a process by GeneCodeStore._lock.
        if self.depth:
            yield
            return
        self.depth += 1
        try:
            with closing(sqlite3.connect(self.path, timeout=10)) as db, db:
                db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                (generation,) = db.execute("SELECT generation FROM workspace").fetchone()
                if generation != self.generation:
                    body, ref = db.execute("SELECT state,reference FROM workspace").fetchone()
                    store._restore(json.loads(body) if body else {})
                    store._reference = json.loads(ref) if ref else None
                    self.generation = generation
                yield
                if write:
                    reference = store._reference
                    if reference:
                        doc = store._docs.get(reference["docId"])
                        reference = dict(
                            reference,
                            stale=not doc or doc.versions[-1].version_id != reference["versionId"],
                            active=store._active_doc_id == reference["docId"],
                        )
                    db.execute(
                        "UPDATE workspace SET generation=generation+1, state=?, reference=?",
                        (
                            json.dumps(store._snapshot(), default=vars, ensure_ascii=False),
                            json.dumps(reference) if reference else None,
                        ),
                    )
                    self.generation += 1
        except BaseException:
            self.generation = -1
            raise
        finally:
            self.depth -= 1

    def heartbeat(self, now: float, *, touch: bool) -> bool:
        with closing(sqlite3.connect(self.path)) as db, db:
            (last,) = db.execute("SELECT heartbeat FROM workspace").fetchone()
            if touch and now - last > 1.0:
                db.execute("UPDATE workspace SET heartbeat=?", (now,))
            return 0 <= now - last < 4.0
