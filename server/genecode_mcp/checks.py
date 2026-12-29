"""Deterministic specificity and off-target checks (extracted cleanly from legacy agent.py, zero LLM dependencies)."""
from __future__ import annotations

from typing import Any

from .bio import (
    PAM_LIBRARY,
    accession_base,
    allowed_accession_bases,
    candidate_hit_quality,
    classify_genome_offtarget,
    classify_rt_specificity,
    classify_sirna_transcriptome_offtarget,
    clean_sequence_letters,
    collect_target_sites,
    count_mismatches,
    fetch_fasta,
    organism_entrez_query,
    run_blast_sync,
    summarize_primer_blast,
)
from .schemas import ApiError


def check_rt_specificity_response(payload: dict[str, Any]) -> dict[str, Any]:
    results = payload.get("results") or []
    species = (payload.get("species") or "").strip()
    strain = (payload.get("strain") or "").strip()
    target_accession = (payload.get("accession") or "").strip() or None
    limit = max(1, min(int(payload.get("limit") or 3), 3))
    if not isinstance(results, list) or not results:
        raise ApiError("No RT-qPCR candidate results provided for specificity check.")

    entrez_query = organism_entrez_query(species, strain)
    checked: list[dict[str, Any]] = []
    degraded = 0
    for result in results[:limit]:
        if not isinstance(result, dict) or not result.get("f") or not result.get("r"):
            continue
        try:
            forward_data = run_blast_sync(result["f"], "nt", entrez_query=entrez_query)
            reverse_data = run_blast_sync(result["r"], "nt", entrez_query=entrez_query)
            forward_summary = summarize_primer_blast(forward_data, target_accession)
            reverse_summary = summarize_primer_blast(reverse_data, target_accession)
            status = classify_rt_specificity(forward_summary, reverse_summary)
            checked.append(
                {
                    "f": result["f"],
                    "r": result["r"],
                    "specificityCheck": {
                        "status": status,
                        "database": "nt",
                        "scope": entrez_query or "unfiltered",
                        "forward": forward_summary,
                        "reverse": reverse_summary,
                        "summary": f"F off-target exact {forward_summary['off_target_exact']} | R off-target exact {reverse_summary['off_target_exact']}",
                    },
                }
            )
        except ApiError as exc:
            degraded += 1
            checked.append(
                {
                    "f": result["f"],
                    "r": result["r"],
                    "specificityCheck": {
                        "status": "Unavailable",
                        "database": "nt",
                        "scope": entrez_query or "unfiltered",
                        "summary": str(exc),
                        "error": str(exc),
                    },
                }
            )

    messages = ["Completed remote RT-qPCR specificity check via NCBI BLAST nt."]
    if degraded:
        messages.append(f"{degraded} candidate(s) marked Unavailable due to upstream BLAST errors.")
    return {"meta": {"checked": len(checked), "limit": limit}, "messages": messages, "results": checked}


def analyze_sirna_with_blast(
    result: dict[str, Any], species: str, strain: str, target_accession: str | None
) -> dict[str, Any]:
    query = clean_sequence_letters(result.get("target_seq_dna") or result.get("target_seq") or "")
    if len(query) < 18:
        raise ApiError("siRNA query sequence is shorter than 18 nt.")

    blast_data = run_blast_sync(query, "refseq_rna", entrez_query=organism_entrez_query(species, strain))
    query_len = blast_data["query_len"]
    full_hits = [hit for hit in blast_data["hits"] if candidate_hit_quality(hit, query_len, max_mismatches=2)]
    allowed_bases = allowed_accession_bases(result, target_accession)

    exact_hits = [hit for hit in full_hits if hit["mismatches"] == 0]
    one_mismatch_hits = [hit for hit in full_hits if hit["mismatches"] == 1]
    two_mismatch_hits = [hit for hit in full_hits if hit["mismatches"] == 2]

    on_target_hits: list[dict[str, Any]] = []
    if allowed_bases:
        on_target_hits = [hit for hit in exact_hits if accession_base(hit["accession"]) in allowed_bases]
        exact_hits = [hit for hit in exact_hits if accession_base(hit["accession"]) not in allowed_bases]
        one_mismatch_hits = [hit for hit in one_mismatch_hits if accession_base(hit["accession"]) not in allowed_bases]
        two_mismatch_hits = [hit for hit in two_mismatch_hits if accession_base(hit["accession"]) not in allowed_bases]
    elif exact_hits:
        on_target_hits = exact_hits[:1]
        exact_hits = exact_hits[1:]

    status = classify_sirna_transcriptome_offtarget(len(exact_hits), len(one_mismatch_hits), len(two_mismatch_hits))
    return {
        "status": status,
        "method": "ncbi_blast_refseq_rna",
        "database": "refseq_rna",
        "scope": organism_entrez_query(species, strain) or "unfiltered",
        "exact_hits": len(exact_hits),
        "one_mismatch_hits": len(one_mismatch_hits),
        "two_mismatch_hits": len(two_mismatch_hits),
        "on_target_exact_hits": len(on_target_hits),
        "top_hits": (exact_hits + one_mismatch_hits + two_mismatch_hits)[:6],
        "summary": (
            f"Off-target exact {len(exact_hits)} | 1 mismatch {len(one_mismatch_hits)} | "
            f"2 mismatch {len(two_mismatch_hits)} | on-target exact {len(on_target_hits)}"
        ),
    }


