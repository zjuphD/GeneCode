import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LanguagePicker } from "../components/LanguagePicker";
import { connectLanguage, currentLanguage, initializeLanguage, isTemporary, resolveLanguage,
  setHostLocale, setLanguagePreference } from "./language";
import { tr } from "./messages";
import english from "./en.json";
import { displayHistoryLabel } from "../workspace/historyLabel";
import { workBuddyQuote } from "../platform/workBuddyReference";
import { codexQuote } from "../platform/codexReference";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("editor language", () => {
  it.each(["zh", "zh-CN", "zh_TW", "zh-Hant-HK", "zh-Hans-SG", "yue-HK"])("uses Chinese for %s", locale => {
    expect(resolveLanguage("system", locale)).toBe("zh");
    expect(resolveLanguage("en", locale)).toBe("en");
  });
  it.each(["en", "en-GB", "es-ES", "ja-JP", "zhxxx", ""])("uses English for %s", locale => {
    expect(resolveLanguage("system", locale)).toBe("en");
    expect(resolveLanguage("zh", locale)).toBe("zh");
  });
  it("keeps all interpolated values in both languages", () => {
    const vars = (text: string) => text.match(/\{\d+\}/g)?.sort() ?? [];
    for (const [key, value] of Object.entries(english)) {
      expect(value.trim().length, key).toBeGreaterThan(0);
      expect(vars(value), key).toEqual(vars(key));
    }
  });
  it("switches in place, follows language changes and keeps user values untouched", () => {
    const locale = vi.spyOn(window.navigator, "language", "get").mockReturnValue("zh-CN");
    localStorage.clear();
    initializeLanguage();
    render(<LanguagePicker compact />);
    expect(document.documentElement.lang).toBe("zh-CN");
    fireEvent.change(screen.getByRole("combobox", { name: "语言" }), { target: { value: "en" } });
    expect(screen.getByRole("combobox", { name: "Language" })).toBeTruthy();
    expect(tr("另存为")).toBe("Save as");
    expect(tr("关闭「{0}」", "打开$&{0}")).toBe("Close “打开$&{0}”");
    expect(displayHistoryLabel("修改注释「保存」")).toBe("Updated annotation “保存”");
    expect(displayHistoryLabel("用户内容")).toBe("用户内容");
    expect(localStorage.getItem("genecode.ui.language")).toBe("en");
    act(() => { initializeLanguage(); });
    expect(currentLanguage()).toBe("en");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "system" } });
    expect(currentLanguage()).toBe("zh");
    locale.mockReturnValue("fr-FR");
    act(() => { window.dispatchEvent(new Event("languagechange")); });
    expect(currentLanguage()).toBe("en");
    act(() => { setHostLocale("zh-TW"); });
    expect(currentLanguage()).toBe("zh");
  });
  it("localizes the draft but preserves the exact private reference and coordinates", async () => {
    const pin = { referenceId: "ref-" + "1".repeat(32), docId: "doc-13579ace02", versionId: "v1-abc123",
      baseHash: "fnv1a64-v1:0011223344556677", start: 12, end: 34, length: 22,
      wrapsOrigin: false, stale: false, active: true };
    for (const pref of ["en", "zh"] as const) {
      await setLanguagePreference(pref);
      const wb = workBuddyQuote(pin).content[0]!.text;
      const cx = codexQuote(pin).content[0]!;
      expect(wb).toContain("genecode_read_state(reference_id='" + pin.referenceId + "')");
      expect(wb).toContain("[12, 34)");
      expect(cx.text).toBe(wb);
      expect(cx._meta["openai/description"]).toContain(pref === "zh" ? "引用选区" : "selection");
    }
  });
  it("respects desktop settings in a fresh sandbox and serializes rapid writes", async () => {
    vi.resetModules();
    const lang = await import("./language");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw Error("blocked"); });
    lang.initializeLanguage();
    const calls: string[] = [];
    await lang.connectLanguage(async ({ preference }) => {
      if (preference) calls.push(preference);
      return { system: "zh", preference: preference ?? "en" };
    });
    expect(lang.currentLanguage()).toBe("en");
    await Promise.all([lang.setLanguagePreference("zh"), lang.setLanguagePreference("en"), lang.setLanguagePreference("system")]);
    expect(calls).toEqual(["zh", "en", "system"]);
    expect(lang.currentLanguage()).toBe("zh");
    expect(lang.isTemporary()).toBe(false);
  });
  it("keeps a manual choice made while waiting for the host", async () => {
    vi.resetModules();
    const lang = await import("./language");
    const connecting = lang.connectLanguage(async () => ({ preference: "zh", system: "zh" }));
    await lang.setLanguagePreference("en");
    await connecting;
    expect(lang.currentLanguage()).toBe("en");
    await connectLanguage(async () => { throw new Error("read-only"); });
    await setLanguagePreference("en");
    expect(isTemporary()).toBe(true);
  });
});
