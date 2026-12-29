# 参与 Vimber 开发

可以从一个能复现的操作、一条键盘交互测试、一处更清楚的示例，或一个自己的插件开始。先选负责这项行为的仓库。

<a id="repositories"></a>

## 找到对应仓库

| 仓库 | 维护范围 |
| --- | --- |
| [vimber](https://github.com/newObjectccc/vimber) | 画布、终端、Pocket、中继、插件接口和本站 |
| [vimber-workstation](https://github.com/newObjectccc/vimber-workstation) | 任务来源界面、委派、验收和返工 |
| [vimber-codediff](https://github.com/newObjectccc/vimber-codediff) | Git 差异审阅和暂存 |
| [vimber-source-example](https://github.com/newObjectccc/vimber-source-example) | 离线示例和测试数据 |
| [vimber-source-linear](https://github.com/newObjectccc/vimber-source-linear) | Linear 工单与评论映射 |
| [vimber-source-outlook](https://github.com/newObjectccc/vimber-source-outlook) | 单个文件夹的标旗邮件映射 |
| [vimber-source-feishu](https://github.com/newObjectccc/vimber-source-feishu) | 本人未完成任务映射 |

<a id="test"></a>

## 测试桌面端

在主仓根目录按[桌面构建要求](start.md#build)准备环境。截图和测试都使用虚构数据。第一次修改文档或界面时，可以从以下检查开始。

```sh
(cd app && npm ci --ignore-scripts && npm test && npm run build)
node scripts/docs/build.mjs --check
node scripts/docs/examples.mjs
```

改动 Rust、协议、移动端或中继时，参照 [CONTRIBUTING.zh-CN.md](https://github.com/newObjectccc/vimber/blob/main/CONTRIBUTING.zh-CN.md) 补充对应检查。独立驱动和来源有各自的测试说明。日常开发无需发布者私钥。

<a id="plugin"></a>

## 展示社区插件

从[可运行的示例](plugins.md#choose)开始，插件可以一直放在自己的仓库。在主仓选择 **Plugin showcase** 模板，申请收录一份展示。描述一个完整的用户操作，并提供下列信息。

- 源码仓库、带版本的安装包、校验值、许可证和维护者联系方式。
- 最低宿主版本、接口版本和依赖范围。
- 逐项说明权限、存储内容、网络去向以及拒绝授权后的行为。
- 一份虚构样例，以及安装、更新、回退和卸载步骤。

收录展示属于文档贡献。官方签名与特权能力需要单独评审。若要新增能力，先说明宿主所需的最小改动和旧包行为，再开始写代码。

<a id="site"></a>

## 修改本站

在 `guides/` 编辑两种语言的源文件。保持同一节的 ID 一致，让读者切换语言时仍停在原处。从主仓根目录生成静态文件。

```sh
node scripts/docs/build.mjs
node scripts/docs/build.mjs --check
open docs/index.html
```

检查窄屏、键盘焦点和另一种语言。源文件与生成文件一起提交。站内使用相对链接，复制 `docs/` 后也能离线阅读。

<a id="report"></a>

## 提交有用的反馈

写清版本、平台、初始状态、复现步骤、期待结果、实际结果和最小用例。界面变化请附脱敏的前后截图。涉及存储或权限变更时写明如何撤销。

请勿公开含令牌、提示词、项目路径、真实姓名或任务的记录。敏感问题请走[私密反馈流程](https://github.com/newObjectccc/vimber/blob/main/SECURITY.zh-CN.md)。
