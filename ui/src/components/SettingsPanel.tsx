/**
 * SettingsPanel — application preferences and desktop diagnostics.
 *
 * Sections: appearance (theme), app updates, keyboard shortcuts, and the
 * advanced panel that owns the local data reset.
 */
import { LanguagePicker } from "./LanguagePicker";
import { tr } from "../i18n/messages";
import { useState, useEffect } from "react";
import { Dialog, IconButton, Tooltip } from "@mui/material";
import Check from "@mui/icons-material/CheckCircleRounded";
import Download from "@mui/icons-material/DownloadRounded";
import Tune from "@mui/icons-material/TuneRounded";
import Palette from "@mui/icons-material/PaletteRounded";
import Update from "@mui/icons-material/UpdateRounded";
import Keyboard from "@mui/icons-material/KeyboardRounded";
import X from "@mui/icons-material/CloseRounded";
import {
  checkForUpdates,
  downloadAndInstall,
  formatBytes,
  getAppVersion,
  isTauriRuntime,
  type UpdateCheckResult,
  type UpdateProgress,
} from "../platform/updater";
import { getThemePref, setThemePref, subscribeTheme, type ThemePref } from "../ui/themePreference";

interface SettingsPanelProps {
  onClose: () => void;
}

function AppearanceSection() {
  const [pref, setPrefState] = useState<ThemePref>(getThemePref);
  useEffect(() => subscribeTheme(() => setPrefState(getThemePref())), []);
  return (
    <section className="settings-section">
      <h3 className="settings-section__title">{tr("外观")}</h3>
      <LanguagePicker />
      <div className="settings-row">
        {(
          [
            ["light", tr("浅色")],
            ["dark", tr("深色")],
            ["glass", tr("毛玻璃")],
            ["system", tr("跟随系统")],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`settings-btn${pref === value ? " settings-btn--primary" : ""}`}
            aria-pressed={pref === value}
            onClick={() => setThemePref(value)}
          >
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

function UpdateSection() {
  const desktop = isTauriRuntime();
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    getAppVersion()
      .then((version) => {
        if (!cancelled) setAppVersion(version);
      })
      .catch(() => {
        if (!cancelled) setAppVersion(null);
      });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  const handleCheck = async () => {
    setChecking(true);
    setResult(null);
    setInstalled(false);
    setProgress(null);
    setInstallError(null);
    try {
      setResult(await checkForUpdates());
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = async () => {
    if (!result || result.kind !== "available") return;
    setInstalling(true);
    setInstalled(false);
    setInstallError(null);
    try {
      await downloadAndInstall(result.update, setProgress);
      setInstalling(false);
      setInstalled(true);
    } catch (reason) {
      setInstallError(reason instanceof Error ? reason.message : String(reason));
      setInstalling(false);
    }
  };

  const percent =
    progress?.phase === "progress" && progress.totalBytes && progress.totalBytes > 0
      ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
      : null;

  return (
    <section className="settings-section">
      <h3 className="settings-section__title">{tr("应用更新")}</h3>
      {!desktop && (
        <p className="settings-notice">{tr("自动更新仅在桌面应用中可用，浏览器预览不提供。")}</p>
      )}
      <div className="settings-row">
        <span>{appVersion ? tr("当前版本 v{0}", appVersion) : tr("桌面应用")}</span>
        <button
          type="button"
          className="settings-btn"
          onClick={handleCheck}
          disabled={checking || installing || !desktop}
        >
          {checking ? tr("检查中…") : tr("检查更新")}
        </button>
      </div>

      {result?.kind === "current" && (
        <p className="settings-feedback settings-feedback--success">{tr("已是最新版本。")}</p>
      )}

      {result?.kind === "available" && (
        <div className="settings-update-card">
          <div className="settings-update-card__head">
            <Download aria-hidden="true" />
            <span>{tr("发现新版本 v")}{result.update.version}</span>
            <Check className="settings-update-card__check" aria-hidden="true" />
          </div>
          <div className="settings-detail">
            <div className="settings-detail__row">
              <span>{tr("当前版本")}</span>
              <code>v{result.update.currentVersion}</code>
            </div>
            {result.update.date && (
              <div className="settings-detail__row">
                <span>{tr("发布日期")}</span>
                <code>{result.update.date}</code>
              </div>
            )}
            {result.update.sizeHint !== undefined && (
              <div className="settings-detail__row">
                <span>{tr("包大小")}</span>
                <code>{formatBytes(result.update.sizeHint)}</code>
              </div>
            )}
          </div>
          {result.update.body && (
            <p className="settings-update-card__notes">{result.update.body}</p>
          )}
          {installed ? (
            <p className="settings-feedback settings-feedback--success">
              {tr("更新已安装，应用即将重启。")}
            </p>
          ) : installing ? (
            <div className="settings-progress" role="progressbar" aria-valuenow={percent ?? undefined}>
              <div className="settings-progress__track">
                <div className="settings-progress__fill" style={{ width: `${percent ?? 0}%` }} />
              </div>
              <span>
                {progress?.phase === "progress" && progress.totalBytes
                  ? `${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)}`
                  : tr("正在下载并安装…")}
              </span>
            </div>
          ) : (
            <button
              type="button"
              className="settings-btn settings-btn--primary"
              onClick={handleInstall}
            >
              {tr("下载并安装")}
            </button>
          )}
          {installError && (
            <div className="settings-feedback settings-feedback--error">{installError}</div>
          )}
        </div>
      )}

      {result?.kind === "unavailable" && (
        <p
          className={`settings-feedback ${
            result.reason === "error" ? "settings-feedback--error" : ""
          }`}
        >
          {result.message}
        </p>
      )}
    </section>
  );
}

export function SettingsPanel({ onClose }: SettingsPanelProps) {
  const [activeSection, setActiveSection] = useState<"appearance" | "updates" | "shortcuts" | "advanced">("appearance");
  const [confirmReset, setConfirmReset] = useState(false);

  const sections = [
    { id: "appearance" as const, label: tr("外观"), detail: tr("主题与显示"), icon: <Palette aria-hidden="true" /> },
    { id: "updates" as const, label: tr("应用更新"), detail: tr("版本与更新"), icon: <Update aria-hidden="true" /> },
    { id: "shortcuts" as const, label: tr("快捷键"), detail: tr("键盘操作"), icon: <Keyboard aria-hidden="true" /> },
    { id: "advanced" as const, label: tr("高级诊断"), detail: tr("连接与本地数据"), icon: <Tune aria-hidden="true" /> },
  ];

  return (
    <Dialog
      maxWidth={false}
      open
      onClose={onClose}
      slotProps={{
        backdrop: { className: "settings-overlay" },
        paper: {
          component: "aside",
          className: "settings-panel workbench-settings",
          role: "dialog",
          "aria-modal": true,
          "aria-labelledby": "settings-title",
        },
      }}
    >
        <div className="settings-panel__header">
          <div>
            <span className="settings-panel__title" id="settings-title">{tr("设置")}</span>
            <span className="settings-panel__subtitle">{tr("外观、更新与本地数据")}</span>
          </div>
          <Tooltip title={tr("关闭设置")}>
            <IconButton size="small" className="settings-panel__close" onClick={onClose} aria-label={tr("关闭设置")}>
              <X aria-hidden="true" />
            </IconButton>
          </Tooltip>
        </div>

        <div className="settings-panel__layout">
          <nav className="settings-nav" aria-label={tr("设置分类")}>
            <div className="settings-nav__eyebrow">{tr("设置")}</div>
            {sections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`settings-nav__item${activeSection === section.id ? " is-active" : ""}`}
                onClick={() => setActiveSection(section.id)}
                aria-current={activeSection === section.id ? "page" : undefined}
              >
                <span className="settings-nav__icon">{section.icon}</span>
                <span className="settings-nav__copy">
                  <strong>{section.label}</strong>
                  <small>{section.detail}</small>
                </span>
              </button>
            ))}
          </nav>

          <div className="settings-panel__body">
            {activeSection === "appearance" && <AppearanceSection />}
            {activeSection === "updates" && <UpdateSection />}

            {activeSection === "shortcuts" && (
              <section className="settings-section">
                <h3 className="settings-section__title">{tr("键盘快捷键")}</h3>
                <div className="settings-detail">
                  <div className="settings-detail__row"><span>{tr("打开序列")}</span><kbd>⌘O</kbd></div>
                  <div className="settings-detail__row"><span>{tr("保存序列")}</span><kbd>⌘S</kbd></div>
                  <div className="settings-detail__row"><span>{tr("另存为")}</span><kbd>⌘⇧S</kbd></div>
                </div>
              </section>
            )}

            {activeSection === "advanced" && (
              <section className="settings-section">
                <h3 className="settings-section__title">{tr("高级诊断")}</h3>
                <div className="settings-advanced__content">
                  <p className="settings-advanced__note">{tr("序列库与恢复数据都保存在本机。")}</p>
                  {confirmReset ? (
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <button
                        type="button"
                        className="settings-btn settings-btn--danger"
                        onClick={() => {
                          try { localStorage.clear(); } catch { /* opaque origin */ }
                          window.location.reload();
                        }}
                      >
                        {tr("确认重置")}
                      </button>
                      <button
                        type="button"
                        className="settings-btn"
                        onClick={() => setConfirmReset(false)}
                      >
                        {tr("取消")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="settings-btn settings-btn--danger"
                      onClick={() => setConfirmReset(true)}
                    >
                      {tr("重置本地应用数据")}
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>
    </Dialog>
  );
}
