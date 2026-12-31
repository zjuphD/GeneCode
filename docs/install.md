# GeneCode 统一安装指南

[GeneCode MCP 0.3.1 发布页](https://github.com/zjuphD/GeneCode/releases/tag/mcp-v0.3.1)提供一个 `GeneCode-MCP-0.3.1-install.zip`。三个客户端共用同一份编辑器和一个 `install.py`。首次安装需要联网下载 Python 依赖，不需要管理员权限或 Node.js。

## 选择界面语言

无需另外下载语言包。首次打开时，中文系统使用简体中文，其他系统使用英文。系统语言不可用时，编辑器会读取宿主或浏览器提供的语言。右栏点顶部的 **中 / EN**，独立页面也可以打开「设置 → 外观」。选「简体中文」「English」或「跟随系统」即可立即切换，无需关闭当前文档。

桌面端把偏好保存在当前用户的 `~/.local/share/genecode/ui-language`，供三个客户端下次打开面板时共用。该文件只存 `system`、`zh` 或 `en`。如果桌面端无法写入，会提示本次选择仅在当前会话生效。独立浏览器页面使用本地存储。语言切换只影响 GeneCode 的界面，保留原始文件名、注释、序列及对话。客户端自身的菜单和第三方组件中的部分文字由各自的软件提供。

**English** — Use the **中 / EN** control in the editor to choose **System default**, **简体中文** or **English**. Chinese locales default to Simplified Chinese and all other locales default to English. A desktop selection takes effect immediately in this panel and applies to other clients when you reopen their panels. The standalone page also has a language selector under **Settings → Appearance**. Switching languages preserves your data and leaves the host client’s language unchanged.

## 发给当前客户端的安装提示词

```text
请给当前桌面客户端安装 GeneCode。从 https://github.com/zjuphD/GeneCode/releases/latest 下载唯一的 *-install.zip 和 SHA256SUMS，校验后解压并阅读 INSTALL.md。
用本机 Python 运行 install.py 自动识别系统和客户端，先预览，仅为当前客户端加 --install 执行安装。若识别不明确，按当前客户端指定 --client，仍无法确定再问我。保留已有配置和项目。如果当前客户端是 WorkBuddy，请为当前用户启用 GeneCode 登录自启。
不要使用管理员权限或上传项目数据。报告自检和备份位置，重启后用示例核对右栏、引用进入草稿和另存为，不自动发送。
```

## 自动识别与升级

升级前请先备份项目。若旧版打开的记录出现长度、拓扑或注释异常，请在升级后从原始文件重新打开并核对，另存到新文件。已被覆盖的内容需要从备份恢复。

安装器使用本机 Python 的操作系统信息。先识别当前会话，再查看启动它的上级应用名称，最后查找本机已有的客户端配置目录或应用。不会读取聊天记录。未识别到客户端或有多个候选时，安装器停止且不修改配置。如果你知道目标，可在预览和安装时加上同一个参数。

| 客户端 | 支持的系统 | 手动指定 |
| --- | --- | --- |
| Codex Desktop | Windows、macOS、Linux | `--client codex` |
| DeepSeek Harness | Windows、macOS、Linux | `--client deepseek` 或 `--client dsh` |
| WorkBuddy | Windows、macOS | `--client workbuddy` |

默认只配置当前客户端。要在另一端使用，请在另一端用同一提示词安装。升级沿用原项目目录。自定义目录在两次命令中都加 `--project "项目路径"`。默认项目是 `~/Projects/GeneCode`，私有状态在 `~/.local/share/genecode/paired`。不要使用主目录、客户端配置目录或私有状态目录作为项目。遇到同名服务或项目冲突请保留原配置。

## macOS 和 Linux

在空目录运行以下命令。使用 Python 3.11 或更高版本，或把命令中的 `python3` 换成 `uv run --no-project --python 3.12 python`。WorkBuddy 的 macOS 登录项需要用户同意。

~~~sh
set -e
base='https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.3.1'
kit='GeneCode-MCP-0.3.1-install.zip'
curl -fL "$base/$kit" -o "$kit"
curl -fL "$base/SHA256SUMS" -o SHA256SUMS
python3 -I -c 'import hashlib,pathlib,sys; p=pathlib.Path(sys.argv[1]); ok=hashlib.sha256(p.read_bytes()).hexdigest()+"  "+p.name in pathlib.Path("SHA256SUMS").read_text().splitlines(); sys.exit(0 if ok else "Checksum mismatch")' "$kit"
python3 -I -m zipfile -e "$kit" .
cd GeneCode-MCP-0.3.1
python3 -I install.py
~~~

核对系统、目标客户端、项目和备份说明，再运行 `python3 -I install.py --install`。macOS 的 WorkBuddy 服务仅监听本机，安装器会为当前用户注册登录项。升级时只会替换路径与配置均匹配的旧版托管登录项，保留备份。手工修改或从源码安装的登录项需先核对，避免覆盖。

## Windows

在空目录使用原生 PowerShell 和 Python 3.11+，不要从 WSL 配置 Windows 客户端。下面用 Python 启动器 `py -3`，也可替换为已安装的原生 `python`。

~~~powershell
$ErrorActionPreference = 'Stop'
$base = 'https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.3.1'
$zip = 'GeneCode-MCP-0.3.1-install.zip'
Invoke-WebRequest "$base/$zip" -OutFile $zip -UseBasicParsing
Invoke-WebRequest "$base/SHA256SUMS" -OutFile SHA256SUMS -UseBasicParsing
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash
if ((Get-Content SHA256SUMS) -notcontains "$hash  $zip") { throw 'Checksum mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath .
Set-Location GeneCode-MCP-0.3.1
py -3 -I -X utf8 install.py
if ($LASTEXITCODE -ne 0) { throw 'Review the preview before installing' }
~~~

核对预览后运行 `py -3 -I -X utf8 install.py --install`。如果预览需要指定客户端，安装时也带上同一 `--client` 参数。

为 WorkBuddy 安装或升级时，安装器默认启动 GeneCode 服务，并在当前用户的 `shell:startup` 文件夹中创建一个 `GeneCode for WorkBuddy.lnk` 快捷方式。重新登录 Windows 后服务会自动启动，无需手动运行脚本。它只在本机监听，不会打开聊天窗口。若旧服务正在运行，新版本会在下次登录时接替，不会强行关闭旧进程。

如需关闭自启，可以在「设置 → 应用 → 启动」中禁用对应项目，或在安装目录运行 `py -3 -I -X utf8 install.py --client workbuddy --install --no-autostart`。后一种方式仅移除本程序管理的快捷方式，保留连接器和本次登录的服务。删除安装目录后也可以按 Win + R，输入 `shell:startup`，只移除上述快捷方式。详见[Windows 使用说明](https://github.com/zjuphD/GeneCode/blob/mcp-v0.3.1/docs/windows-desktop.zh-CN.md)。

## 验收和撤销

安装器在临时目录中检查 MCP 握手和编辑器资源。安装后重启目标客户端，按需确认连接器信任。用非敏感示例核对右栏、选区引用进入当前草稿、原文字保留且没有自动发送，再另存为副本并重新打开。只有实际看见输入框中的标签或附件才能确认界面效果。

退出目标客户端后，可以根据日志给出的备份目录和 `restore.json` 撤销本次配置。若安装后还有其他改动，请逐项合并。值为 null 表示原先不存在，只移除本次新增的项目。不要共享备份、令牌或客户端配置。

WorkBuddy 在 Windows 上请先移除上述启动快捷方式，注销后服务会停止。在 macOS 上用 `launchctl bootout "gui/$(id -u)/local.genecode.workbuddy"` 停止，再移走本次新增的登录项或恢复日志中的旧版登录项备份。保留其他客户端使用的运行环境、项目和私有数据。
