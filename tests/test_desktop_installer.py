"""The bootstrapper is intentionally standalone and runs with no GeneCode dependencies."""
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import sys
from unittest.mock import patch

import pytest

from genecode_mcp import __version__, workbuddy_macos as mac, workbuddy_windows as win


@pytest.fixture
def bootstrap(monkeypatch, tmp_path):
    path = Path(__file__).resolve().parents[1] / "scripts" / "install.py"
    spec = importlib.util.spec_from_file_location("bootstrap", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    for k in tuple(os.environ):
        if k.startswith(("CODEX_", "DSH_", "WORKBUDDY_")):
            monkeypatch.delenv(k)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    return mod


@pytest.mark.parametrize(("program", "expected"), [
    ("/Applications/WorkBuddy.app/Contents/MacOS/Electron", "workbuddy"),
    ("/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness", "deepseek"),
    (r"C:\Program Files\WorkBuddy\WorkBuddy.exe", "workbuddy"),
    ("DeepSeek Harness.exe", "deepseek"), ("DSH.EXE", "deepseek"),
    ("Codex.exe", "codex"), ("/opt/app/codex", "codex"),
    ("NotCodex.exe", None), ("/tmp/workbuddy/other", None), ("electron", None),
])
def test_exact_host_names(bootstrap, program, expected):
    assert bootstrap.host_program(program) == expected


@pytest.mark.parametrize(("key", "name", "config"), [
    ("CODEX_THREAD_ID", "codex", ".codex"), ("DSH_SESSION_ID", "deepseek", ".dsh"),
    ("WORKBUDDY_TASK_ID", "workbuddy", ".workbuddy"),
])
def test_active_client_wins_over_installed_profiles(bootstrap, monkeypatch, key, name, config, tmp_path):
    for client in bootstrap.CLIENTS:
        bootstrap.client_home(client).mkdir()
    monkeypatch.setenv(key, "local-test")
    assert bootstrap.detect_client() == (name, "current session")
    assert bootstrap.client_home(name) == tmp_path / config


def test_parent_or_unique_profile_is_required(bootstrap, tmp_path, monkeypatch):
    monkeypatch.setattr(bootstrap, "parent_client", lambda: "workbuddy")
    assert bootstrap.detect_client()[0] == "workbuddy"
    monkeypatch.setattr(bootstrap, "parent_client", lambda: None)
    # Exclude globally installed apps on the test machine.
    monkeypatch.setattr(bootstrap, "installed", lambda name: bootstrap.client_home(name).is_dir())
    with pytest.raises(ValueError, match="No supported client"):
        bootstrap.detect_client()
    monkeypatch.setenv("DSH_HOME", str(tmp_path / "custom DSH"))
    bootstrap.client_home("deepseek").mkdir()
    assert bootstrap.detect_client()[0] == "deepseek"
    bootstrap.client_home("codex").mkdir()
    with pytest.raises(ValueError, match="Multiple clients"):
        bootstrap.detect_client()
    monkeypatch.setattr(sys, "argv", ["install.py", "--install"])
    with pytest.raises(SystemExit) as err:
        bootstrap.main()
    assert err.value.code == 2
    assert not (tmp_path / ".local").exists() and not (tmp_path / "Projects").exists()


def test_conflicting_markers_and_inaccessible_parent(bootstrap, monkeypatch):
    monkeypatch.setenv("CODEX_SESSION_ID", "test")
    monkeypatch.setenv("WORKBUDDY_SESSION_ID", "test")
    with patch.object(bootstrap.subprocess, "check_output", side_effect=PermissionError):
        with pytest.raises(ValueError, match="Multiple clients"):
            bootstrap.detect_client()


@pytest.mark.parametrize(("name", "folder"), [
    ("codex", ".codex"), ("deepseek", ".dsh"), ("workbuddy", ".workbuddy")
])
def test_profile_discovery(bootstrap, tmp_path, name, folder):
    (tmp_path / folder).mkdir()
    assert bootstrap.installed(name)


def test_managed_login_upgrade_only_changes_runtime(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    launch = mac.launch_config(tmp_path / "project", tmp_path / "state", 43100)
    def render(runtime):
        launch["ProgramArguments"][0] = str(tmp_path / ".local/share/genecode/runtimes" / runtime / "bin/python")
        return plistlib.dumps(launch).decode()
    old, new = render("0.2.6"), render(__version__)
    assert mac.managed_upgrade(old, new)
    assert not mac.managed_upgrade(render("custom"), new)
    launch["RunAtLoad"] = False
    assert not mac.managed_upgrade(render("0.2.6"), new)
    assert not mac.managed_upgrade("wrong", new)


@pytest.mark.parametrize("failure", [True, False])
def test_macos_login_backup_and_rollback(tmp_path, failure):
    login = tmp_path / "test.plist"
    login.write_text("old", encoding="utf-8")
    with patch.object(mac.subprocess, "run") as control, patch.object(mac, "check_service") as probe:
        if failure:
            probe.side_effect = RuntimeError("test failure")
            with pytest.raises(RuntimeError, match="test failure"):
                mac.reload_login_item(login, "old", "new", "gui/test", True, 44300, tmp_path)
        else:
            mac.reload_login_item(login, "old", "new", "gui/test", True, 44300, tmp_path)
    assert login.read_text() == ("old" if failure else "new")
    backup, = tmp_path.glob("login-backup-*/test.plist")
    assert backup.read_text() == "old"
    assert [c.args[0][1] for c in control.call_args_list] == ["bootout", "bootstrap"] * (2 if failure else 1)


def test_windows_existing_service_keeps_port_and_token(tmp_path, monkeypatch):
    home, data, launcher = tmp_path / "wb", tmp_path / "state", tmp_path / "launch"
    project = tmp_path / "demo"
    for k, v in {"DATA": data, "LAUNCHER": launcher, "SETTINGS": launcher / "paths.json"}.items():
        monkeypatch.setattr(win, k, v)
    mac.install(project, data, tmp_path / "codex", tmp_path / "dsh", apply=True,
                workbuddy=home, workbuddy_only=True, workbuddy_port=43111)
    config = home / "mcp.json"
    before = config.read_bytes()
    monkeypatch.setattr(win.windows_startup, "startup_path", lambda: tmp_path / "test.lnk")
    with patch.object(win, "start") as start, patch.object(win.windows_startup, "set_startup") as register:
        win.configure(project, home)
        start.assert_called_once_with(existing=True)
        register.assert_called_once_with(win.BASE, True)
        win.configure(project, home)
    assert before == config.read_bytes()
    cmd = (launcher / win.CMD).read_text(encoding="ascii")
    assert __version__ in cmd and "-m genecode_mcp.workbuddy_windows" in cmd
    obj = json.loads(before)
    obj["mcpServers"]["genecode"]["headers"]["Authorization"] = "Bearer wrong"
    config.write_text(json.dumps(obj), encoding="utf-8")
    with pytest.raises(ValueError, match="do not match"):
        win.configure(project, home)
