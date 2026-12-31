# GeneCode MCP · 0.3.0

**左边和 Agent 对话，右边查看、引用和编辑序列。** 选中一段，点「引用选区」，引用就会出现在支持该功能的客户端草稿里。你可以继续提问，核对修改预览，再决定是否保存。

[下载统一安装包](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.3.0/GeneCode-MCP-0.3.0-install.zip) · [安装提示词](INSTALL-PROMPT.txt) · [安装与撤销](docs/install.md) · [三端实测记录](docs/windows-desktop.zh-CN.md) · [客户端说明](docs/interop.zh-CN.md) · [English](#install-with-your-agent) · [BioSeeki](https://github.com/zjuphD/BioSeeki)

**界面语言**　首次打开时跟随系统。中文系统显示简体中文，其他语言默认显示英文。点击编辑器顶部的 **中 / EN** 可随时切换，也可以选择「跟随系统」。三个客户端共用一个安装包和同一台电脑上的语言偏好。

## WorkBuddy 演示

[下载演示视频（36 秒，1080p）](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.8/GeneCode-WorkBuddy-720.mp4) · [查看图谱特写](assets/demo/GeneCode-WorkBuddy-720-map.png) · [跳到安装步骤](#复制给本机-agent-安装)

<a href="https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.8/GeneCode-WorkBuddy-720.mp4">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/demo/GeneCode-WorkBuddy-720-cover.png">
    <img src="assets/demo/GeneCode-WorkBuddy-720.gif" width="928" alt="WorkBuddy 右栏打开 GeneCode，选区进入左侧草稿，环形图谱标出第 720 位和正反向引物">
  </picture>
</a>

视频用虚构文档 Demo-01 展示点突变引物设计。对话、确定性引擎的计算过程和图谱上的引物标注均为动画示意。

## 复制给本机 Agent 安装

在想要接入的桌面客户端里发送下面这段话。三个客户端共用一个 ZIP，安装器自动识别系统和当前客户端，每次只配置一个。首次安装需要联网和 Python 3.11+，无需编译前端。也可以让 uv 提供 Python。

```text
请给当前桌面客户端安装 GeneCode。从 https://github.com/zjuphD/GeneCode/releases/latest 下载唯一的 *-install.zip 和 SHA256SUMS，校验后解压并阅读 INSTALL.md。
用本机 Python 运行 install.py 自动识别系统和客户端，先预览，仅为当前客户端加 --install 执行安装。若识别不明确，按当前客户端指定 --client，仍无法确定再问我。保留已有配置和项目。如果当前客户端是 WorkBuddy，请为当前用户启用 GeneCode 登录自启。
不要使用管理员权限或上传项目数据。报告自检和备份位置，重启后用示例核对右栏、引用进入草稿和另存为，不自动发送。
```

| 桌面客户端 | 支持的系统 | 打开与引用 |
| --- | --- | --- |
| Codex Desktop | Windows、macOS、Linux | 说「在右栏打开 GeneCode」。需要支持原生 MCP Apps 的客户端。点击引用后核对左侧附件，浏览器模式只能固定引用。 |
| DeepSeek Harness（DSH） | Windows、macOS、Linux | 点会话顶部或右栏的 **GeneCode**，点击引用后核对草稿标签。仅使用 DeepSeek 模型或网页聊天无法加载桌面插件。 |
| WorkBuddy Desktop | Windows、macOS | 安装器配置本地服务。重启客户端并确认连接器后说「在右栏打开 GeneCode」，点击引用后核对草稿标签。 |

若检测到多个客户端且无法判断当前目标，安装器会在写入前停止。可用 `--client codex`、`--client deepseek` 或 `--client workbuddy` 指定。Windows 和 macOS 上的 WorkBuddy 都会在当前用户登录时自动启动 GeneCode 本地服务。已安装旧版的用户只需在 WorkBuddy 中用上面的提示词升级一次。

[自动测试](https://github.com/zjuphD/GeneCode/actions/workflows/checks.yml)检查安装包、连接和面板接口。实际草稿显示须在客户端核对，见[历史 Windows 桌面实测](docs/windows-desktop.zh-CN.md)。

默认项目目录是 `~/Projects/GeneCode`，多个已配置的客户端会共享同一份本地文档状态。发送对话前请核对引用，模型服务可能收到引用内容。

**打开 SnapGene 文件（源码修复）**　在右栏选择「打开序列文件」，从项目列表选取 `.dna`，也可以点「从本机上传」。在 Codex 中，给出项目目录内的文件路径即可打开。原文件按只读方式导入，修改后用「另存为」保存副本。已发布的 0.3.0 尚不支持按路径读取 `.dna`，可先从本机上传，或在 SnapGene 中导出 GenBank（`.gb`）再打开。请勿直接改后缀。

**修改与保存**　在「特征」里编辑注释，点「保存更改」更新当前文档。助手提出的修改需要先核对预览，并点「应用为新版本」。点顶部「保存」写入文件，或选「另存为」保留原件。建议用 GenBank（`.gb`）保存注释。

GeneCode 由 [@zjuphD](https://github.com/zjuphD) 维护，也内置于 [BioSeeki 科研工作台](https://bioseeki.com)。查找独立桌面版源码请看[旧版快照](https://github.com/zjuphD/GeneCode/tree/47ccf469b44f939242592aae2544d2eb45eea4dd)。

## Install with your agent

GeneCode brings a sequence editor into your conversation. Open a panel, attach an explicit selection to the draft, review edits and save a copy. The native panel depends on your host. Use a local agent with permission to run commands on your machine.

**Interface language** — GeneCode follows your system language by default. Chinese locales use Simplified Chinese. Other locales use English. Select **中 / EN** at the top of the editor to switch languages or choose **System default**. Codex, DeepSeek Harness and WorkBuddy share one [installer](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.3.0/GeneCode-MCP-0.3.0-install.zip) and one language preference per local user.

### WorkBuddy demo

[Download the English video (36 seconds, 1080p)](https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.8/GeneCode-WorkBuddy-720-EN.mp4) · [View the annotated map](assets/demo/GeneCode-WorkBuddy-720-EN-map.png) · [Jump to the installation prompt](#installation-prompt)

<a href="https://github.com/zjuphD/GeneCode/releases/download/mcp-v0.2.8/GeneCode-WorkBuddy-720-EN.mp4">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/demo/GeneCode-WorkBuddy-720-EN-cover.png">
    <img src="assets/demo/GeneCode-WorkBuddy-720-EN.gif" width="928" alt="GeneCode opens in WorkBuddy’s right panel. A selection appears in the chat draft, and the circular map highlights position 720 and both primers.">
  </picture>
</a>

This animation illustrates point mutation primer design using a fictional document, Demo-01. The conversation, calculations and primer annotations are simulated.

### Installation prompt

```text
Install GeneCode for the current desktop client. Get the single *-install.zip and SHA256SUMS from https://github.com/zjuphD/GeneCode/releases/latest, verify the ZIP and read INSTALL.md.
Run install.py with native Python to detect the OS and client. Preview first, then apply with --install for this client only. If detection is ambiguous, specify the current host with --client or ask if unknown. Preserve settings and projects. For WorkBuddy, enable the GeneCode connector at sign-in for the current user.
Do not use admin permissions or upload project files. Report the self-test and backup location. After restart, check the panel, an unsent reference and Save As using a demo.
```

Codex Desktop and DeepSeek Harness support Windows, macOS and Linux. WorkBuddy supports Windows and macOS. All use the same ZIP and the same entry point. Use Python 3.11+ to run `python -I install.py` for a preview, then `python -I install.py --install`. The installer detects the session, calling app or a single client profile. Resolve ambiguity with `--client codex`, `--client deepseek` or `--client workbuddy`. Existing settings are backed up before editing. There is no new prompt hook for Codex or Harness.

WorkBuddy runs an authenticated local service. The installer starts the connector and registers it at sign-in for the current user on Windows and macOS. On Windows, use `--no-autostart` with `--install` to opt out or remove the managed shortcut. Restart WorkBuddy and review the connector before trusting it. [Desktop verification notes](docs/windows-desktop.zh-CN.md)

**SnapGene import in this checkout** — Open a `.dna` file from the panel's project list, upload it locally, or pass a trusted project path to `genecode_open`. Use Save As to keep the original binary intact. The published 0.3.0 installer lacks path support for `.dna`. With that build, upload locally or export a GenBank file in SnapGene first.

## Advanced setup from source

The commands below are for maintainers and manual configuration. Skip them if you used the install ZIP. The combined pairing command also enables selection hooks.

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
python scripts/package_installer.py dist/genecode_mcp-0.3.0-py3-none-any.whl
```

macOS checks used the bundled demo. DeepSeek Harness 0.2.1-rc.5 inserted 589 bp and 31 bp references into real drafts and preserved existing text. WorkBuddy 5.13.2 used authenticated loopback HTTP for its native panel and a 13 bp reference. Codex Desktop displayed the native panel and a 327 bp draft reference with 0.2.3. The submitted reference resolved to the same version and interval.

The same ZIP is exercised on Windows, macOS and Linux. Windows also tests the included WorkBuddy service and restart launcher. These checks use isolated profiles, not interactive desktop sessions.

With 0.2.4, a synthetic annotation was renamed, saved and reopened in the Codex in-app browser. Save As preserved the original file. A separate Codex App Server session verified the versioned native resource, file operations and conflict handling. Reconnect after upgrading and check for **另存为** before editing. See [MCP Apps](https://developers.openai.com/plugins/build/chatgpt-ui) and [Harness MCP client](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md).

## Tool Surface

| Visibility | Tool | Purpose |
| --- | --- | --- |
| Model + UI (`aux_pane`) | `genecode_open` | Open GeneCode side pane (active doc, GenBank/FASTA/SnapGene path, raw GenBank/FASTA, inline sequence, or bundled pUC19 demo) |
| Model | `genecode_read_state` | Read a frozen quote by ID, live `baseHash`, annotations, command receipts and slices. Coordinates use 0-based half-open intervals |
| Model + UI | `genecode_propose_patch` | Independently validate a `SequencePatch` and push diff preview to the side pane for human confirmation |
| Model + UI | `genecode_view` | Switch view (`map`/`sequence`/`both`), focus `[start, end)`, toggle translation frame, or annotate a primer |
| Model | `genecode_design` | Deterministic `cloning`, `mutagenesis`, `rtqpcr`, `rtqpcr_batch`, `sgrna`, `sirna`, `scan_sites` |
| Model | `genecode_check` | Deterministic `primer_tm`, `rtqpcr_specificity`, `sgrna_offtarget`, `sirna_offtarget`, `resolve_target` |
| Model | `genecode_versions` | List immutable document version history |
| App-only (`["app"]`) | `app_apply_patch`, `app_reject_patch`, `app_sync_document`, `app_rollback_version`, `app_get_document`, `app_language`, `app_poll_updates`, `app_pin_selection`, `app_clear_reference`, `app_ack_command`, `app_list_files`, `app_open_file`, `app_save_file`, `app_primer_tm` | UI synchronization, language preferences and confirmation in native Apps mode. Host filtering required |

---

## License

Licensed under the **Apache License 2.0** (see [LICENSE](LICENSE)). Third-party attributions including TeselaGen Open Vector Editor (`@teselagen/ove`, MIT) are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
