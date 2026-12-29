# Windows 桌面接入和实测记录

Codex、DeepSeek Harness 和 WorkBuddy 均使用[统一安装包](install.md#windows)。先运行 `py -3 -I -X utf8 install.py`，核对自动识别的系统和客户端后再追加 `--install`。如果电脑里有多个客户端且无法识别当前会话，可加 `--client workbuddy` 指定目标。

## WorkBuddy 本地服务

首次安装时，安装器将配置当前用户的 `mcp.json`，保留其他连接器和自定义技能，自动启动需要鉴权的本机服务。服务仅监听 `127.0.0.1`。安装器尊重 `WORKBUDDY_HOME`，默认目录是 `%USERPROFILE%\.workbuddy`。不会添加登录启动项或自动信任连接器。

重启 WorkBuddy，在「专家·技能·连接器 → 连接器 → 自定义连接器」核对 GeneCode 的地址和端口，再决定是否信任。发起新对话，要求在右栏打开 GeneCode。点「引用选区」后核对左侧草稿，发送需要另行点击。

重新登录 Windows 后，双击 `%USERPROFILE%\.local\share\genecode\workbuddy-windows-0.2.7\Start-WorkBuddy-GeneCode.cmd`。升级后请使用新版启动器。端口被占用时不会启动第二份服务。请先核对连接器，勿结束来源不明的进程。保留其他客户端使用的运行环境和项目，撤销方式见[安装指南](install.md)。

## 历史 Windows 三端桌面实测

2026 年 12 月 29 日在 Windows 上用 120 个 N 的占位文档测试。桌面对话使用 [Windows 修复提交 bafba4f](https://github.com/zjuphD/GeneCode/commit/bafba4fbc2ab0e43f3cfbd6f41f06f6397ef4a12)，早于正式标签 0.2.6。下表记录真实客户端的表现。这份记录早于 0.2.7 统一安装器。安装自检仅检查服务和资源，不能确认桌面输入框的显示。

| 客户端 | 实际观察 | 发送和读取 |
| --- | --- | --- |
| Codex Desktop，app-server 0.180.0-alpha.5.1 | 原生会话打开编辑器，用户确认右栏和草稿附件出现。本地读到第 8–30 位，共 23 bp。日志有内嵌字体加载报错。 | 聊天按 DeepSeek 生成的引用编号成功读回 17 bp。未发送 Codex 自己的 23 bp 草稿。 |
| DeepSeek Harness 0.2.1-rc.2 | 从会话顶部手动打开 GeneCode，选择第 11–27 位，左侧出现 17 bp 标签。 | 点击引用未自动发送。手动发送后消息保留引用编号。模型连接遇到密钥或额度错误，未验证模型回复。 |
| WorkBuddy 5.13.1 | 首次信任并重启后，聊天自动打开右栏，能看到来自 Codex 的 23 bp 引用。选择第 36–49 位，草稿显示 14 bp 和范围。 | 手动发送后，模型通过 `genecode_read_state` 按附件编号读回 14 bp，编号、范围和版本状态与本地记录一致。 |

三个客户端共享同一工作区时，只保留最近一次主动固定的引用。新引用会替换旧编号，其他输入框可能仍显示旧标签。实测用被替换的编号查询会返回 `reference_unavailable`。发送前请移除旧标签，重新引用所需范围。发送消息可能把引用内容交给所选模型服务。
