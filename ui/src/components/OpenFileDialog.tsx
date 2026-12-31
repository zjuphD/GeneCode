/**
 * MCP App local sequence file picker backed by `app_list_files` and `app_open_file`.
 * Allows browsing trusted workspace/home directories directly from inside a sandboxed
 * iframe (preserving exact disk paths for in-place Save), with a browser upload fallback.
 */
import { tr } from "../i18n/messages";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, FileText, Folder, FolderOpen, Search, Upload, X } from "lucide-react";
import { mcpListFiles, mcpOpenFile } from "../platform/mcpAppBridge";

interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size?: number;
  ext?: string;
}

interface OpenFileDialogProps {
  onClose: () => void;
  onOpened?: (filePath: string) => void;
  onFallbackUpload?: () => void;
}

function formatBytes(size?: number): string {
  if (typeof size !== "number" || !Number.isFinite(size)) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function OpenFileDialog({
  onClose,
  onOpened,
  onFallbackUpload,
}: OpenFileDialogProps) {
  const [directory, setDirectory] = useState<string>("");
  const [trustedRoots, setTrustedRoots] = useState<string[]>([]);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDir = useCallback(async (target?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await mcpListFiles(target);
      setDirectory(res.directory);
      setTrustedRoots(res.trustedRoots);
      setEntries(res.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("无法读取目录"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDir();
  }, [loadDir]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const parentDir = useMemo(() => {
    if (!directory) return null;
    const trimmed = directory.replace(/\/+$/, "");
    const idx = trimmed.lastIndexOf("/");
    if (idx <= 0) return null;
    const parent = trimmed.slice(0, idx);
    const allowed = trustedRoots.some((root) => {
      const r = root.replace(/\/+$/, "");
      return parent === r || parent.startsWith(`${r}/`);
    });
    return allowed ? parent : null;
  }, [directory, trustedRoots]);

  const visibleEntries = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => entry.name.toLowerCase().includes(q));
  }, [entries, filter]);

  const handleOpenEntry = async (entry: FileEntry) => {
    if (entry.isDir) {
      setFilter("");
      void loadDir(entry.path);
      return;
    }
    setOpeningPath(entry.path);
    setError(null);
    try {
      await mcpOpenFile(entry.path);
      onOpened?.(entry.path);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("打开序列文件失败"));
      setOpeningPath(null);
    }
  };

  return createPortal(
    <div
      className="save-as-dialog__overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="save-as-dialog open-file-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="open-file-dialog-title"
      >
        <div className="save-as-dialog__header open-file-dialog__header">
          <span className="save-as-dialog__title-row">
            <FolderOpen aria-hidden="true" />
            <h2 id="open-file-dialog-title">{tr("打开序列文件")}</h2>
          </span>
          <button
            type="button"
            className="save-as-dialog__close"
            aria-label={tr("关闭")}
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </button>
        </div>

        {trustedRoots.length > 1 && (
          <div className="open-file-dialog__roots" role="group" aria-label={tr("根目录")}>
            {trustedRoots.map((root) => {
              const label = root.split("/").filter(Boolean).pop() || root;
              const active = directory === root || directory.startsWith(`${root.replace(/\/$/, "")}/`);
              return (
                <button
                  key={root}
                  type="button"
                  className={`open-file-dialog__root${active ? " is-active" : ""}`}
                  onClick={() => {
                    setFilter("");
                    void loadDir(root);
                  }}
                  title={root}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}

        <div className="open-file-dialog__nav">
          <button
            type="button"
            className="open-file-dialog__up"
            disabled={!parentDir || loading}
            onClick={() => {
              if (parentDir) {
                setFilter("");
                void loadDir(parentDir);
              }
            }}
            title={tr("上级目录")}
            aria-label={tr("上级目录")}
          >
            <ArrowUp aria-hidden="true" />
          </button>
          <span className="open-file-dialog__path" title={directory}>
            {directory || tr("加载中…")}
          </span>
        </div>

        <label className="open-file-dialog__search">
          <Search aria-hidden="true" />
          <input
            type="text"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={tr("筛选 .dna / .gb / .gbk / .fa / .fasta 文件或文件夹…")}
          />
        </label>

        {error && (
          <div className="save-as-dialog__lossy" role="alert">
            <div>{error}</div>
          </div>
        )}

        <div className="open-file-dialog__list" role="listbox" aria-label={tr("文件列表")}>
          {loading ? (
            <div className="open-file-dialog__empty">{tr("正在读取目录…")}</div>
          ) : visibleEntries.length === 0 ? (
            <div className="open-file-dialog__empty">
              {filter ? tr("没有匹配的文件或文件夹") : tr("当前目录下没有支持的序列文件（.dna / .gb / .gbk / .fa / .fasta）")}
            </div>
          ) : (
            visibleEntries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                className={`open-file-dialog__item${entry.isDir ? " is-dir" : ""}`}
                disabled={openingPath === entry.path}
                onClick={() => void handleOpenEntry(entry)}
              >
                {entry.isDir ? <Folder aria-hidden="true" /> : <FileText aria-hidden="true" />}
                <span className="open-file-dialog__item-name">{entry.name}</span>
                {!entry.isDir && (
                  <span className="open-file-dialog__item-meta">
                    {openingPath === entry.path ? tr("打开中…") : formatBytes(entry.size)}
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        <div className="save-as-dialog__actions open-file-dialog__footer">
          {onFallbackUpload && (
            <button
              type="button"
              className="save-as-dialog__cancel open-file-dialog__upload"
              onClick={() => {
                onClose();
                onFallbackUpload();
              }}
            >
              <Upload aria-hidden="true" />
              <span>{tr("从本机上传…")}</span>
            </button>
          )}
          <button type="button" className="save-as-dialog__cancel" onClick={onClose}>
            {tr("取消")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
