# 在 Codex、DeepSeek Harness 和 WorkBuddy 右栏打开 GeneCode 并引用选区

首次使用推荐[统一安装包](install.md)。下方源码方式会同时为 Codex 和 DeepSeek Harness 配置共享项目和自动引用钩子。

## Codex 和 DeepSeek Harness 从源码联合配置

在固定的 Python 3.11+ 环境安装本项目。安装包包含完整编辑器和 DeepSeek 右栏插件，无需单独部署网站。下面是从源码安装的 macOS / Linux 命令。

```sh
uv venv .venv --python 3.12
uv pip install -e ".[dev]"
.venv/bin/python -I -m genecode_mcp.pair --project "$HOME/Projects/GeneCode" --data-dir "$HOME/.local/share/genecode/paired" --codex-app --install
```

`--codex-app` 适用于支持 [会话面板](https://developers.openai.com/plugins/build/extensions) 且按 `ui.visibility` 区分模型和编辑器工具的 Codex 桌面版本。原生配置中有 7 个模型工具和 13 个仅限编辑器的工具，客户端先应用允许列表，再按调用来源过滤。若看见模型可以调用 `app_*`，请停用原生模式。去掉 `--codex-app` 重新安装可恢复仅含 7 项的兼容配置。原生模式通过 [MCP Apps 的上下文接口](https://developers.openai.com/plugins/build/chatgpt-ui) 请求添加附件，不模拟键盘、不改写聊天文字。只在点击引用时请求添加。

去掉 `--install` 可以预览将修改哪些配置。配对会调整 Codex 的 `config.toml` 和 `hooks.json`，以及 DeepSeek Harness 的 `desktop` 和 `headless` 两个 `cordis.patch.yml`。安装器尊重 `CODEX_HOME` 和 `DSH_HOME`。它会先备份待修改文件，保留其他服务。请妥善保存备份，里面可能有其他服务的密钥。

在 Codex CLI 输入 `/hooks`，检查并信任本机 GeneCode 的 `UserPromptSubmit` 命令。安装器不会替你授予信任。重启两个客户端，打开新对话。没有批准钩子时，也可以直接说「调用 GeneCode 读取最近引用选区」，让客户端通过 MCP 取回内容。其他使用 DeepSeek 模型的编辑器需要各自支持 MCP 或提问钩子。

## WorkBuddy

Windows 和 macOS 使用[统一安装包](install.md)。Windows 上首次安装自动启动本机服务，重启 WorkBuddy 后检查自定义连接器。启动器只监听带认证的本机回环地址。此后登录 Windows 时服务会自动启动。[检查或关闭自启](windows-desktop.zh-CN.md)。

在 macOS 上安装同一个 Python 包后，单独运行下面的命令。若已配对其它客户端，请使用它们的项目目录和私有数据目录。只接入 WorkBuddy 时可跳过前面的 Codex 和 Harness 配对命令。

```sh
.venv/bin/python -I -m genecode_mcp.workbuddy_macos --project "$HOME/Projects/GeneCode" --data-dir "$HOME/.local/share/genecode/paired" --install
```

- 不加 `--install` 可预览。首次运行自动选择空闲端口，也可用 `--port` 指定。安装器会保留已有服务和同名技能，在 `~/.workbuddy/mcp.json` 配置 GeneCode，在没有同名技能时添加 `~/.workbuddy/skills/genecode/SKILL.md`。设置了 `WORKBUDDY_HOME` 时使用该目录。
- 服务由当前用户的 `~/Library/LaunchAgents/local.genecode.workbuddy.plist` 启动，仅监听 `127.0.0.1`。配置和私有目录中的 `workbuddy-mcp.token` 含有凭证，请勿上传。升级包后用 `launchctl kickstart -k "gui/$(id -u)/local.genecode.workbuddy"` 重载服务，并重开 WorkBuddy 清除旧网页缓存。
- 在 **专家·技能·连接器 → 连接器 → 自定义连接器** 查看 `genecode`，按宿主提示检查并信任自己的连接。管理页可显示 20 项工具，其中 13 项标记为应用专用。请只配合会遵守应用可见性约束的宿主使用。
- 在新任务中说「在右栏打开 GeneCode」。如果没有出现，明确说「调用 genecode_open 打开 GeneCode」。可点击历史对话中的 `genecode_open` 卡片重新打开右栏。工具通过 `_meta.workbuddy.ui.launchSurface` 请求 `panel`，不依赖默认浏览器。
- 右栏选中一段后点击 **引用选区**，左侧输入框会出现带长度和范围的标签。标签的首行显示从 1 开始的区间，同时携带用于 MCP 读取的引用编号、版本和坐标。点击不会发送消息。发送后，模型可按编号读取所选内容。移除草稿标签和清除共享引用是两个独立操作。
- 本机实测 WorkBuddy 5.13.2 的 stdio 探测能成功，但会话获取工具时报服务不可用。推荐上述本机 HTTP 方式。在其它平台可用 `genecode_mcp.pair --workbuddy-only --workbuddy-port 58480` 配合下方示例手动启动。端口号须保持一致。[Windows 5.13.1 的右栏、草稿和发送后回读记录](windows-desktop.zh-CN.md)可供对照。

```sh
project="$HOME/Projects/GeneCode"
data="$HOME/.local/share/genecode/paired"
.venv/bin/python -I -m genecode_mcp.pair --workbuddy-only --workbuddy-port 58480 --project "$project" --data-dir "$data" --install
.venv/bin/python -I -m genecode_mcp --transport streamable-http --http-port 58480 --http-token-file "$data/workbuddy-mcp.token" --panel workbuddy --shared --root "$project" --data-dir "$data"
```

要停用 macOS 服务，先退出 WorkBuddy，运行 `launchctl bootout "gui/$(id -u)/local.genecode.workbuddy"`，将该登录项移出 LaunchAgents。按安装备份移除或还原新加的 GeneCode 服务项和技能。保留其它配置和共享工作区，避免影响其余客户端。

## 打开右栏

- **Codex 桌面端**　在新对话中说「用 GeneCode 原生应用打开右栏」。也可在会话面板入口选择 GeneCode。原生应用通过 `genecode_open` 声明会话入口。鼠标放到引用按钮上，应看到「将引用加入 Codex 草稿」。如果只有「固定引用，供配对客户端读取」，说明当前用的是浏览器模式。请重新加载 GeneCode 的 MCP 配置，关闭旧的本机网页标签，再试原生入口。
- **Codex 浏览器兼容模式**　未开放 MCP Apps 的客户端可用 `open_in_codex` 打开右侧网页。选区仍可被配对客户端读取，但网页不能直接向对话附加引用。请保密启动链接。
- **DeepSeek Harness 桌面端**　在已有对话点顶部 **GeneCode**。新会话可以点右上角 **打开右侧边栏**，选择 **GeneCode**。Agent 成功调用打开、定位或预览工具时也会请求显示当前会话的标签。插件通过宿主的登录校验加载编辑器，不改动桌面应用安装包。
- **WorkBuddy 桌面端**　在聊天中说「在右栏打开 GeneCode」，首次安装和权限设置见上文。
- 各端有独立光标，共享当前文档和最近一次主动固定的引用。配对模式不会自动启动系统浏览器。请勿把私有启动文件或链接发进对话。

## 修改和保存文件

1. 从右栏顶部点 **打开**，选择项目目录内的文件。已有的文件可用 **另存为** 保存副本。新版面板在 **保存** 旁显示 **另存为**。如果升级后仍看不到，请先保留现有工作，重新连接 GeneCode 或重启客户端，再打开新面板。
2. 手动改注释时，点底部 **特征**，选中条目，编辑后点 **保存更改**。若是助手提出的修改，请先查看差异，确认后点 **应用为新版本**。两种方式都会更新编辑器中的文档，仍需单独写入文件。
3. 在工具栏点 **保存** 写回原文件，或点 **另存为** 核对文件名、格式和路径。新建文档首次保存会出现格式选择。需要保留注释时用 GenBank（`.gb`）。FASTA 不含特征注释，已有注释的文档直接保存到 FASTA 时会先打开格式选择。
4. 核对 **已保存到** 后面的路径。其他编辑器更改过同一个文件时，先另存为新文件，保留两个版本。多条记录的文件也应将当前记录单独存一份。旧版文件中已丢失的名称无法自动恢复，若原编辑器仍有正确的名称，请先保留该版本。

## 一次引用，多端使用

1. 在任一端的右栏打开内置演示，或从项目目录打开文件。
2. 拖选后点右上角 **引用选区**，确认出现 **已引用 … bp**。没有选区时，**引用序列** 会固定整条序列。再次点击会替换上一次引用。
3. 在同一对话检查左侧输入框。DeepSeek Harness 和 WorkBuddy 会显示引用标签。Codex 原生面板会请求添加带区间和长度的附件，收到 `openai/modelContext.updateId` 才显示「Codex 已接收」。如提示未确认，请检查左侧附件。网页模式和跨客户端使用时，直接问「读取 GeneCode 最新引用」。更换或清除引用后，请从草稿移除过期的标签。点击引用不会自动发送。
4. 在 Codex 或 DeepSeek Harness 启用提问钩子后，点击引用后的 15 分钟内，未附带指定引用编号且同时提及 GeneCode 与选区等关键词的提问会自动附加引用编号、文档编号、版本、坐标、长度和最多 200 个碱基。项目目录内也识别「引用选区」「这段序列」。通用的「选区」或 selection 不会单独触发。超时后仍可通过工具取回，点击 **已引用 ×** 可取消。
5. 移动光标不会改变已固定的内容。更新文档后，旧引用会显示「旧版引用」。要基于新版本讨论，请重新选中并点击引用。针对后台标签的编辑命令会被拒绝，需先切回原标签。

## 范围和保留

- 默认 stdio 进程彼此独立。配对时各端使用相同的 `--shared --root <项目> --data-dir <私有状态目录>`。SQLite 在本机保存打开的文档、每份文档最近 60 个版本、待确认修改和当前引用，关闭或重启客户端后仍可恢复。只适合一个可信用户的一组客户端，多个对话会共享这个项目。配对客户端都能读取项目内已打开的文档和当前选区。不要将私有状态目录放进项目、代码仓库或同步盘。
- 配对保存会核对当前标签、文档版本和目标文件。遇到磁盘被修改或同名文件时，请从原文件重新打开或改用新文件名。
- 清除引用只取消引用 ID。已发送到模型的上下文、对话记录和已打开的文档各自独立。宿主决定模型请求的去向。涉及敏感序列时先确认模型服务和数据使用权限。
- Companion 仅监听本机回环地址。模型工具列表只含 7 项。应用、保存、回滚和固定引用由编辑器处理。DeepSeek 使用独立的本机进程管道，Codex 使用临时端口和会话凭证。原生 MCP Apps 模式需宿主正确执行 app-only 可见性。外部数据库查询默认关闭，只有在确认数据允许发送时才启用 `--allow-remote`。
- 如要撤销配对，退出客户端，依据安装时提示的 `config-backup-*/restore.json` 把对应编号文件恢复到原路径。值为 null 的条目表示文件原先不存在。如有后续改动，请仅移除 GeneCode 的条目。原始文件、工作区状态和聊天记录分开管理。

## 核对接口

| 要核对的内容 | 调用和结果 |
| --- | --- |
| 最近一次主动引用 | `genecode_read_state(reference_id="latest")`，从返回值保存唯一的 `referenceId` |
| 指定引用 | `genecode_read_state(reference_id="ref-…", reference_offset=200)`，读取下一页。只有返回 `nextOffset` 时才需续读 |
| 当前光标 | `genecode_read_state()` 返回 `selectionSummary`，与固定引用独立 |
| 命令回执 | `genecode_view` 返回排队编号，按 `commandStatus` 核对编辑器是否执行，再读回选区 |
| 确认修改 | 点击前只有预览。提交前重新核对版本、序列、拓扑和注释。确认后用 `genecode_versions` 检查，落盘需要另外保存 |

界面第 41–52 位对应接口 `[40, 52)`，共 12 bp。文本输出过长时按提示续读。历史版本导出的文件不会自动改写，旧版保存过的 GenBank 请保留原件并从可信来源核对。

[Codex Hooks 官方说明](https://developers.openai.com/codex/hooks/) · [DeepSeek Harness MCP 客户端](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-client/README.md)
