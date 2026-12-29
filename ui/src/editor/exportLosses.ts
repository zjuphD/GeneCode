/**
 * Lossy-export detection (A-FILE-001).
 *
 * Before writing a file, Save As shows which document fields the chosen
 * format cannot represent. FASTA drops every annotation; SnapGene .dna keeps
 * features and qualifiers but has no accession/version fields; GenBank keeps
 * the whole canonical model.
 */
import { tr } from "../i18n/messages";
import type { SequenceDocument } from "../types";
import type { SequenceFileFormat } from "./fileFormats";

export interface ExportLoss {
  field: string;
  description: string;
}

/**
 * Fields the document actually carries (so empty documents produce no noise).
 * Returns a list of losses for the given format, empty when lossless.
 *
 * Note: qualifiers only ever exist on features, so counting features is
 * sufficient — a document with qualifiers necessarily has features.
 */
export function getExportLosses(
  doc: SequenceDocument,
  format: SequenceFileFormat,
): ExportLoss[] {
  const losses: ExportLoss[] = [];
  const featureCount = doc.features.length;

  if (format === "fasta") {
    if (featureCount > 0) {
      losses.push({
        field: "features",
        description: tr("{0} 个特征注解（含引物/标签及 qualifiers）不会写入 FASTA", featureCount),
      });
    }
    // 环状拓扑写在 FASTA 头的 [topology=circular] 标记里，导出不再算作丢失。
    if (doc.accession || doc.version) {
      losses.push({
        field: "accession",
        description: tr("accession{0}不会写入 FASTA", doc.version ? ` / version（${doc.accession ?? "—"}/${doc.version}）` : `（${doc.accession}）`),
      });
    }
  }

  if (format === "snapgene" && (doc.accession || doc.version)) {
    losses.push({
      field: "accession",
      description: tr("accession / version（{0}/{1}）在 SnapGene .dna 中无对应字段", doc.accession ?? "—", doc.version ?? "—"),
    });
  }

  return losses;
}
