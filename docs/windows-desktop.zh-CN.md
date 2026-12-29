# GeneCode MCP 0.2.6 · WorkBuddy Windows 补充包与三端实测

[下载 Windows 补充包](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6/GeneCode-MCP-0.2.6-WorkBuddy-Windows.zip) · [原始发布页](https://github.com/zjuphD/GeneCode/releases/tag/mcp-v0.2.6) · [Codex 和 DeepSeek Harness 安装](https://github.com/zjuphD/GeneCode/blob/mcp-v0.2.6/docs/install.md#windows)

在 Windows 上安装 WorkBuddy 连接器，只需下载这个补充包。它沿用原版 0.2.6 的 Python wheel 和运行环境准备代码，内含编辑器、启动脚本和本文档。原版安装包、标签和原有 SHA256SUMS 保持不变。原版的 `install.py --client workbuddy` 只适用于 macOS。

## 安装 WorkBuddy 连接器

1. 使用原生 Windows Python 3.11 或更新版本，推荐 3.12。首次安装需联网下载 Python 依赖。无需管理员权限或 Node.js。
2. 在 PowerShell 中运行以下命令。脚本会下载到新目录，对照 GitHub 发布附件的 SHA-256 校验 ZIP，再核对包内文件并预览。已有下载时，也可以先用 `Get-FileHash` 对照发布页显示的该补充包摘要，再解压。

~~~powershell
$ErrorActionPreference = 'Stop'
$name = 'GeneCode-MCP-0.2.6-WorkBuddy-Windows'
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
Set-Location $dir.FullName
$release = Invoke-RestMethod 'https://api.github.com/repos/zjuphD/GeneCode/releases/tags/mcp-v0.2.6'
$asset = $release.assets | Where-Object name -eq "$name.zip"
Invoke-WebRequest "https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6/$name.zip" -OutFile "$name.zip" -UseBasicParsing
if ($asset.digest -ne ('sha256:' + (Get-FileHash "$name.zip" -Algorithm SHA256).Hash)) { throw 'ZIP checksum mismatch' }
Expand-Archive -LiteralPath "$name.zip" -DestinationPath .
Set-Location $name
Get-Content SHA256SUMS | ForEach-Object {
    $hash, $file = $_ -split '  ', 2
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $hash) { throw "Incorrect file $file" }
}
py -3.12 -I -X utf8 install_workbuddy.py
if ($LASTEXITCODE -ne 0) { throw 'Preview failed' }
~~~

3. 核对路径后，在解压目录执行下列命令。若之前给 Codex 或 Harness 指定过项目，预览和安装时都追加相同的 `--project "D:\Projects\GeneCode"`，替换为自己的路径。默认项目为 `%USERPROFILE%\Projects\GeneCode`。不要把用户主目录或私有状态目录作为项目。

~~~powershell
py -3.12 -I -X utf8 install_workbuddy.py --install
if ($LASTEXITCODE -ne 0) { throw 'Install failed' }
.\Start-WorkBuddy-GeneCode.cmd
~~~

4. 完全退出并重新打开 WorkBuddy。在「专家·技能·连接器 → 连接器 → 自定义连接器」检查 `genecode`。确认地址为启动器显示的 `127.0.0.1` 端口后，由本人决定是否信任并启用。绿色状态和 20 项工具表示管理页已连接，其中 13 项仅供编辑器使用。
5. 在新任务里说「调用 genecode_open 在右栏打开 GeneCode」。进入「序列」视图，拖选一段并点「引用选区」。在左侧核对范围和长度。引用操作会保留草稿，发送需要另行点击。可用无敏感信息的测试文档提问「请按附件编号读取选区，返回范围和长度」。

## 启动、排查与撤销

- 安装只配置 WorkBuddy。它尊重 `WORKBUDDY_HOME`，默认写入 `%USERPROFILE%\.workbuddy\mcp.json`，并在缺少同名技能时安装 `skills\genecode\SKILL.md`。安装器会备份连接器变更并保留其他服务。它不会自动信任服务、修改系统防火墙或添加登录启动项。
- 启动脚本在后台启动带认证的本机 HTTP 服务。安装完成后可以移除解压目录。每次重新登录 Windows 后，双击 `%USERPROFILE%\.local\share\genecode\workbuddy-windows-0.2.6\Start-WorkBuddy-GeneCode.cmd`，再打开 WorkBuddy。端口占用时不会启动第二份服务。先检查管理页，切勿结束来源不明的进程。
- 私有工作区、备份和服务日志位于 `%USERPROFILE%\.local\share\genecode\paired`。不要分享该目录、令牌或客户端配置。已有手动配对且仍指向其他私有目录时，保留原启动方式，先核对项目与状态路径，避免覆盖现有连接。
- 撤销时退出 WorkBuddy，注销 Windows 可停止这次登录启动的服务。根据安装日志中备份目录的 `restore.json`，只撤销本次新增的连接器和技能。移除专用的 `workbuddy-windows-0.2.6` 启动目录即可。保留其他客户端使用的运行环境、项目、数据库和备份。

## Windows 三端桌面实测

2026 年 12 月 29 日在 Windows 上用 120 个 N 的占位文档测试。桌面对话使用 [Windows 修复提交 bafba4f](https://github.com/zjuphD/GeneCode/commit/bafba4fbc2ab0e43f3cfbd6f41f06f6397ef4a12)，早于正式标签 0.2.6。下表记录真实客户端的表现。另行验证的补充包使用正式 0.2.6 wheel，安装自检只检查服务和资源，无法确认桌面输入框的显示。

| 客户端 | 实际观察 | 发送和读取 |
| --- | --- | --- |
| Codex Desktop，app-server 0.180.0-alpha.5.1 | 原生会话打开编辑器，用户确认右栏和草稿附件出现。本地读到第 8–30 位，共 23 bp。日志有内嵌字体加载报错。 | 聊天按 DeepSeek 生成的引用编号成功读回 17 bp。未发送 Codex 自己的 23 bp 草稿。 |
| DeepSeek Harness 0.2.1-rc.2 | 从会话顶部手动打开 GeneCode，选择第 11–27 位，左侧出现 17 bp 标签。 | 点击引用未自动发送。手动发送后消息保留引用编号。模型连接遇到密钥或额度错误，未验证模型回复。 |
| WorkBuddy 5.13.1 | 首次信任并重启后，聊天自动打开右栏，能看到来自 Codex 的 23 bp 引用。选择第 36–49 位，草稿显示 14 bp 和范围。 | 手动发送后，模型通过 `genecode_read_state` 按附件编号读回 14 bp，编号、范围和版本状态与本地记录一致。 |

三个客户端共享同一工作区时，只保留最近一次主动固定的引用。新引用会替换旧编号，其他输入框可能仍显示旧标签。实测用被替换的编号查询会返回 `reference_unavailable`。发送前请移除旧标签，重新引用所需范围。发送消息可能把引用内容交给所选模型服务。