def check_sirna_offtarget_response(payload: dict[str, Any]) -> dict[str, Any]:
    results = payload.get("results") or []
    species = (payload.get("species") or "").strip()
    strain = (payload.get("strain") or "").strip()
    target_accession = (payload.get("accession") or "").strip() or None
    limit = max(1, min(int(payload.get("limit") or 4), 4))
    if not isinstance(results, list) or not results:
        raise ApiError("No siRNA candidate results provided for off-target check.")

    checked: list[dict[str, Any]] = []
    degraded = 0
    for result in results[:limit]:
        if not isinstance(result, dict) or not (result.get("target_seq_dna") or result.get("target_seq")):
            continue
        try:
            summary = analyze_sirna_with_blast(result, species, strain, target_accession)
        except ApiError as exc:
            degraded += 1
            summary = {
                "status": "Unavailable",
                "method": "ncbi_blast_refseq_rna",
                "database": "refseq_rna",
                "scope": organism_entrez_query(species, strain) or "unfiltered",
                "exact_hits": 0,
                "one_mismatch_hits": 0,
                "two_mismatch_hits": 0,
                "on_target_exact_hits": 0,
                "top_hits": [],
                "summary": str(exc),
                "error": str(exc),
            }
        checked.append(
            {
                "target_seq_dna": result.get("target_seq_dna"),
                "sense_duplex": result.get("sense_duplex"),
                "antisense_duplex": result.get("antisense_duplex"),
                "target_start": result.get("target_start"),
                "target_end": result.get("target_end"),
                "transcriptomeOfftargetCheck": summary,
            }
        )

    messages = [
        "Completed siRNA transcriptome off-target screening via NCBI BLAST RefSeq RNA.",
        "Use results for candidate ranking; wet-lab validation is still required.",
    ]
    if degraded:
        messages.append(f"{degraded} candidate(s) marked Unavailable due to upstream BLAST errors.")
    return {"meta": {"checked": len(checked), "limit": limit, "database": "refseq_rna"}, "messages": messages, "results": checked}


def _analyze_sgrna_against_background_sites(
    result: dict[str, Any], target_sites: list[dict[str, Any]]
) -> dict[str, Any]:
    query = f"{result['seq']}{result['pam']}"
    exact_hits = 0
    one_mismatch_hits = 0
    two_mismatch_hits = 0
    top_hits: list[dict[str, Any]] = []

    for site in target_sites:
        site_query = f"{site['guide']}{site['pam']}"
        mismatches = count_mismatches(query, site_query, max_mismatches=2)
        if mismatches is None:
            continue
        if mismatches == 0:
            exact_hits += 1
        elif mismatches == 1:
            one_mismatch_hits += 1
        else:
            two_mismatch_hits += 1
        top_hits.append(
            {
                "accession": site.get("accession", ""),
                "guide": site["guide"],
                "pam": site["pam"],
                "direction": site["direction"],
                "cut": site["cut"],
                "mismatches": mismatches,
            }
        )

    top_hits.sort(key=lambda item: (item["mismatches"], item["cut"]))
    exact_adjusted = max(0, exact_hits - 1)
    status = classify_genome_offtarget(exact_adjusted, one_mismatch_hits, two_mismatch_hits)
    return {
        "status": status,
        "method": "local_genome",
        "exact_hits": exact_adjusted,
        "one_mismatch_hits": one_mismatch_hits,
        "two_mismatch_hits": two_mismatch_hits,
        "top_hits": top_hits[:5],
    }


