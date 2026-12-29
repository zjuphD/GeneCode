import { forwardRef, type SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number | string; absoluteStrokeWidth?: boolean };

function glyph(name: string) {
  return forwardRef<SVGSVGElement, IconProps>(function Icon({ size = 18, absoluteStrokeWidth: _absolute, ...props }, ref) {
    void _absolute; // Filled sprite glyphs have no stroke width to scale.
    return <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" focusable="false"
      aria-hidden={props["aria-label"] || props["aria-labelledby"] ? undefined : true} {...props}>
      <use href={"#bs-" + name} />
    </svg>;
  });
}

export type LucideIcon = ReturnType<typeof glyph>;

export const Activity = glyph("gauge");
export const AlertTriangle = glyph("warning");
export const AlignCenter = glyph("align");
export const ArrowLeft = glyph("arrow-left");
export const ArrowRight = glyph("arrow-right");
export const Bot = glyph("model");
export const Check = glyph("check");
export const CheckCircle2 = glyph("check-circle");
export const ChevronDown = glyph("chevron-down");
export const ChevronRight = glyph("chevron-right");
export const ClipboardCopy = glyph("clipboard");
export const ClipboardPaste = glyph("clipboard");
export const Clock3 = glyph("clock");
export const Combine = glyph("compare");
export const Copy = glyph("copy");
export const Dna = glyph("sequence");
export const File = glyph("document");
export const FileDown = glyph("download");
export const FilePlus2 = glyph("new-project");
export const FileText = glyph("document");
export const FileUp = glyph("upload");
export const FlaskConical = glyph("flask");
export const FolderOpen = glyph("folder-open");
export const GitCompareArrows = glyph("compare");
export const GitMerge = glyph("branch");
export const History = glyph("history");
export const Import = glyph("upload");
export const Info = glyph("info");
export const Languages = glyph("translate");
export const Link2 = glyph("link");
export const List = glyph("list");
export const LockKeyhole = glyph("lock");
export const LockKeyholeOpen = glyph("unlock");
export const MessageSquareQuote = glyph("quote");
export const MoreHorizontal = glyph("more");
export const PanelLeft = glyph("sidebar");
export const PanelLeftClose = glyph("sidebar");
export const Pencil = glyph("edit");
export const Plus = glyph("plus");
export const Redo2 = glyph("redo");
export const RefreshCcw = glyph("refresh");
export const RotateCcw = glyph("refresh-back");
export const Save = glyph("save");
export const SaveAll = glyph("save");
export const ScanSearch = glyph("inspect");
export const Scissors = glyph("cut");
export const Search = glyph("search");
export const Settings2 = glyph("sliders");
export const Sparkles = glyph("sparkle");
export const Tag = glyph("annotate");
export const TestTube2 = glyph("flask");
export const TextSelect = glyph("select-region");
export const Trash2 = glyph("trash");
export const TriangleAlert = glyph("warning");
export const Undo2 = glyph("undo");
export const Wrench = glyph("external-tools");
export const X = glyph("close");
export const ChevronUp = glyph("chevron-up");
export const Minus = glyph("minus");
export const RotateCw = glyph("refresh");
export const SlidersHorizontal = glyph("sliders");
export const Tags = glyph("annotate");
