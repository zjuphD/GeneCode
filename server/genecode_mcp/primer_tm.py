"""Nearest-neighbor primer Tm estimation (SantaLucia 1998 + Primer3 divalent salt correction).

Pure Python stdlib implementation with explicit reaction-condition reporting.
"""
from __future__ import annotations

import math
import re
from typing import Any

from .schemas import ApiError

# SantaLucia 1998 unified parameters (kcal/mol for dH, cal/(mol*K) for dS)
_DH = {
    "AA": -7.9, "TT": -7.9, "AT": -7.2, "TA": -7.2,
    "CA": -8.5, "TG": -8.5, "GT": -8.4, "AC": -8.4,
    "CT": -7.8, "AG": -7.8, "GA": -8.2, "TC": -8.2,
    "CG": -10.6, "GC": -9.8, "GG": -8.0, "CC": -8.0,
}
_DS = {
    "AA": -22.2, "TT": -22.2, "AT": -20.4, "TA": -21.3,
    "CA": -22.7, "TG": -22.7, "GT": -22.4, "AC": -22.4,
    "CT": -21.0, "AG": -21.0, "GA": -22.2, "TC": -22.2,
    "CG": -27.2, "GC": -24.4, "GG": -19.9, "CC": -19.9,
}
_R_CAL = 1.987


def _is_self_complementary(seq: str) -> bool:
    comp = str.maketrans("ACGT", "TGCA")
    return seq == seq.translate(comp)[::-1]


def tm_santalucia(
    seq: str,
    *,
    mv: float = 50.0,
    dv: float = 1.5,
    dntp: float = 0.2,
    dna_nm: float = 250.0,
) -> float:
    """Compute DNA duplex melting temperature (°C) using SantaLucia 1998 + von Ahsen divalent correction."""
    s = seq.upper()
    dh = 0.2  # initiation
    ds = -5.7
    # Terminal A/T penalty
    if s[0] in ("A", "T"):
        dh += 2.2
        ds += 6.9
    if s[-1] in ("A", "T"):
        dh += 2.2
        ds += 6.9
    if _is_self_complementary(s):
        ds -= 1.4

    for i in range(len(s) - 1):
        pair = s[i : i + 2]
        dh += _DH[pair]
        ds += _DS[pair]

    # Free Mg2+ after dNTP chelation, converted to monovalent equivalent (von Ahsen 2001 / Primer3)
    free_mg = max(0.0, dv - dntp)
    monovalent_eq_mm = mv + 120.0 * math.sqrt(free_mg)
    monovalent_m = max(1e-6, monovalent_eq_mm / 1000.0)
    # SantaLucia 1998 salt correction on dS
    ds_salt = ds + 0.368 * (len(s) - 1) * math.log(monovalent_m)

    ct = max(1e-12, dna_nm * 1e-9)
    sym_factor = 1.0 if _is_self_complementary(s) else 4.0
    tm_k = (dh * 1000.0) / (ds_salt + _R_CAL * math.log(ct / sym_factor))
    return tm_k - 273.15


def primer_annotation_tm(payload: dict[str, Any]) -> dict[str, Any]:
    """Estimate Tm for an already-bound primer core (10-200 unambiguous ACGT bases)."""
    core = payload.get("bindingSequence") if isinstance(payload, dict) else None
    if not isinstance(core, str) or not re.fullmatch(r"[ACGTacgt]{10,200}", core):
        raise ApiError("Tm estimation requires 10-200 unambiguous ACGT bases.")
    conditions = {
        "naMm": float(payload.get("naMm", 50)),
        "mgMm": float(payload.get("mgMm", 1.5)),
        "dntpTotalMm": float(payload.get("dntpTotalMm", 0.2)),
        "primerNm": float(payload.get("primerNm", 250)),
    }
    value = tm_santalucia(
        core.upper(),
        mv=conditions["naMm"],
        dv=conditions["mgMm"],
        dntp=conditions["dntpTotalMm"],
        dna_nm=conditions["primerNm"],
    )
    return {
        "tmC": round(value, 1),
        "method": "santalucia-1998-primer3",
        "conditions": conditions,
    }
