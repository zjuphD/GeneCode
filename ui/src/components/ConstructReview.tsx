import { tr } from "../i18n/messages";
import type { ResultCandidate } from "../agent/resultTypes";
import { getConstructReview } from "./constructReviewModel";
import type { BackboneLinearization, ExpectedConstruct, ReviewStatus } from "./constructReviewModel";

const STATUS_TEXT: Record<ReviewStatus, string> = {
  get passed() { return tr("可进入确认"); },
  get review() { return tr("需要复核"); },
  get blocked() { return tr("暂不可执行"); },
};

const CHECK_TEXT: Record<ReviewStatus, string> = {
  get passed() { return tr("通过"); },
  get review() { return tr("复核"); },
  get blocked() { return tr("阻断"); },
};

function editDescription(expected: ExpectedConstruct): string {
  if (!expected.available || expected.editStart === null || expected.editEnd === null) {
    return tr("仅生成 junction，尚无精确载体编辑坐标");
  }
  if (expected.editMode === "replace") {
    return tr("替换 [{0}, {1})", expected.editStart, expected.editEnd);
  }
  return tr("插入位置 {0}", expected.editStart);
}

function bindingDescription(binding: Record<string, unknown>): string {
  const start = typeof binding.start === "number" ? binding.start : null;
  const end = typeof binding.end === "number" ? binding.end : null;
  if (start === null || end === null) return tr("载体边界区域");
  return tr("载体 [{0}, {1}){2}", start, end, binding.wrapsOrigin === true ? tr(" · 跨原点") : "");
}

function BackbonePrimer({ label, primer, tm, gc, binding }: {
  label: string;
  primer: string;
  tm: number | null;
  gc: number | null;
  binding: Record<string, unknown>;
}) {
  return (
    <div className="agent-backbone-linearization__primer">
      <div>
        <strong>{label}</strong>
        <span>{bindingDescription(binding)}</span>
      </div>
      <code>{primer || "-"}</code>
      <small>Tm {tm ?? "-"}°C · GC {gc ?? "-"}%</small>
    </div>
  );
}

function BackboneLinearizationCard({ model }: { model: BackboneLinearization }) {
  const statusLabel = model.available
    ? (model.status === "review" ? tr("已生成 · 需复核") : tr("已生成"))
    : STATUS_TEXT[model.status];
  return (
    <section className="agent-backbone-linearization" aria-label={tr("载体线性化引物")}>
      <div className="agent-backbone-linearization__header">
        <div>
          <strong>{tr("载体线性化")}</strong>
          <span>{tr("inverse PCR · 骨架")}</span>
        </div>
        <span className={`agent-construct-review__status agent-construct-review__status--${model.status}`}>
          {statusLabel}
        </span>
      </div>
      {model.available ? (
        <>
          <div className="agent-backbone-linearization__facts">
            <span>{model.ampliconLength?.toLocaleString() ?? "-"} bp backbone</span>
            <span>{model.vectorTopology || "circular"} {tr("· 去除")} {model.removedLength ?? "-"} bp</span>
            <span>{tr("编辑 [")}{model.editStart ?? "-"}, {model.editEnd ?? "-"})</span>
          </div>
          <div className="agent-backbone-linearization__primers">
            <BackbonePrimer
              label={tr("骨架正向引物")}
              primer={model.forwardPrimer}
              tm={model.tmForward}
              gc={model.gcForward}
              binding={model.forwardBinding}
            />
            <BackbonePrimer
              label={tr("骨架反向引物")}
              primer={model.reversePrimer}
              tm={model.tmReverse}
              gc={model.gcReverse}
              binding={model.reverseBinding}
            />
          </div>
          {model.instructions.length > 0 && (
            <ol className="agent-backbone-linearization__instructions">
              {model.instructions.map((instruction) => <li key={instruction}>{instruction}</li>)}
            </ol>
          )}
        </>
      ) : (
        <p className="agent-backbone-linearization__reason">
          {model.reason || tr("当前没有可用的 backbone 线性化引物。")}
        </p>
      )}
    </section>
  );
}

export function ConstructReview({ candidate }: { candidate: ResultCandidate }) {
  const model = getConstructReview(candidate);
  if (!model) return null;

  return (
    <section className="agent-construct-review" aria-label={tr("预期构建体复核")}>
      <div className="agent-construct-review__header">
        <div>
          <strong>{tr("预期构建体")}</strong>
          <span>{model.method === "golden_gate" ? tr("Golden Gate 组装复核") : tr("Gibson 组装复核")}</span>
        </div>
        <span className={`agent-construct-review__status agent-construct-review__status--${model.status}`}>
          {STATUS_TEXT[model.status]}
        </span>
      </div>

      {model.summary && <p className="agent-construct-review__summary">{model.summary}</p>}

      <details className="agent-disclosure agent-construct-review__expanded">
      <summary>{tr("连接位点与载体引物")}</summary>

      <div className="agent-construct-review__facts">
        {model.fragmentCount > 1 && <span>{model.fragmentCount} {tr("个片段 ·")} {model.fragmentCount * 2} {tr("条引物")}</span>}
        {model.insertLength !== null && <span>{tr("插入片段")} {model.insertLength.toLocaleString()} bp</span>}
        {model.expectedConstruct.length !== null && (
          <span>{tr("构建体")} {model.expectedConstruct.length.toLocaleString()} bp</span>
        )}
        <span>{editDescription(model.expectedConstruct)}</span>
      </div>

      <div className="agent-construct-review__junctions">
        {model.junctions.map((junction) => (
          <div className="agent-junction-review" key={junction.side || junction.label}>
            <div className="agent-junction-review__label">
              <strong>{junction.label}</strong>
              <span>{junction.overlap.length} bp {model.method === "golden_gate" ? tr("突出端") : tr("重叠")}</span>
            </div>
            <code>{junction.assembledPreview}</code>
            <div className="agent-junction-review__legend">
              <span>{tr("载体边界")}</span>
              <span>{tr("插入片段边界")}</span>
            </div>
          </div>
        ))}
      </div>

      {model.backboneLinearization && (
        <BackboneLinearizationCard model={model.backboneLinearization} />
      )}
      </details>

      <details className="agent-construct-review__details">
        <summary>{tr("查看引物结构与自动检查")}</summary>
        <div className="agent-primer-architecture">
          {model.primers.map((primer) => (
            <div key={primer.name}>
              <strong>{primer.name}</strong>
              <span>{primer.tailPurpose}</span>
              <code><i>{primer.tail}</i>{primer.core}</code>
            </div>
          ))}
          <p><i>{tr("有色段")}</i>{tr("是 5′ assembly tail；后半段是实际结合 insert 的 3′ PCR core。")}</p>
        </div>
        <div className="agent-construct-checks">
          {model.checks.map((check) => (
            <div className="agent-construct-check" key={check.key}>
              <span className={`agent-construct-check__status agent-construct-check__status--${check.status}`}>
                {CHECK_TEXT[check.status]}
              </span>
              <div>
                <strong>{check.label}</strong>
                {check.detail && <p>{check.detail}</p>}
              </div>
            </div>
          ))}
        </div>
        {model.expectedConstruct.sequenceDigest && (
          <div className="agent-construct-review__digest">
            {tr("预期构建体校验和")} <code>{model.expectedConstruct.sequenceDigest}</code>
          </div>
        )}
      </details>
    </section>
  );
}
