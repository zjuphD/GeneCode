import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { SettingsPanel } from "./SettingsPanel";

const updater = vi.hoisted(() => ({
  desktop: vi.fn(),
  getVersion: vi.fn(),
  check: vi.fn(),
  install: vi.fn(),
}));

vi.mock("../platform/updater", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../platform/updater")>();
  return {
    getAppVersion: updater.getVersion,
    checkForUpdates: updater.check,
    downloadAndInstall: updater.install,
    formatBytes: actual.formatBytes,
    isTauriRuntime: updater.desktop,
  };
});

// The standalone build always reports web. Inject the desktop adapter only in tests.
function setDesktop(desktop: boolean) {
  updater.desktop.mockReturnValue(desktop);
}

describe("SettingsPanel", () => {
  beforeEach(() => {
    setDesktop(true);
    updater.getVersion.mockReset().mockResolvedValue("0.1.0");
    updater.check.mockReset();
    updater.install.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    setDesktop(false);
  });

  it("shows the current version and reports when up to date", async () => {
    updater.check.mockResolvedValue({ kind: "current" });
    render(<SettingsPanel onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /应用更新/ }));
    expect(await screen.findByText("当前版本 v0.1.0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));

    expect(await screen.findByText("已是最新版本。")).toBeTruthy();
    expect(updater.check).toHaveBeenCalledTimes(1);
  });

  it("shows an available update with version and installs it", async () => {
    updater.check.mockResolvedValue({
      kind: "available",
      update: {
        version: "0.2.0",
        currentVersion: "0.1.0",
        date: "2026-08-08",
        body: "Bug fixes",
        sizeHint: 12582912,
        raw: {},
      },
    });
    render(<SettingsPanel onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /应用更新/ }));
    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
    expect(await screen.findByText("发现新版本 v0.2.0")).toBeTruthy();
    expect(screen.getByText("12 MB")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "下载并安装" }));
    await vi.waitFor(() => expect(updater.install).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/更新已安装，应用即将重启/)).toBeTruthy();
  });

  it("degrades gracefully when the updater is not configured", async () => {
    updater.check.mockResolvedValue({
      kind: "unavailable",
      reason: "not-configured",
      message: "尚未配置更新服务器：plugins.updater.endpoints 仍是占位符。",
    });
    render(<SettingsPanel onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /应用更新/ }));
    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
    expect(await screen.findByText(/尚未配置更新服务器/)).toBeTruthy();
  });

  it("disables checking in browser mode with a graceful notice", async () => {
    setDesktop(false);
    render(<SettingsPanel onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /应用更新/ }));
    expect(await screen.findByText(/自动更新仅在桌面应用中可用/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "检查更新" }) as HTMLButtonElement).disabled)
      .toBe(true);
  });

  it("keeps the appearance section as the default view", async () => {
    render(<SettingsPanel onClose={vi.fn()} />);

    expect(await screen.findByRole("heading", { name: "外观" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "深色" })).toBeTruthy();
  });
});