def _analyze_sgrna_with_blast(
    result: dict[str, Any], species: str, strain: str, target_accession: str | None
) -> dict[str, Any]:
    query = f"{result['seq']}{result['pam']}"
    blast_data = run_blast_sync(query, "nt", entrez_query=organism_entrez_query(species, strain))
    query_len = blast_data["query_len"]
    full_hits = [hit for hit in blast_data["hits"] if candidate_hit_quality(hit, query_len, max_mismatches=2)]
    target_base = accession_base(target_accession) if target_accession else None
    exact_hits = [hit for hit in full_hits if hit["mismatches"] == 0]
    one_mismatch_hits = [hit for hit in full_hits if hit["mismatches"] == 1]
    two_mismatch_hits = [hit for hit in full_hits if hit["mismatches"] == 2]

    if target_base:
        exact_hits = [hit for hit in exact_hits if accession_base(hit["accession"]) != target_base]
        one_mismatch_hits = [hit for hit in one_mismatch_hits if accession_base(hit["accession"]) != target_base]
        two_mismatch_hits = [hit for hit in two_mismatch_hits if accession_base(hit["accession"]) != target_base]
    elif exact_hits:
        exact_hits = exact_hits[1:]

    status = classify_genome_offtarget(len(exact_hits), len(one_mismatch_hits), len(two_mismatch_hits))
    return {
        "status": status,
        "method": "ncbi_blast_nt",
        "exact_hits": len(exact_hits),
        "one_mismatch_hits": len(one_mismatch_hits),
        "two_mismatch_hits": len(two_mismatch_hits),
        "top_hits": (exact_hits + one_mismatch_hits + two_mismatch_hits)[:5],
    }


def check_sgrna_offtarget_response(payload: dict[str, Any]) -> dict[str, Any]:
    results = payload.get("results") or []
    species = (payload.get("species") or "").strip()
    strain = (payload.get("strain") or "").strip()
    target_accession = (payload.get("accession") or "").strip() or None
    background_accession = (payload.get("backgroundGenomeAccession") or "").strip()
    pam_set = (payload.get("pamSet") or "spcas9_ngg").strip()
    limit = max(1, min(int(payload.get("limit") or 4), 4))
    if not isinstance(results, list) or not results:
        raise ApiError("No sgRNA candidate results provided for off-target check.")
    if pam_set not in PAM_LIBRARY:
        pam_set = "spcas9_ngg"

    background_sites = None
    background_used = None
    messages: list[str] = []
    if background_accession:
        try:
            genome_accession, genome_sequence = fetch_fasta(background_accession)
            if len(genome_sequence) <= 500_000:
                background_sites = collect_target_sites(genome_sequence, pam_set)
                for site in background_sites:
                    site["accession"] = genome_accession
                background_used = genome_accession
            else:
                messages.append("Background genome exceeds 500 kb; fell back to NCBI BLAST nt.")
        except ApiError as exc:
            messages.append(f"Background genome load failed ({exc}); fell back to NCBI BLAST nt.")

    checked: list[dict[str, Any]] = []
    degraded = 0
    for result in results[:limit]:
        if not isinstance(result, dict) or not result.get("seq") or not result.get("pam"):
            continue
        try:
            if background_sites is not None:
                summary = _analyze_sgrna_against_background_sites(result, background_sites)
            else:
                summary = _analyze_sgrna_with_blast(result, species, strain, target_accession)
        except ApiError as exc:
            degraded += 1
            summary = {
                "status": "Unavailable",
                "method": "ncbi_blast_nt",
                "exact_hits": 0,
                "one_mismatch_hits": 0,
                "two_mismatch_hits": 0,
                "top_hits": [],
                "error": str(exc),
            }
        if background_used:
            summary["background_accession"] = background_used
        checked.append(
            {
                "seq": result["seq"],
                "pam": result["pam"],
                "cut": result.get("cut"),
                "direction": result.get("direction"),
                "genomeOfftargetCheck": summary,
            }
        )

    method = "local_genome" if background_used else "ncbi_blast_nt"
    messages.append(
        f"Completed sgRNA off-target screening against local background {background_used}."
        if background_used
        else "Completed sgRNA off-target screening via NCBI BLAST nt."
    )
    if degraded:
        messages.append(f"{degraded} guide(s) marked Unavailable due to upstream BLAST errors.")
    return {
        "meta": {"checked": len(checked), "limit": limit, "method": method, "background_accession": background_used},
        "messages": messages,
        "results": checked,
    }
