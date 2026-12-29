---
name: genecode
description: >-
  Interactive molecular biology workbench and deterministic DNA/plasmid design
  MCP App (GeneCode). Use whenever inspecting plasmids or nucleotide sequences,
  reading a GeneCode 引用选区 or 引用序列 from Codex, WorkBuddy or DeepSeek Harness,
  opening GenBank/FASTA files in the side-pane sequence editor, designing
  primers/cloning/mutagenesis/RT-qPCR/sgRNA/siRNA, checking specificity or
  off-targets, or proposing verified sequence/annotation edits.
---

# GeneCode — Molecular Design & Interactive Sequence Workbench

GeneCode pairs a **deterministic molecular biology engine** with an **interactive
plasmid & sequence editor MCP App** (`ui://genecode/app.html`) that opens inside
any MCP Apps-capable agent host (such as Antigravity's side pane, Claude Desktop,
ChatGPT, or Goose).

## Core Scientific & Safety Invariants

1. **Deterministic tools are the source of truth.** Never invent or hand-splice
   final DNA sequences, primer coordinates, restriction digest fragments, or Tm
   values in prose when GeneCode tools can compute them.
2. **Coordinate convention: `zero_based_half_open` `[start, end)`.**
   - Every GeneCode tool argument and feature coordinate uses 0-based half-open
     indices (`start` inclusive, `end` exclusive; length = `end - start`, or
     `(L - start) + end` when `start > end` across origin on circular plasmids).
   - When communicating with researchers in prose, clearly label whether
     coordinates are 0-based half-open or 1-based inclusive (GenBank style).
3. **Human confirmation is mandatory for every sequence edit.**
   - Call `genecode_read_state` first to read the current `baseHash`
     (`fnv1a64-v1:...` — NEVER substitute `dnaSha256`).
   - Submit edits ONLY through `genecode_propose_patch` with `schemaVersion: 1`,
     exact `baseHash`, `kind` (`insert` | `delete` | `replace` | `add_feature` |
     `remove_feature`), non-empty `id` and `reason` on every operation, and exact
     `expectedSequence` on every `delete` or `replace` operation.
   - Commit tools (`app_apply_patch`, `app_rollback_version`, `app_save_file`)
     are intentionally hidden from the model (`visibility: ["app"]`). Never claim
     a proposed patch is applied until the user confirms it in the GeneCode side
     pane and `genecode_read_state` reflects the new `baseHash`.
4. **Be transparent about verification boundaries.**
   - Sequence arithmetic verifies coordinates, strand orientation, `baseHash`
     freshness, and spliced DNA accuracy — it is NOT wet-lab or genomic
     specificity proof.
   - For high-fidelity polymerases (e.g., Q5, Phusion, KOD), remind the user to
     cross-check annealing temperatures with the manufacturer's Tm calculator.

## Recommended Side-Pane Collaboration Loop

1. **Open & inspect in the side pane (or Companion UI)**:
   - Call `genecode_open` (with `path`, `raw_text`, `sequence`, or `{}` to open
     the active construct / bundled `pUC19` demo).
   - For an explicitly quoted selection, call `genecode_read_state` with the
     supplied `reference_id` first, or with `reference_id="latest"` if absent.
     Do not open a demo or ask the user to paste. Report the quote's document,
     version, coordinates and length. Follow `nextOffset` using the exact same
     ID and `reference_offset` when additional bases are needed. A missing or
     cleared ID requires a fresh quote. A stale quote is historical context.
     Never substitute the live cursor or target an inactive tab for an edit.
   - In Codex Desktop, show the actual editor beside the current chat when
     `genecode_open`, `genecode_view` or a preview returns a Codex panel.
     When `panel.resourceUri` is present, prefer the native conversation
     tab opened by `genecode_open`. Check for a native GeneCode panel before
     resorting to a browser. A localhost tab only pins a quote. Never report
     an insertion based solely on the pin or placement status. Preserve
     existing drafts and never send a selection automatically.
     For browser fallback, reuse a visible GeneCode panel or, in one
     functions.exec call, read **only** `panel.launcherPath` with exec_command.
     Quote the filename as a single shell argument. Validate the output
     matches `http://127.0.0.1:<port>/panel#t=<token>`, then pass it directly to
     `tools.mcp__codex_app__open_in_codex({placement:"right",target:{type:"browser",url}})`.
     Report only its status. Keep the URL, token and file contents out of chat,
     logs and screenshots. A queued result opens when this thread is visible.
     If the desktop tool is unavailable, explain the limitation. Do not open an
     external browser unless the user requests one.
   - In WorkBuddy Desktop call `genecode_open` for the right panel. Use
     the exact `reference_id` from a GeneCode draft chip with `genecode_read_state`.
     Do not open a browser or copy the selection. A replaced ID requires a fresh quote.
   - In DeepSeek Harness use the GeneCode right tab. When a draft contains a
     reference ID, read exactly that ID. A replaced reference must be quoted
     again. Never fall back to a different selection.
   - A queued editor command is acknowledged in `commandStatus`.
   - Call `genecode_read_state` (optionally with `slice_start` / `slice_end`) to
     read exact sequence bases, features, live user selection (`selectionSummary`
     with GC% and overlapping features), and `baseHash`.
   - When the user clicks **引用序列 / 引用选区** or triggers a quick-ask action
     from the GeneCode header, respect the attached `docId`, `baseHash`, and
     0-based half-open `[start, end)` selection context directly.
2. **Design & verify deterministically**:
   - Call `genecode_design` with `task` in `cloning`, `mutagenesis`, `rtqpcr`,
     `rtqpcr_batch`, `sgrna`, `sirna`, or `scan_sites`.
   - Call `genecode_check` for `primer_tm`, `rtqpcr_specificity`,
     `sgrna_offtarget`, `sirna_offtarget`, or `resolve_target`.
3. **Drive the visual canvas & propose confirmed edits**:
   - Whenever explaining a locus, ORF, cut site, or sgRNA target, call
     `genecode_view` (`focus_start`, `focus_end`, `view`, `translation`) so the
     researcher sees the exact region highlighted live in the side pane.
   - Whenever designing primers, visualize the top pair directly on the construct
     using `genecode_view(add_primer=...)`.
   - Call `genecode_propose_patch` to auto-focus the target site and show the
     human diff preview card (**Apply as new version** / **Cancel**). After the
     user confirms, the new `baseHash` and version receipt are attached to model
     context automatically.
4. **Audit versions**:
   - Call `genecode_versions` to inspect immutable version history before
     advising on rollbacks (performed by the user in the UI).
