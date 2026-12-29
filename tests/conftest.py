"""Shared filesystem checks for the private browser launcher."""
import os
import stat
from contextlib import closing
from pathlib import Path

import pytest


@pytest.fixture
def assert_private_launcher():
    def check(path: Path) -> None:
        assert stat.S_ISREG(path.lstat().st_mode)
        if os.name != "nt":
            assert stat.S_IMODE(path.stat().st_mode) == 0o600
            assert path.stat().st_uid == os.getuid()
            return

        import ntsecuritycon
        import win32api
        import win32con
        import win32security

        with closing(win32security.OpenProcessToken(win32api.GetCurrentProcess(), win32con.TOKEN_QUERY)) as token:
            user, _ = win32security.GetTokenInformation(token, win32security.TokenUser)
        info = win32security.GetFileSecurity(str(path), win32security.DACL_SECURITY_INFORMATION)
        assert info.GetSecurityDescriptorControl()[0] & win32security.SE_DACL_PROTECTED
        acl = info.GetSecurityDescriptorDacl()
        assert acl is not None and acl.GetAceCount() == 1
        (kind, flags), mask, trustee = acl.GetAce(0)
        assert (kind, flags) == (win32security.ACCESS_ALLOWED_ACE_TYPE, 0)
        assert trustee == user
        assert mask & ntsecuritycon.FILE_READ_DATA

    return check
