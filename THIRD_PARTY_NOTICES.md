# Third-Party Notices

GeneCode incorporates or depends on the following open-source projects:

1. **Open Vector Editor (`@teselagen/ove`) & `@teselagen/bio-parsers`**
   - Copyright (c) TeselaGen Biotechnology, Inc.
   - License: MIT License (https://github.com/TeselaGen/tg-oss)
   - Note: Proprietary macOS fonts (`Menlo.ttf`, `Monaco.ttf`) and their embedded
     `@font-face` data URIs have been removed from the vendored fork in
     `ui/packages/genecode-ove/` and replaced with standard system monospace
     CSS fallbacks.

2. **Model Context Protocol SDK (`mcp`, `@modelcontextprotocol/ext-apps`)**
   - Copyright (c) Model Context Protocol Contributors
   - License: MIT License

3. **React, Material UI (`@mui/material`), Blueprint (`@blueprintjs/core`), Lucide Icons**
   - Licenses: MIT / Apache-2.0 / ISC (see `ui/package.json` for exact versions).

4. **Python Deterministic Engine (`server/genecode_mcp/bio.py`, `checks.py`, `verify.py`, `primer_tm.py`)**
   - Implemented with Python standard library only (zero third-party bioinformatics GPL dependencies).
   - Thermodynamic parameters follow SantaLucia (1998) unified nearest-neighbor values and von Ahsen et al. (2001) divalent salt correction.
