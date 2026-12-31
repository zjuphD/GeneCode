# Windows 桌面接入和实测记录

Codex、DeepSeek Harness 和 WorkBuddy 均使用[统一安装包](install.md#windows)。先运行 `py -3 -I -X utf8 install.py`，核对自动识别的系统和客户端后再追加 `--install`。如果电脑里有多个客户端且无法识别当前会话，可加 `--client workbuddy` 指定目标。

## WorkBuddy 本地服务

安装器在当前用户的 `mcp.json` 中配置 GeneCode，保留其他连接器和自定义技能。服务只监听 `127.0.0.1`，需要本机凭证。安装器尊重 `WORKBUDDY_HOME`，默认目录是 `%USERPROFILE%\.workbuddy`。不会替你信任连接器。

### 登录自动启动

从 0.2.8 起，首次安装会启动服务，并为当前 Windows 账户添加 `GeneCode for WorkBuddy.lnk`。如果使用 0.2.7 或更早版本，在 WorkBuddy 中发送[统一安装提示词](../INSTALL-PROMPT.txt)升级一次即可。此后每次登录 Windows 会启动 GeneCode 的本地连接器，WorkBuddy 聊天窗口不会自动打开。

安装器生成的快捷方式指向当前用户的 GeneCode 运行环境。重复安装不会添加多个启动项。升级时只更新符合 GeneCode 管理规则的快捷方式，旧项备份在私有目录的 `login-backup-*` 中。遇到同名的其他快捷方式时，安装器保留原文件并停止。

重启 WorkBuddy，在「专家·技能·连接器 → 连接器 → 自定义连接器」核对 GeneCode 的地址和端口，再决定是否信任。发起新对话，要求在右栏打开 GeneCode。点「引用选区」后核对左侧草稿，发送需要另行点击。

### 检查和关闭

- 按 Win + R，输入 `shell:startup`，查找 `GeneCode for WorkBuddy`。也可在「设置 → 应用 → 启动」核对是否已禁用。参见[微软的启动应用说明](https://support.microsoft.com/en-us/windows/experience/startup-boot/configure-startup-applications-in-windows)。
- 需要关闭时，可删除上述快捷方式或用 `py -3 -I -X utf8 install.py --client workbuddy --install --no-autostart`。保留手动启动能力。再次安装时省略 `--no-autostart` 即可恢复快捷方式。若在系统设置里禁用过，需要在那里重新启用。
- 如果 Windows 策略禁止自启，或需排查连接问题，手动恢复入口为 `%USERPROFILE%\.local\share\genecode\workbuddy-windows-0.3.1\Start-WorkBuddy-GeneCode.cmd`。日志在 `%USERPROFILE%\.local\share\genecode\paired\workbuddy-service.log`。不要分享凭证和私有配置。
- 端口占用时不会启动第二份服务。升级时如果旧服务仍在运行，请保留原进程，新版会在下次登录后生效。撤销方式见[安装指南](install.md)。

## 0.3.1 桌面验收

2026 年 12 月 31 日在 Windows 11 上使用 0.3.1 安装包里的同一份 wheel 和[仓库内的 SnapGene 测试文件](../ui/tests/fixtures/snapgene-fwd-feature-circular.dna)。每个客户端使用单独命名的文件副本。旧开发版的自定义工作区和本地端口继续沿用。统一安装器另在隔离用户目录完成全新安装和 0.3.0 升级测试。

| 客户端 | 聊天右栏和导入 | 草稿附件 | 另存为 GenBank 后从磁盘重读 |
| --- | --- | --- | --- |
| Codex Desktop | 新聊天按项目路径打开 .dna，用户确认右栏显示正常 | 用户确认附件出现，本机核对第 169–260 位，共 92 bp | 1,280 bp，环状，原注释和后加的两条注释均保留 |
| DeepSeek Harness | 从聊天顶部打开 GeneCode，在右栏项目列表打开 .dna | 第 8–25 位，输入框出现 18 bp 标签 | 1,280 bp，环状，原注释保留 |
| WorkBuddy 5.13.2 | 新对话按相对路径打开 .dna，编辑器自动出现在右栏 | 输入框显示第 11–25 位，共 15 bp | 1,280 bp，环状，原注释保留 |

本次验收检查附件进入输入框，不要求发送给模型。每份副本均与输入文件逐位比较，核对环状标记、原注释的类型、名称、方向和坐标。GenBank 导出会添加标准 source 项。原始 .dna 文件的 SHA-256 保持不变。

Codex 在引用后又编辑了两次注释，因此原引用显示已过期。按引用时的版本核对，92 bp 全部一致。按保存时的版本核对，三条注释及其限定信息均一致。编辑后如需引用最新版本，请重新选择并引用。

升级前请先保存工作。若旧聊天仍提示文件类型不支持，重启客户端，在新聊天中重新打开项目文件。共享工作区只保留最后一次固定的选区。在另一个客户端重新引用后，发送前请确认当前草稿使用的仍是目标选区。

## 历史 Windows 三端桌面实测

2026 年 12 月 29 日在 Windows 上用 120 个 N 的占位文档测试。桌面对话使用 [Windows 修复提交 bafba4f](https://github.com/zjuphD/GeneCode/commit/bafba4fbc2ab0e43f3cfbd6f41f06f6397ef4a12)，早于正式标签 0.2.6。下表记录真实客户端的表现。这份记录早于 0.2.7 统一安装器。安装自检仅检查服务和资源，不能确认桌面输入框的显示。

| 客户端 | 实际观察 | 发送和读取 |
| --- | --- | --- |
| Codex Desktop，app-server 0.180.0-alpha.5.1 | 原生会话打开编辑器，用户确认右栏和草稿附件出现。本地读到第 8–30 位，共 23 bp。日志有内嵌字体加载报错。 | 聊天按 DeepSeek 生成的引用编号成功读回 17 bp。未发送 Codex 自己的 23 bp 草稿。 |
| DeepSeek Harness 0.2.1-rc.2 | 从会话顶部手动打开 GeneCode，选择第 11–27 位，左侧出现 17 bp 标签。 | 点击引用未自动发送。手动发送后消息保留引用编号。模型连接遇到密钥或额度错误，未验证模型回复。 |
| WorkBuddy 5.13.1 | 首次信任并重启后，聊天自动打开右栏，能看到来自 Codex 的 23 bp 引用。选择第 36–49 位，草稿显示 14 bp 和范围。 | 手动发送后，模型通过 `genecode_read_state` 按附件编号读回 14 bp，编号、范围和版本状态与本地记录一致。 |

三个客户端共享同一工作区时，只保留最近一次主动固定的引用。新引用会替换旧编号，其他输入框可能仍显示旧标签。实测用被替换的编号查询会返回 `reference_unavailable`。发送前请移除旧标签，重新引用所需范围。发送消息可能把引用内容交给所选模型服务。
