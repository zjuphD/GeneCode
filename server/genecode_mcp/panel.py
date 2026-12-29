"""Private pipe for the DeepSeek desktop renderer. Never connected to the model."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from .companion_http import _execute_app_tool
from .store import GeneCodeStore


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--data-dir", type=Path, required=True)
    args = parser.parse_args()
    store = GeneCodeStore(trusted_roots=[args.root], data_dir=args.data_dir, shared=True)
    for line in sys.stdin.buffer:
        request_id = None
        try:
            request = json.loads(line)
            request_id = request["id"]
            name = request["name"]
            params = request.get("arguments", {})
            if not isinstance(params, dict):
                raise ValueError("Expected an object.")
            if name == "app_poll_updates":
                store.workspace.heartbeat(time.time(), touch=True)
            result = _execute_app_tool(store, name, params)
        except (ValueError, KeyError, TypeError, OSError):
            result = {"isError": True, "content": [{"type": "text", "text": "Invalid editor request."}]}
        print(json.dumps({"id": request_id, "result": result}), flush=True)


if __name__ == "__main__":
    main()
