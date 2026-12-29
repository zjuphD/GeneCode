"""Local display preferences must work even for sandboxed, storage-less panels."""
import asyncio
import plistlib
import sys

import pytest

from genecode_mcp import language
from genecode_mcp.companion_http import _execute_app_tool
from genecode_mcp.mcp_server import create_server
from genecode_mcp.schemas import ApiError


@pytest.fixture()
def path(tmp_path, monkeypatch):
    target = tmp_path / "local" / "ui-language"
    monkeypatch.setattr(language, "_path", lambda: target)
    return target


def test_settings_are_explicit_and_atomic(path, monkeypatch):
    monkeypatch.setattr(language, "system_language", lambda: "en")
    assert language.language_settings() == {"ok": True, "system": "en", "preference": "system"}
    assert not path.exists()
    assert language.language_settings("zh")["preference"] == "zh"
    assert language.language_settings()["preference"] == "zh"
    for bad in ("zh-CN", "../en", "", False, ["zh"]):
        with pytest.raises(ApiError):
            language.language_settings(bad)
    assert path.read_text().strip() == "zh"
    assert list(path.parent.iterdir()) == [path]
    assert language.language_settings("system")["preference"] == "system"
    path.write_bytes(b'"><script>\xff')
    html = language.localize_html("<html><head></head></html>")
    assert '<meta name="genecode-language" content="system" data-system="en">' in html
    assert "<script>" not in html


@pytest.mark.parametrize("locale,want", [("zh_Hans_CN", "zh"), ("zh-TW", "zh"), ("en-US", "en"),
                                         ("de-DE", "en"), ("ja_JP", "en"), ("", None)])
def test_mac_preferred_language(tmp_path, monkeypatch, locale, want):
    monkeypatch.setattr(language.Path, "home", lambda: tmp_path)
    monkeypatch.setattr(sys, "platform", "darwin")
    plist = tmp_path / "Library/Preferences/.GlobalPreferences.plist"
    plist.parent.mkdir(parents=True)
    plist.write_bytes(plistlib.dumps({"AppleLanguages": [locale, "en"] if locale else []}))
    assert language.system_language() == want


@pytest.mark.parametrize("locale,want", [("zh_CN.UTF-8", "zh"), ("en_GB", "en"), ("C.UTF-8", None)])
def test_linux_locale(monkeypatch, locale, want):
    monkeypatch.setattr(sys, "platform", "linux")
    for var in ("LANGUAGE", "LC_ALL", "LC_MESSAGES"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("LANG", locale)
    assert language.system_language() == want


def test_app_only_preference_is_shared_between_panels(tmp_path, path):
    workbuddy, _ = create_server(trusted_roots=[tmp_path], data_dir=tmp_path / "wb", panel="workbuddy")
    codex, store = create_server(trusted_roots=[tmp_path], data_dir=tmp_path / "cx", panel="codex", codex_app=True)
    try:
        for app in (workbuddy, codex):
            tools = {t.name: t for t in asyncio.run(app.list_tools())}
            assert tools["app_language"].meta["ui"]["visibility"] == ["app"]
            assert len([t for t in tools if t.startswith("genecode_")]) == 7
        response = asyncio.run(codex.call_tool("app_language", {"preference": "zh"}))
        assert response.structured_content["preference"] == "zh"
        assert _execute_app_tool(store, "app_language", {})["structuredContent"]["preference"] == "zh"
        assert _execute_app_tool(store, "app_language", {"preference": "en"})["structuredContent"]["ok"]
        assert _execute_app_tool(store, "app_language", {"preference": "invalid"})["isError"]
        assert asyncio.run(workbuddy.call_tool("app_language", {})).structured_content["preference"] == "en"
        assert path.read_text().strip() == "en"
        assert not store.list_documents()
    finally:
        store.companion_server.stop()
