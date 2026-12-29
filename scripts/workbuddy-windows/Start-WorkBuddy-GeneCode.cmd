@echo off
setlocal DisableDelayedExpansion
set "base=%USERPROFILE%\.local\share\genecode"
set "python=%base%\runtimes\0.2.6\Scripts\python.exe"
set "launcher=%base%\workbuddy-windows-0.2.6\workbuddy_http.py"
if not exist "%python%" goto missing
if not exist "%launcher%" goto missing
"%python%" -I -X utf8 "%launcher%"
if errorlevel 1 goto failed
exit /b 0
:missing
echo Run install_workbuddy.py --install from the Windows supplement first.
:failed
if not defined GENECODE_NO_PAUSE pause
exit /b 1
