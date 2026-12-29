"""User-visible Windows Startup shortcut for the local GeneCode WorkBuddy connector."""
from __future__ import annotations

import os
from pathlib import Path
import re
import sys
import tempfile
from typing import NamedTuple

from . import __version__

# Shlobj.h. A new account may have no Startup directory yet. Resolve the
# Windows-selected path without requiring the folder or creating it on opt-out.
CSIDL_FLAG_DONT_VERIFY = 0x4000
NAME = "GeneCode for WorkBuddy.lnk"
DESCRIPTION = "GeneCode for WorkBuddy - local connector at sign-in"
ARGS = "-I -X utf8 -m genecode_mcp.workbuddy_windows --login"


class Shortcut(NamedTuple):
    target: Path
    arguments: str
    directory: Path
    description: str


def startup_path() -> Path:
    from win32com.shell import shell, shellcon

    # Respect redirected shell folders for the current user. An isolated profile
    # with its own roaming directory must never write to the real user's Startup.
    roaming = Path(os.environ["APPDATA"])
    if not roaming.is_absolute():
        raise ValueError("Expected an absolute Windows roaming profile path.")
    current = Path(shell.SHGetFolderPath(0, shellcon.CSIDL_APPDATA | CSIDL_FLAG_DONT_VERIFY, None, 0))
    if roaming.resolve() == current.resolve():
        folder = Path(shell.SHGetFolderPath(0, shellcon.CSIDL_STARTUP | CSIDL_FLAG_DONT_VERIFY, None, 0))
    else:
        if not roaming.resolve().is_relative_to(Path.home().resolve()):
            raise ValueError("The roaming profile does not belong to this Windows user.")
        folder = roaming / "Microsoft/Windows/Start Menu/Programs/Startup"
    if not folder.is_absolute():
        raise ValueError("Cannot find the user's Windows Startup folder.")
    return folder / NAME


def _link():
    import pythoncom
    from win32com.shell import shell

    link = pythoncom.CoCreateInstance(shell.CLSID_ShellLink, None, pythoncom.CLSCTX_INPROC_SERVER,
                                      shell.IID_IShellLink)
    return link, link.QueryInterface(pythoncom.IID_IPersistFile)


def read_link(path: Path) -> Shortcut:
    link, persist = _link()
    persist.Load(str(path))
    return Shortcut(Path(link.GetPath(0)[0]), link.GetArguments(),
                    Path(link.GetWorkingDirectory()), link.GetDescription())


def write_link(path: Path, config: Shortcut) -> None:
    link, persist = _link()
    link.SetPath(str(config.target))
    link.SetArguments(config.arguments)
    link.SetWorkingDirectory(str(config.directory))
    link.SetDescription(config.description)
    persist.Save(str(path), True)


def expected(base: Path, version: str) -> Shortcut:
    return Shortcut(base / "runtimes" / version / "Scripts/pythonw.exe", ARGS,
                    base / f"workbuddy-windows-{version}", DESCRIPTION)


def matches(a: Shortcut, b: Shortcut) -> bool:
    # Windows can expand 8.3 names in a shortcut saved under a temporary profile.
    return (a.arguments == b.arguments and a.description == b.description
            and a.target.resolve() == b.target.resolve()
            and a.directory.resolve() == b.directory.resolve())


def existing(path: Path, base: Path) -> Shortcut | None:
    if path.is_symlink():
        raise ValueError(f"Refusing a linked Startup entry: {path}")
    if not path.exists():
        return None
    found = read_link(path)
    version = found.target.parent.parent.name
    if not re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+", version) or not matches(found, expected(base, version)):
        raise ValueError(f"A different Startup shortcut already exists. Review {path} before installing.")
    return found


def set_startup(base: Path, enabled: bool) -> None:
    path = startup_path()
    previous = existing(path, base)
    desired = expected(base, __version__)
    if enabled and (not desired.target.is_file() or
                    desired.target.parent.resolve() != Path(sys.executable).parent.resolve()):
        raise ValueError("Missing pythonw.exe in the installed GeneCode runtime.")
    if (previous and enabled and matches(previous, desired)) or (previous is None and not enabled):
        print(f"Login startup unchanged: {path}")
        return
    old = path.read_bytes() if previous else None
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent, prefix="gc-") as staging:
        prepared = Path(staging) / NAME
        if enabled:
            write_link(prepared, desired)
            if not matches(read_link(prepared), desired):
                raise ValueError("Windows failed to save the GeneCode Startup shortcut correctly.")
        if old is not None:
            if path.is_symlink() or path.read_bytes() != old:
                raise RuntimeError("Startup shortcut changed during installation.")
            backup = Path(tempfile.mkdtemp(prefix="login-backup-", dir=base / "paired")) / NAME
            backup.write_bytes(old)
            print(f"Login item backup: {backup}")
            if enabled:
                prepared.replace(path)
            else:
                path.unlink()
        else:
            # Windows rename refuses a destination created by somebody else.
            prepared.rename(path)
    print(f"Login startup {'enabled' if enabled else 'removed'}: {path}")
