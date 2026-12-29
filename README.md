# GeneCode MCP · 0.2.6

**左边和 Agent 对话，右边查看、引用和编辑序列。** 选中一段，点「引用选区」，引用就会出现在支持该功能的客户端草稿里。你可以继续提问，核对修改预览，再决定是否保存。

[下载安装包](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6/GeneCode-MCP-0.2.6-install.zip) · [安装与撤销](docs/install.md) · [WorkBuddy Windows 补充包与三端实测](docs/windows-desktop.zh-CN.md) · [客户端说明](docs/interop.zh-CN.md) · [English](#install-with-your-agent) · [BioSeeki](https://github.com/zjuphD/BioSeeki)

## 复制给本机 Agent 安装

把下面这段话发给能在电脑上下载文件和运行命令的 Agent。Windows、macOS 和 Linux 使用同一个安装包。首次安装需要联网与 Python 3.11+ 或 uv，无需编译前端。[Windows 安装步骤](docs/install.md#windows) · [自动测试记录](https://github.com/zjuphD/GeneCode/actions/workflows/checks.yml)

```text
请在本机给当前桌面客户端安装 GeneCode MCP 0.2.6。先确认操作系统和客户端。
从 https://github.com/zjuphD/GeneCode/releases/tag/mcp-v0.2.6 下载 GeneCode-MCP-0.2.6-install.zip 和 SHA256SUMS。
核对 ZIP 的 SHA-256，解压阅读 INSTALL.md，先预览、备份再安装。仅配置当前客户端，不用管理员权限，不上传项目数据。
Windows 用原生 Python。安装 Windows 版 WorkBuddy 时，改用同一发布页的 GeneCode-MCP-0.2.6-WorkBuddy-Windows.zip，对照 GitHub 附件摘要校验后按包内 README.md 操作。macOS 注册登录服务前先问我。
报告自检结果和备份位置。重启后用示例检查右栏、引用选区进入草稿和另存为，不自动发送。
```

| 桌面客户端 | 自动安装 | 打开与引用 |
| --- | --- | --- |
| Codex Desktop | Windows、macOS、Linux | 说「在右栏打开 GeneCode」。需要支持原生 MCP Apps 的客户端。点击引用后核对左侧附件，浏览器模式只能固定引用。 |
| DeepSeek Harness Desktop | Windows、macOS、Linux | 点会话顶部或右栏的 **GeneCode**，点击引用后核对草稿标签。仅使用 DeepSeek 模型或网页聊天无法加载桌面插件。 |
| WorkBuddy Desktop | macOS 原版安装包、[Windows 补充包](docs/windows-desktop.zh-CN.md) | Windows 运行启动脚本，macOS 使用登录服务。信任连接器后说「在右栏打开 GeneCode」，点击引用后核对草稿标签。 |

**Windows 实机验证通过。** 维护者已在 Codex Desktop 和 DeepSeek Harness Desktop 上逐项确认右栏打开、点击「引用选区」进入当前对话草稿，以及文件保存。安装器自检只验证 MCP 连接和编辑器资源。客户端版本不同，界面表现可能有差异。

默认项目目录是 `~/Projects/GeneCode`，多个已配置的客户端会共享同一份本地文档状态。发送对话前请核对引用，模型服务可能收到引用内容。

**修改与保存**　在「特征」里编辑注释，点「保存更改」更新当前文档。助手提出的修改需要先核对预览，并点「应用为新版本」。点顶部「保存」写入文件，或选「另存为」保留原件。建议用 GenBank（`.gb`）保存注释。

GeneCode 由 [@zjuphD](https://github.com/zjuphD) 维护，也内置于 [BioSeeki 科研工作台](https://bioseeki.com)。查找独立桌面版源码请看[旧版快照](https://github.com/zjuphD/GeneCode/tree/47ccf469b44f939242592aae2544d2eb45eea4dd)。

## Install with your agent

GeneCode brings a sequence editor into your conversation. Open a panel, attach an explicit selection to the draft, review edits and save a copy. The native panel depends on your host. Use a local agent with permission to run commands on your machine.

```text
Install GeneCode MCP 0.2.6 for this desktop client only. Identify the OS and client first.
Download GeneCode-MCP-0.2.6-install.zip and SHA256SUMS from
https://github.com/zjuphD/GeneCode/releases/tag/mcp-v0.2.6
Verify the ZIP checksum, extract it, read INSTALL.md and preview the changes before installing.
Back up existing settings. No sudo or project uploads. Use native Python on Windows. For Windows WorkBuddy use GeneCode-MCP-0.2.6-WorkBuddy-Windows.zip from that release instead. Check GitHub's asset digest and follow its README.md. Ask before registering a macOS login service.
Report the backup and self-test. After restart, check the panel and draft reference with a demo. Do not send a message.
```

In the extracted directory, run `python3 -I install.py --client codex` to preview and append `--install` to apply. Substitute `deepseek` for DeepSeek Harness or `workbuddy` for WorkBuddy Desktop. Python 3.11+ or uv is required. Codex and DeepSeek Harness use one installer on Windows, macOS and Linux. On Windows, run `py -3.12 -I install.py --client codex` in PowerShell and add `--install` after checking the preview. For Windows WorkBuddy, use the [separate supplement](docs/windows-desktop.zh-CN.md). The maintainer verified the right panel, one-click draft references and file saving in both Codex Desktop and DeepSeek Harness Desktop on Windows. CI checks installation and panel APIs separately. You do not need Node.js. The installer keeps a private runtime, configures one client, and adds no automatic prompt hooks for new Codex or Harness installs.

## Advanced setup from source

The commands below are for maintainers and manual configuration. Skip them if you used the install ZIP. The combined pairing command also enables selection hooks.

### WorkBuddy Desktop on Windows

Download the [Windows supplement](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.6/GeneCode-MCP-0.2.6-WorkBuddy-Windows.zip) and verify its SHA-256 against the release asset digest. From the extracted folder, preview with `py -3.12 -I -X utf8 install_workbuddy.py`, then append `--install` to apply. Run `Start-WorkBuddy-GeneCode.cmd`, restart WorkBuddy and review the local `genecode` connector before trusting it. After signing in to Windows again, use the installed copy under `%USERPROFILE%\.local\share\genecode\workbuddy-windows-0.2.6`. The launcher adds no login item. [Windows desktop test results](docs/windows-desktop.zh-CN.md)

SHA-256 for `GeneCode-MCP-0.2.6-WorkBuddy-Windows.zip`

`269b49308441d03dad698f6f120a4665e2fde31904ee0d2ae3f791bbfdd52e09`

### WorkBuddy Desktop on macOS

After installing GeneCode in a stable Python 3.11+ environment, run the following command to configure WorkBuddy alone. Use the same project and private state directory as the other clients for shared selections.

```sh
.venv/bin/python -I -m genecode_mcp.workbuddy_macos --project "$HOME/Projects/GeneCode" --data-dir "$HOME/.local/share/genecode/paired" --install
```

Omit `--install` to preview. The installer registers a user login service bound to authenticated IPv4 loopback, writes the `genecode` entry in `~/.workbuddy/mcp.json`, and adds a local skill if absent. Keep the private settings and token out of source control. Restart WorkBuddy, review the GeneCode entry in **连接器 → 自定义连接器** and confirm trust when prompted. Ask **在右栏打开 GeneCode**. Selecting a range and clicking **引用选区** inserts an unsent native reference in the active draft. The reference contains the ID, version, hash and range. A subsequent read by the agent can return sequence content. See [setup, privacy and removal](docs/interop.zh-CN.md#workbuddy).

### Pair Codex and DeepSeek Harness

Use a stable Python 3.11+ virtual environment. From this checkout, install the package with `uv venv .venv --python 3.12 && uv pip install -e ".[dev]"`. The wheel includes the editor and the DeepSeek adapter. On macOS and Linux, run this once with both clients installed.

```sh
.venv/bin/python -I -m genecode_mcp.pair --project "$HOME/Projects/GeneCode" --data-dir "$HOME/.local/share/genecode/paired" --codex-app --install
```

Use `--codex-app` on desktop builds that support [OpenAI conversation panels](https://developers.openai.com/plugins/build/extensions) and enforce app-only tool visibility. Omit this option for browser-only Codex integration or older clients. Re-running without it restores the seven-tool configuration. Omit `--install` to preview changes.

The installer backs up the files it changes, updates GeneCode in Codex config, adds a prompt hook and configures the Harness profiles. Review the command in Codex CLI with `/hooks` before trusting it. Restart both clients and open GeneCode in a fresh conversation. Selecting an interval alone leaves the draft untouched. Click **引用选区** and verify the attachment before sending. No keystrokes, chat messages or clipboard writes are automated.

| Capability | Supported path |
| --- | --- |
| Local MCP tools | stdio, isolated per process by default |
| Share one pinned selection | Use `--shared` and the same dedicated roots and private data directory in all clients |
| Include the quote in a relevant prompt | Codex UserPromptSubmit after hook review, DeepSeek Harness pre-step plugin |
| Clients with only tool access | Call `genecode_read_state(reference_id="latest")` on request |
| Codex Desktop | `--codex-app` requests a native thread panel and attaches a frozen selection via `ui/update-model-context` when supported. The localhost right panel only pins the reference for retrieval. |
| DeepSeek Harness Desktop | Native GeneCode right tab, also available from the right sidebar guide. An explicit quote inserts a reference chip in the active draft. |
| WorkBuddy Desktop | Native MCP App launched with `workbuddy.ui.launchSurface=panel`. A quote uses `ui/update-model-context` to insert an editable draft reference. |
| Other MCP Apps hosts | Requires app-only tool filtering. Context and message controls depend on advertised capabilities. |

**Privacy.** The paired clients share document history, the active document and a single explicit reference. Only pair clients and sessions you trust. A matching question can include up to 200 selected bases in a model request within 15 minutes of clicking. A new quote replaces the previous one. Clearing a quote stops subsequent lookup by its ID. Existing chat history and saved document versions are separate. External database calls are disabled by default. Enable `--allow-remote` only after reviewing what will be sent. Model provider traffic is controlled by the host.

## Architecture

```text
genecode/
├── server/genecode_mcp/       # Deterministic Python engine + MCP App server (stdio / Streamable HTTP)
│   ├── bio.py                 # Pure stdlib design, parsing, export & restriction scanning
│   ├── checks.py              # Deterministic RT-qPCR / sgRNA / siRNA off-target checks
│   ├── primer_tm.py           # SantaLucia 1998 + Primer3 divalent salt Tm estimator
│   ├── verify.py              # Independent SequencePatch & fnv1a64-v1 fingerprint verifier
│   ├── store.py               # Document sessions, immutable version history, trusted-root FS, run journal
│   ├── mcp_server.py          # MCPServer (ui://genecode/app.html + model tools + app-only tools)
│   └── ui_dist/app.html       # Self-contained single-file GeneCode OVE editor (built from ui/)
├── ui/                        # Standalone React + Open Vector Editor + @modelcontextprotocol/ext-apps
├── skills/genecode/SKILL.md   # Cross-agent scientific & safety discipline skill
├── examples/pUC19_demo.gb     # Bundled pUC19 demo labelled L09137.2 (2,686 bp)
├── plugin.json                # Antigravity plugin manifest
└── mcp_config.json            # MCP server launch config
```

---

## Build and connect other hosts

### 1. Build & install from source

```bash
# Python MCP server
uv venv .venv --python 3.12
uv pip install -e ".[dev]"

# Single-file MCP App UI bundle -> server/genecode_mcp/ui_dist/app.html
(cd ui && npm ci && npm run build:mcp-app)
```

### 2. Connect to your AI Agent

#### Antigravity (Side Pane & Global View)

Copy or symlink this repository (or its built plugin bundle) into `~/.gemini/config/plugins/genecode/`:
- Opens automatically in the **right side pane (`aux_pane`)** when the agent calls `genecode_open`, or anytime via the side pane `+` menu → **GeneCode**.
- Select any region in the plasmid map or sequence view and click **引用选区** to attach coordinates + `baseHash` to your next prompt.

#### Claude Desktop / Goose / Other MCP Apps Hosts

Add to your host's MCP server configuration:

```json
{
  "mcpServers": {
    "genecode": {
      "command": "/path/to/genecode/.venv/bin/python",
      "args": [
        "-m", "genecode_mcp",
        "--root", "/path/to/your/plasmids"
      ]
    }
  }
}
```

#### Companion, Codex and DeepSeek Harness

Pairing uses separate stdio processes backed by a shared local SQLite workspace. Seven tools are model-visible. In native mode, the allowlist also includes 13 editor tools with `ui.visibility=["app"]`. Confirmation, file saving, rollback and pinning remain editor actions.

- `--panel codex --codex-app` registers `genecode_open` with a thread entrypoint and a fullscreen MCP App display preference. The host controls presentation. Clicking **引用选区** attaches a titled reference containing a version, hash, interval and reference ID. The panel checks for a host update ID. If the client does not confirm, check the draft before relying on the attachment.
- `--panel codex` provides a private launcher file for the browser fallback. The Desktop agent can pass its contents to `open_in_codex` with `placement="right"`. The page strips its authorization fragment before loading the editor. Keep the URL private. This path supports MCP retrieval of a pinned selection. It has no access to the composer.
- `--panel deepseek` works with the included desktop plugin. The right tab loads the same sandboxed editor through the host’s authenticated owner-only route. An editor-only pipe handles the UI calls. A successful open, view or preview requests the panel in its originating session. A click on **引用选区** inserts a reference ID into the foreground draft without sending it. A new quote replaces the previous ID. Remove any superseded draft chips.
- Both panels can use the same project. Each panel has its own cursor. Restarting the MCP process invalidates a Codex launcher. Ask to open GeneCode again if the panel expires. The paired configuration disables automatic external browser launches.

For a separate manual browser launch on other hosts, configure `--companion-ui` without `--panel` or `--open-browser` and run `python -m genecode_mcp --launch-editor --data-dir /path/to/private-state` after `genecode_open`. Keep the data directory outside the project and off shared/network storage. Do not post launcher files, screenshots with credentials, local settings or databases.

#### Optional local Streamable HTTP

Provide a strong random `GENECODE_HTTP_TOKEN` of at least 32 ASCII characters in the service environment and a corresponding Bearer header on clients. Run `python -m genecode_mcp --transport streamable-http --root /path/to/project --open-browser`. The service binds to loopback on port 8000 by default (override with `--http-port`) at `/mcp` in Companion mode. Do not expose it to the public internet.

#### Release checks

```sh
.venv/bin/python -m pytest -q
(cd ui && npm ci && npm run test:ci && npm run build:mcp-app)
.venv/bin/python scripts/check_editor_parity.py
uv build --wheel
python scripts/package_installer.py dist/genecode_mcp-0.2.6-py3-none-any.whl
```

macOS checks used the bundled demo. DeepSeek Harness 0.2.1-rc.5 inserted 589 bp and 31 bp references into real drafts and preserved existing text. WorkBuddy 5.13.2 used authenticated loopback HTTP for its native panel and a 13 bp reference. Codex Desktop displayed the native panel and a 327 bp draft reference with 0.2.3. The submitted reference resolved to the same version and interval.

On Windows, 0.2.6 ships the native build and launcher fixes. Use the same `--install` option as on macOS or Linux. The Windows release checks use the wheel inside the published ZIP.

With 0.2.4, a synthetic annotation was renamed, saved and reopened in the Codex in-app browser. Save As preserved the original file. A separate Codex App Server session verified the versioned native resource, file operations and conflict handling. Reconnect after upgrading and check for **另存为** before editing. See [MCP Apps](https://developers.openai.com/plugins/build/chatgpt-ui) and [Harness MCP client](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md).

## Tool Surface

| Visibility | Tool | Purpose |
| --- | --- | --- |
| Model + UI (`aux_pane`) | `genecode_open` | Open GeneCode side pane (active doc, file path, raw GenBank/FASTA, inline sequence, or bundled pUC19 demo) |
| Model | `genecode_read_state` | Read a frozen quote by ID, live `baseHash`, annotations, command receipts and slices. Coordinates use 0-based half-open intervals |
| Model + UI | `genecode_propose_patch` | Independently validate a `SequencePatch` and push diff preview to the side pane for human confirmation |
| Model + UI | `genecode_view` | Switch view (`map`/`sequence`/`both`), focus `[start, end)`, toggle translation frame, or annotate a primer |
| Model | `genecode_design` | Deterministic `cloning`, `mutagenesis`, `rtqpcr`, `rtqpcr_batch`, `sgrna`, `sirna`, `scan_sites` |
| Model | `genecode_check` | Deterministic `primer_tm`, `rtqpcr_specificity`, `sgrna_offtarget`, `sirna_offtarget`, `resolve_target` |
| Model | `genecode_versions` | List immutable document version history |
| App-only (`["app"]`) | `app_apply_patch`, `app_reject_patch`, `app_sync_document`, `app_rollback_version`, `app_get_document`, `app_poll_updates`, `app_pin_selection`, `app_clear_reference`, `app_ack_command`, `app_list_files`, `app_open_file`, `app_save_file`, `app_primer_tm` | UI synchronization and confirmation in native Apps mode. Host filtering required |

---

## License

Licensed under the **Apache License 2.0** (see [LICENSE](LICENSE)). Third-party attributions including TeselaGen Open Vector Editor (`@teselagen/ove`, MIT) are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
