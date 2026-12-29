# GeneCode MCP 安装说明

从 [GitHub Release](https://github.com/zjuphD/GeneCode/releases/tag/mcp-v0.2.6) 下载安装包 [GeneCode-MCP-0.2.6-install.zip](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6/GeneCode-MCP-0.2.6-install.zip) 和 [SHA256SUMS](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6/SHA256SUMS)，先核对 ZIP 的 SHA-256，再解压。GitHub 自动生成的 Source code 是开发用源码。只有能操作本机的 Agent 才能修改本机客户端配置。安装包内含编译好的编辑器，无需 Node.js。首次安装需联网下载 Python 依赖。

## 发给 Agent

~~~text
请在本机给当前桌面客户端安装 GeneCode MCP 0.2.6。先确认操作系统和客户端。
从 https://github.com/zjuphD/GeneCode/releases/tag/mcp-v0.2.6 下载 GeneCode-MCP-0.2.6-install.zip 和 SHA256SUMS。
核对 ZIP 的 SHA-256，解压阅读 INSTALL.md，先预览、备份再安装。仅配置当前客户端，不用管理员权限，不上传项目数据。
Windows 用原生 Python。安装 Windows 版 WorkBuddy 时，改用同一发布页的 GeneCode-MCP-0.2.6-WorkBuddy-Windows.zip，对照 GitHub 附件摘要校验后按包内 README.md 操作。macOS 注册登录服务前先问我。
报告自检结果和备份位置。重启后用示例检查右栏、引用选区进入草稿和另存为，不自动发送。
~~~

## 下载与校验

先确认系统和目标客户端。Windows 请转到下方的 [Windows 安装](#windows) 一节。macOS 和 Linux 用户请新建临时目录，在目录内执行以下命令。任何一步失败都应停止。校验文件只需匹配本次下载的 ZIP。macOS 和带有 shasum 的 Linux 可用下列命令，其他 Linux 可将 `shasum -a 256` 替换为 `sha256sum`。

~~~sh
set -e
base='https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6'
kit='GeneCode-MCP-0.2.6-install.zip'
curl -fL "$base/$kit" -o "$kit"
curl -fL "$base/SHA256SUMS" -o SHA256SUMS
awk -v name="$kit" '$2==name { print $1 "  " name }' SHA256SUMS | shasum -a 256 -c -
unzip "$kit"
cd GeneCode-MCP-0.2.6
shasum -a 256 -c SHA256SUMS
~~~

## 在解压出的目录操作

支持有 Python 3.11+ 的 macOS 和 Linux，也可由 uv 准备 Python 3.12。旧系统 Python 在 3.9 或以上且已有 uv 时可用于启动安装器。建议使用 Python 3.12。没有 python3 时可用 `uv run --no-project --python 3.12 python -I install.py` 替代下列命令的 `python3 -I install.py` 部分。

每次只选择一个客户端。先预览，核对项目路径和目标配置，再加 `--install` 执行。

~~~sh
python3 -I install.py --client codex
python3 -I install.py --client codex --install
~~~

| 桌面客户端 | 参数 | 配置范围 |
| --- | --- | --- |
| Codex Desktop | `--client codex` | 仅更新 config.toml 中 GeneCode 的 MCP 配置，需要支持原生 MCP Apps 且能隔离界面专属工具的客户端 |
| DeepSeek Harness | `--client deepseek` | 仅更新 desktop 配置，支持右侧 GeneCode 标签页。普通网页聊天或只使用 DeepSeek 模型的其他产品不在此列 |
| WorkBuddy Desktop | `--client workbuddy` | 仅 macOS。将写入连接器、技能并注册带鉴权的本机登录服务，先征得电脑使用者同意 |

新装 Codex 和 DeepSeek 不添加自动提问钩子。已有钩子不移除。首次配置如需指定项目，可在两条命令中加相同的 `--project` 参数。默认只授权 GeneCode 打开 `~/Projects/GeneCode` 下的文件。多个客户端共用项目及本机私有工作区。选区引用进入草稿后，发送消息可能向模型服务提供引用上下文，Agent 可以按编号读取内容。

程序运行环境保存在 `~/.local/share/genecode/runtimes/`。私有状态和配置备份在 `~/.local/share/genecode/paired/`。不必保留解压目录。不要分享备份、状态数据库、令牌或完整客户端配置。

## Windows

Codex Desktop 和 DeepSeek Harness 可以直接在 Windows 上安装。

**Windows 实机验证通过。** 维护者已在 Codex Desktop 和 DeepSeek Harness Desktop 上逐项确认右栏打开、点击「引用选区」进入当前对话草稿，以及文件保存。安装器自检只验证 MCP 连接和编辑器资源。客户端版本不同，界面表现可能有差异。

使用原生 PowerShell 和 Windows Python 3.11 或以上版本，推荐 3.12。不要通过 WSL 修改 Windows 客户端配置。Windows 版 WorkBuddy 请使用[独立补充包和启动脚本](https://github.com/zjuphD/GeneCode/blob/main/docs/windows-desktop.zh-CN.md)。本节命令适用于 Codex 和 DeepSeek Harness。

下列命令会新建临时目录、下载并校验安装包，然后预览安装路径。若使用其他 Python 版本，请将 `py -3.12` 替换为对应的启动命令。DeepSeek Harness 用户将两处 `codex` 改为 `deepseek`。

~~~powershell
$ErrorActionPreference = 'Stop'
$base = 'https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6'
$zip = 'GeneCode-MCP-0.2.6-install.zip'
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))
Set-Location $dir.FullName
Invoke-WebRequest "$base/$zip" -OutFile $zip
Invoke-WebRequest "$base/SHA256SUMS" -OutFile SHA256SUMS
$expected = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLowerInvariant() + '  ' + $zip
if ((Get-Content SHA256SUMS) -cnotcontains $expected) { throw 'Checksum mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath .
Set-Location GeneCode-MCP-0.2.6
py -3.12 -I install.py --client codex
if ($LASTEXITCODE -ne 0) { throw 'Preview failed' }
~~~

核对项目和客户端配置路径后，运行安装命令。只预览时不写入配置。升级已安装的 Codex 或 DeepSeek Harness 时，使用与之前相同的项目目录。

~~~powershell
py -3.12 -I install.py --client codex --install
if ($LASTEXITCODE -ne 0) { throw 'Installation failed' }
~~~

重启客户端后，用示例文档确认右栏能打开。先输入一行草稿，引用一小段，检查原文字保留且没有自动发送。用「另存为」保存测试副本，重新打开核对。反馈时只需提供系统和客户端版本、哪一步失败以及脱敏报错。

## 验收和撤销

安装器会在临时目录中检查 MCP 握手和编辑器资源。安装成功后重启目标客户端，确认信任，在新对话中打开 GeneCode。用非敏感测试文件验证右侧面板、选区引用、草稿和另存为。只有用户实际看见草稿标签或附件，才算完成界面验证。遇到同名服务或工作目录冲突，先保留原配置，勿强制覆盖。

撤销前退出客户端。若安装后没有别的改动，按安装日志显示的备份目录内 restore.json 将对应编号的文件复制回原路径。值为 null 表示原先不存在，只移除本次新增的条目。有后续改动时请逐项合并。macOS 的 WorkBuddy 还需停止并移除自己的 local.genecode.workbuddy 登录服务。保留项目与私有状态文件。
