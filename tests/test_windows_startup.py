"""Exercise shortcut ownership/identity independent of Windows. Native .lnk coverage runs in CI."""
import json
from pathlib import Path
import sys

import pytest

from genecode_mcp import __version__, windows_startup as startup


@pytest.fixture
def profile(tmp_path, monkeypatch):
    base = tmp_path / "用户 profile" / "genecode"
    link = tmp_path / "Startup" / startup.NAME
    runtime = startup.expected(base, __version__)
    runtime.target.parent.mkdir(parents=True)
    runtime.target.touch()
    runtime.directory.mkdir()
    (base / "paired").mkdir()

    def read(path):
        target, args, directory, description = json.loads(path.read_text(encoding="utf-8"))
        return startup.Shortcut(Path(target), args, Path(directory), description)

    def write(path, config):
        path.write_text(json.dumps(list(map(str, config))), encoding="utf-8")

    monkeypatch.setattr(startup, "startup_path", lambda: link)
    monkeypatch.setattr(startup, "read_link", read)
    monkeypatch.setattr(startup, "write_link", write)
    monkeypatch.setattr(sys, "executable", str(runtime.target.with_name("python.exe")))
    return base, link, runtime


def test_install_repeat_and_disable(profile):
    base, link, expected = profile
    startup.set_startup(base, False)
    assert not link.parent.exists()
    startup.set_startup(base, True)
    assert startup.read_link(link) == expected
    assert "token" not in expected.arguments and "--login" in expected.arguments
    first = link.stat().st_mtime_ns
    startup.set_startup(base, True)
    assert list(link.parent.iterdir()) == [link] and link.stat().st_mtime_ns == first
    assert not list((base / "paired").iterdir())
    startup.set_startup(base, False)
    assert not link.exists()
    backup, = (base / "paired").glob("login-backup-*/*.lnk")
    assert startup.read_link(backup) == expected
    startup.set_startup(base, True)
    assert startup.read_link(link) == expected


def test_version_upgrade_backs_up_previous_link(profile):
    base, link, expected = profile
    previous = startup.expected(base, "0.1.1")
    link.parent.mkdir()
    startup.write_link(link, previous)
    startup.set_startup(base, True)
    assert startup.read_link(link) == expected
    backup, = (base / "paired").glob("login-backup-*/*.lnk")
    assert startup.read_link(backup) == previous


@pytest.mark.parametrize("key", ["target", "arguments", "directory", "description"])
@pytest.mark.parametrize("enable", [True, False])
def test_do_not_overwrite_or_delete_unrelated_shortcuts(profile, key, enable):
    base, link, expected = profile
    other = expected._replace(**{key: "something-else"})
    link.parent.mkdir()
    startup.write_link(link, other)
    before = link.read_bytes()
    with pytest.raises(ValueError, match="different Startup"):
        startup.set_startup(base, enable)
    assert link.read_bytes() == before


def test_failed_staging_keeps_previous_link(profile, monkeypatch):
    base, link, _ = profile
    previous = startup.expected(base, "0.1.1")
    link.parent.mkdir()
    startup.write_link(link, previous)
    def fail(*args):
        raise OSError("Storage unavailable")
    monkeypatch.setattr(startup, "write_link", fail)
    with pytest.raises(OSError):
        startup.set_startup(base, True)
    assert startup.read_link(link) == previous and list(link.parent.iterdir()) == [link]


def test_refuse_missing_runtime(profile):
    base, link, runtime = profile
    runtime.target.unlink()
    with pytest.raises(ValueError, match="pythonw"):
        startup.set_startup(base, True)
    assert not link.exists()
