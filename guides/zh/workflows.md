# 从工单到暂存一处改动

跟着一条虚构的发布工单试用 Work Station 和 Codediff。只想看看界面时，读完评论就可以停下，不必发出提示或连接外部服务。

<a id="drivers"></a>

## 安装插件并打开工作台或代码审阅

在画布输入 `:plugins`。Mac 完整版已带有 **Work Station** 和 **Codediff**。确认两者已启用。首次使用可选「安装插件…」，打开签名的 `.vimber` 文件。已安装时，可选「从文件更新…」或按 `u` 检查更新。

[核对版本与安装状态](updates.md#versions) · [从本机文件更新](updates.md#file) · [设置 GitHub 更新源](updates.md#github) · [锁定或回退](updates.md#rollback)

`Space w` 或 `:work` 打开工作台，`Space g` 或 `:diff` 打开代码审阅。两个插件会跟随[桌面语言](start.md#language)，工单正文、代码差异与草稿保持原文。

<a id="ticket"></a>

## 用 Work Station 读一条离线工单

准备[离线来源示例仓库](https://github.com/newObjectccc/vimber-source-example)。已有 `source-company-<版本>.vimber` 就跳过构建。否则在**该示例仓库**根目录使用 Node.js 22 运行以下命令。

```sh
npm ci --ignore-scripts
npm test
npm run build
```

1. 在 Work Station 按 `s`、`a`，选「从文件安装」，选中 `dist/` 里的文件。这个本地示例属于社区来源，安装前核对输入类型。
2. 选择「示例公司」并按 `Enter`。不提供外部文件时，会显示两条工单。打开 `OPS-24`，按 `d` 看评论里要求标注的验收证据。
3. 只试用可以停在这里。读示例无需登录，也不会调用 CLI。想接自己的系统时，从[来源开发教程](plugins.md#source)开始。

![工作台里的 OPS-24。工单、项目、评论和双会话操作均使用演示数据。](../../docs/media/station.webp)

<a id="delegate"></a>

## 直接委派，或另设验收

按 `p` 核对本地目录，按 `e` 选择 Agent。在远端工单里筛选项目不会改变当前工作目录。

- **一个 Agent。** 按 `g` 直接委派。部分仅终端接入的 CLI 需要手动提交首条提示。
- **两个 Agent。** `c` 写共识，`t` 写验收用例，`e` 和 `a` 分别选执行与验收 Agent。核对目录、两份文档与轮数上限，在启动步骤按 `⌘Enter` 确认。

> 真正启动后会使用对应 CLI 已有的权限与额度。本例只允许修改 `RELEASE.md` 的回滚段落，再交给验收方确认能否找回原会话。

按 `v` 在画布定位两张卡，`1` 和 `2` 分别接回原执行与验收会话。若被退回，执行方会收到问题和证据。默认上限为 3 轮，含首次验收。

![演示创建了两张有连线的卡片，分别负责执行和验收。CLI 活动为模拟。](../../docs/media/pair.webp)

<a id="duty"></a>

## 用 AI 值班跟进工单

1. [连接来源](#sources)后，在工作台任务列表按 `w`。按 `t` 先试跑规则，按 `Enter` 设置来源范围、项目、会话和处理方式。用 `Tab` 移动，确认后按 `⌘Enter` 开始。
2. 第一次建议选「仅提醒」，先不勾选「同时检查」。已有任务会成为起点，后续变化才会提示。这个模式不会把工单发给 CLI。「先问我」可以让指定会话分析任务摘要，使用该会话的权限和额度，后续派发需你确认。
3. 保持 Vimber 运行。在值班页按 `j` / `k` 选择建议，`Enter` 查看下一步，`i` 进入值班会话，`p` 暂停或恢复。想改规则按 `e`。

**没有新提醒时**，在任务列表按 `r` 刷新，确认来源仍连接、当前账号与筛选范围相符，检查值班是否暂停。若投递状态不明，先回原终端核对，确认后用 `:checked` 清除待核对标记，避免重复发送。外部客户端要读取工单，需另外配置 [MCP 授权](settings.md#mcp)。

<a id="diff"></a>

## 用 Codediff 只暂存一处改动

在 Git 项目的会话卡按 `Space g`。可以先在练习分支上给同一份已跟踪文件做两处相隔较远的修改。`1` 看工作区，`2` 看本会话，`3` 看暂存区，`4` 对比本地 main。

1. 按 `Enter` 进入差异，`]c` 选中第二处改动。
2. 在工作区按 `Shift S` 暂存这一块。按 `3` 核对暂存结果，再按 `1` 检查另一处仍留在工作区。
3. 要撤回，在暂存区选中这块再按 `Shift S`。文件已变化时先按 `r` 刷新后复查。暂存不会提交或推送。

![同一 TypeScript 文件里同时有已暂存和未暂存内容，提交前可以分别核对。](../../docs/media/partial.webp)

会话筛选帮助定位改动，其他进程也可能写同一文件。进入提交窗口前仍需核对分支与暂存区。跨工作树预览和分支对比只读。

**整份文件与权限变化**用小写 `s`。同一文件部分暂存时，`[c` / `]c` 可在未暂存和已暂存的部分之间移动。即使只改了可执行权限，也可停在该部分。确认前看底栏写的是「暂存」还是「取消暂存」。

如果原文件 `notes` 变成同名目录，选中原文件的删除项按 `s`，再按 `3` 核对。新增的 `notes/draft.txt` 仍需单独暂存。撤销删除时若提示路径冲突，先核对并取消暂存冲突的子文件，再重试。用 `c` 查看**整个暂存区**的提交清单，`Esc` 取消。只有确定要创建本地提交时才按 `⌘Enter`。

<a id="sources"></a>

## 连接服务

在工作台按 `s`、`a`。Linear 随宿主提供。随附的 Outlook 与飞书来源需要确认安装并授权。

![连接服务之前的工作台数据来源管理页。](../../docs/media/sources.webp)

| 来源 | 范围 |
| --- | --- |
| [Linear](https://github.com/newObjectccc/vimber-source-linear) | 分配给自己的未关闭 Issue、项目和评论。在浏览器授权 |
| [Outlook](https://github.com/newObjectccc/vimber-source-outlook) | 单个文件夹中的标旗邮件。用含 `User.Read` 与 `Mail.Read` 的 Microsoft Graph 用户令牌 |
| [飞书](https://github.com/newObjectccc/vimber-source-feishu) | 「我负责的」未完成任务。用含 `task:task:read` 的用户令牌 |

在来源列表按 `m` 管理。Outlook 与飞书的令牌默认只在本次生效。按 `Shift L` 重新授权，`Shift D` 断开这些来源。变更账号或范围后请复查已有 MCP 和值班授权。
