import { tr } from "../i18n/messages";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { resolveDisplayColor } from "../editor/adapter";
import { getFeatureLength, getFeatureSegments } from "../editor/featureSegments";
import { layoutFeatureOverview, type OverviewSegment } from "../editor/featureOverviewLayout";
import type { SequenceFeature } from "../types";

function labelColor(color: string): string {
  const hex = color.replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(hex)) return "#ffffff";
  const rgb = [0, 2, 4].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]! > 0.179 ? "#15251f" : "#ffffff";
}

export function FeatureOverview({ features, sequenceLength, onSelect }: {
  features: readonly SequenceFeature[]; sequenceLength: number; onSelect: (feature: SequenceFeature) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(800);
  const [hovered, setHovered] = useState<{ feature: SequenceFeature; segment: OverviewSegment } | null>(null);
  const [menu, setMenu] = useState<{ features: SequenceFeature[]; left: number; all: boolean } | null>(null);
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const measure = () => { const width = track.getBoundingClientRect().width; if (width > 0) setTrackWidth(width); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(track);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => { if (rootRef.current && !rootRef.current.contains(event.target as Node)) setMenu(null); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menu]);
  const layout = layoutFeatureOverview(features, sequenceLength);
  const coordinates = (feature: SequenceFeature) => getFeatureSegments(feature, sequenceLength).map(({ start, end }) => `${start + 1}–${end}`).join(" / ");
  const panelCenter = (percent: number, maxWidth: number) => {
    const half = Math.min(maxWidth, trackWidth * .9) / 2;
    return `${Math.max(half, Math.min(trackWidth - half, percent / 100 * trackWidth))}px`;
  };
  return (
    <div className="ove-feature-overview" aria-label={tr("特征总览")} ref={rootRef} onKeyDown={(event) => { if (event.key === "Escape") setMenu(null); }}>
      <span className="ove-feature-overview__label">{tr("特征")}</span>
      <div className="ove-feature-overview__body">
        <div className="ove-feature-overview__track" ref={trackRef} data-lanes={layout.laneCount}>
          {layout.features.flatMap(({ feature, segments }) => {
            const color = resolveDisplayColor(feature);
            return segments.map((segment, index) => (
              <button type="button" key={`${feature.id}-${index}`}
                className={`ove-feature-overview__feature ove-feature-overview__feature--${feature.strand === -1 ? "reverse" : "forward"}`}
                data-feature-id={feature.id} data-lane="0" data-overlaps={segment.overlaps.length}
                style={{ left: `${segment.left}%`, width: `${segment.width}%`, "--gc-feature-color": color,
                  backgroundColor: "var(--gc-overview-fill, var(--gc-feature-color))", color: labelColor(color) } as CSSProperties}
                onClick={() => {
                  onSelect(feature);
                  setMenu(segment.overlaps.length > 1 ? { features: segment.overlaps, left: segment.left + segment.width / 2, all: false } : null);
                }}
                onMouseEnter={() => setHovered({ feature, segment })} onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered({ feature, segment })} onBlur={() => setHovered(null)}
                aria-label={tr("选择 {0}（{1}-{2}）", feature.name || feature.type, feature.start + 1, feature.end)}
                aria-haspopup={segment.overlaps.length > 1 ? "menu" : undefined}>
                {segment.width / 100 * trackWidth >= 70 && <span className="ove-feature-overview__name">{feature.name || feature.type}</span>}
              </button>
            ));
          })}
        </div>
        <div className="ove-feature-overview__ruler" aria-hidden="true">
          <span>{sequenceLength > 0 ? "1" : "0"}</span><span>{sequenceLength.toLocaleString()} bp</span>
        </div>
        {hovered && !menu && (
          <div className="ove-feature-overview__tooltip" role="tooltip" style={{ left: panelCenter(hovered.segment.left + hovered.segment.width / 2, 360) }}>
            <span className="ove-feature-overview__tooltip-swatch" style={{ backgroundColor: resolveDisplayColor(hovered.feature) }} aria-hidden="true" />
            <span className="ove-feature-overview__tooltip-name">{hovered.feature.name || hovered.feature.type}</span>
            <span className="ove-feature-overview__tooltip-meta">
              {hovered.feature.type} · {coordinates(hovered.feature)} bp · {getFeatureLength(hovered.feature, sequenceLength).toLocaleString()} bp · {hovered.feature.strand === -1 ? tr("反向") : tr("正向")}
              {hovered.segment.overlaps.length > 1 && tr(" · {0} 项重叠，点击切换", hovered.segment.overlaps.length)}
            </span>
          </div>
        )}
        {menu && (
          <div className="ove-feature-overview__menu" role="menu" aria-label={menu.all ? tr("全部特征") : tr("重叠特征")}
            style={{ left: panelCenter(menu.left, 330) }}>
            <div className="ove-feature-overview__menu-heading">{menu.all ? tr("全部特征") : tr("选择重叠特征")}<button type="button" aria-label={tr("关闭特征列表")} onClick={() => setMenu(null)}>×</button></div>
            {menu.features.map((feature) => (
              <button type="button" role="menuitem" key={feature.id}
                aria-label={tr("选择 {0}（{1}-{2}）", feature.name || feature.type, feature.start + 1, feature.end)}
                onClick={() => { onSelect(feature); setMenu(null); setHovered(null); }}>
                <span className="ove-feature-overview__tooltip-swatch" style={{ backgroundColor: resolveDisplayColor(feature) }} aria-hidden="true" />
                <span><strong>{feature.name || feature.type}</strong><small>{feature.type} · {coordinates(feature)} bp · {getFeatureLength(feature, sequenceLength).toLocaleString()} bp{feature.type.toLowerCase() === "source" ? tr(" · 来源注释") : ""}</small></span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button type="button" className="ove-feature-overview__count" disabled={!layout.allFeatures.length}
        aria-label={tr("查看全部 {0} 个特征", layout.allFeatures.length)} aria-haspopup="menu" aria-expanded={menu?.all ?? false}
        onClick={() => setMenu(menu?.all ? null : { features: layout.allFeatures, left: 85, all: true })}>
        {layout.allFeatures.length}<span aria-hidden="true">⌄</span>
      </button>
    </div>
  );
}
