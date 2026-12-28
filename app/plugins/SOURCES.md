# Work Station 数据来源 · API v1

适用于 Vimber 0.2.1 和 Work Station 1.4.0。已有 Linear 用户可以照常使用工作台。Vimber 随附签名包 `source-linear`，沿用 `linear.mine` 的账号、已读基线、项目和派发记录。

来源包负责把各系统自己的字段转换成工作台可读的任务。无需实现菜单、组件、CSS、快捷键、MCP 服务或 CLI 传参。工作台统一展示、分组、读评论和委派。宿主负责包管理、输入、隔离执行、版本检查和本地存储。

## 十分钟内试用本地来源

在开发包根目录用 Node.js 22 或更高版本运行以下命令。

```sh
node plugins/source-sdk/init.mjs my-company
cd vimber-source-my-company
npm test
npm run build
node ../plugins/check.mjs dist/*.vimber
```

1. 按 `Space w` 打开 Work Station，按 `s` 打开数据来源，按 `a` 选择生成的 `.vimber`。也可在 `:plugins` 中安装。查看名称、版本、读取范围，再确认安装。安装不会自动发送任何任务。
2. 用 `j/k` 或方向键定位新来源。按 `m` 展开管理，按 `f` 打开当前 Vimber 数据目录下的 `feeds`。将生成的 `sample.json` **复制**为该目录下的 `source-my-company.json`。
3. 返回来源，按 `Enter` 连接。列表中出现一条「检查发布说明」。再按 `s` 选择「全部来源」，可跨来源搜索。按 `p` 检查目标目录，按 `e` 选择 Agent，确认后才按 `g` 派发。
4. 在文件中修改任务标题，按 `r`。原条目标识不变，出现改动提示。每次提交的是完整列表，删去一条会令其离开待处理列表。历史会话保持关联。

## 编写和交付

- 生成的目录可单独建 Git 仓库，内含打包器、类型声明、示例和测试，无需应用源码。普通作者只需改 `plugin.json`、`src/source.js` 和测试。编译产物只包含声明和脚本，不包含示例文件、依赖或凭据。
- `id` 使用 `source-` 加小写短名称。一个包对应一个任务空间和一个账号，重命名 ID 会创建新来源。正式发布后保留 ID，调整 `package.json` 三段版本号。使用 `dependencies["work-station"]` 指定兼容的同主版本最低要求，如 `^1.4.0`。缺失、停用或不兼容的 Work Station 不会执行来源。
- `contributes["workstation.source"]` 的 `api` 为 1。`noun` 是界面中的任务单位，如「工单」。`capabilities` 只声明已实现的 `projects` 或 `comments`，可以是空数组。不会给来源分配侧边栏项目。
- `input: "snapshot"` 只读取本机 `feeds/<id>.json`，首次缺失时收到 `null`，可返回演示任务或抛出提示。成功读取过文件后，文件暂时缺失会保留旧任务。`input: "embedded"` 只使用包内数据。两者均没有网络或任意路径的读取能力。`linear.mcp` 仅开放给验证过固定签名的 `source-linear`，凭据和授权流程由宿主保管。
- 需要 Outlook、飞书或公司内部系统时，可由用户已经授权的独立导出程序把数据原子写入各自的文件，分别提供映射脚本即可。不要把 Cookie、密钥或 OAuth 令牌放进包、示例、导出文件或任务正文。本版本没有开放通用网络传输、附件下载或远端写入。
- 把生成的 `.vimber` 单独交给用户。在来源管理按 `u` 选择同一 ID 的新版，按 `b` 回退上一版。旧工作台和已有插件的版本不跟随来源更新。第三方包不带可信发布者证明，安装前请核对分发者和代码。宿主检查结构和隔离执行条件，不能验证任务描述本身是否可信。

## 映射约定

```js
function* sync({snapshot}) {
  if (!snapshot || !Array.isArray(snapshot.tickets)) throw '请检查导出的 tickets'
  const items = snapshot.tickets.filter(t => !t.closed).map(t => ({
    external: t.uuid,
    code: t.number,
    title: t.subject,
    body: t.description || '',
    project: t.team,
    group: {id:t.groupId, name:t.groupName},
    discussion: (t.replies || []).map(r => ({
      id:r.id, body:r.text, author:r.by, createdAt:r.at
    }))
  }))
  yield {account:snapshot.account, items}
}
```

上例的声明需同时提供 `projects` 和 `comments`。完整字段见 [source.d.ts](source-sdk/source.d.ts)。

- 入口为同步生成器 `function* sync(ctx)`，不使用 import、Node API 或 DOM。每次 `yield` 提交一批，第一次必须给出稳定的 `account`。空列表也要显式提交。只有生成器正常结束，宿主才会原子替换该来源的任务和评论。请在数据不完整时抛出简短字符串，不要返回空列表。
- `external`、`code`、`title` 为非空字符串。`external` 是账号范围内唯一且稳定的 ID。`code` 只用于显示。宿主按来源、账号、外部 ID 生成本地标识。账号变更需要用户先断开再连接。
- `project` 指团队或权限分组。`group` 是展示和筛选用的远端项目。两者都没有选择本地目录的权限。`stage` 为原始状态，`priority` 从 1 紧急到 4 低，0 未设置。`due` 使用日期字符串。`url` 只接受不带凭据的 HTTPS 地址。第三方 Markdown 不加载远程图片。
- `discussion` 是完整评论列表，回复通过 `parentId` 关联。评论使用稳定唯一的 ID 和带时区的 ISO 时间。正文支持 Markdown，快照外的评论和附件不会被脚本自动下载。
- 包最大 256 KiB，输入文件最大 4 MiB。最多 2,000 条任务，每条最多 1,000 条评论。每步返回上限 8 MiB，整次同步上限 32 MiB。来源代码在独立 Worker 的 QuickJS 内运行。格式错误、超时、重复 ID、版本变化均不会提交半份结果。
- `x` 停用后停止同步，重新启用可继续读取原缓存。`Shift D` 断开并删除本机来源缓存，保留原始文件和已派发记录。`Shift X` 卸载包，第三方同名重装必须重新连接。要清除缓存和授权，请先断开再卸载。
