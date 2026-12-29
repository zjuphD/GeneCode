---
name: genecode
description: 在 WorkBuddy 右栏打开 GeneCode 编辑器，处理“打开 GeneCode”、引用选区、引用序列或 GeneCode 引用标签。Use the GeneCode MCP App for opening the right panel or reading an explicit GeneCode selection reference.
---

# GeneCode 右栏和引用

- 用户要求打开 GeneCode 时，调用 `mcp__genecode__genecode_open`。没有指定文档时传 `{}`。延迟加载时用工具搜索查找精确工具名。WorkBuddy 会打开原生右栏，保留左侧对话。不要打开外部浏览器、启动本地脚本或生成替代网页。
- 用户附带 GeneCode 引用时，先调用 `mcp__genecode__genecode_read_state`，把引用内的 `ref-…` 原样传给 `reference_id`。只有用户明确询问最近一次引用且没给编号时才使用 `latest`。不要要求复制粘贴。
- 选区在界面中从 1 开始，工具的 `[start, end)` 从 0 开始且不含末端。核对文档、版本、长度及 `stale`。引用已替换或清除时，请用户在右侧重新引用。不要拿当前光标位置替代指定引用。
- 仅在用户请求时读取内容。不要调用应用专用的 `app_*` 工具，也不要发送草稿或代替用户确认改动。
