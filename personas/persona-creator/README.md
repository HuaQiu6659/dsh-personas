# persona-creator（人设创建师）

创建、验证并一次迭代 DSH 子智能体人设的可选人设模板。安装与启用步骤见上级目录的 `README.md`；创建入口为在聊天创建页选择「人设创建模式」新建会话。

## 文件

| 文件 | 内容 | 来源 |
|---|---|---|
| `.codebuddy-plugin/plugin.json` | 插件清单 | 本地新增 |
| `agents/persona-creator.md` | 人设提示词 | 本地新增；工作流改编自上游 `SKILL.md` |
| `skills/persona-method/SKILL.md` | 创建方法 | 改编自上游 `SKILL.md`，已修改 |
| `LICENSE-APACHE-2.0.txt` | Apache-2.0 许可证全文 | 上游 `skills/skill-creator/LICENSE.txt` 原文，未修改 |

## 第三方声明

本插件的工作流与评测结构改编自 poteto/noodle 仓库的 `skills/skill-creator`（<https://github.com/poteto/noodle/tree/82d2921c52370f23f29086de81ccfb600939c037/skills/skill-creator>），提交 `82d2921c52370f23f29086de81ccfb600939c037`，许可证 Apache-2.0。完整许可证见 `LICENSE-APACHE-2.0.txt`，与上游该目录的 `LICENSE.txt` 逐字节相同。所依据的上游文件（`SKILL.md`、`agents/grader.md`、`agents/comparator.md`、`agents/analyzer.md`、`references/schemas.md`、`LICENSE.txt`）未见版权声明行，许可证附录为未填写的模板；本包不代填上游版权信息。

修改说明（相对上游 `skills/skill-creator`）：

- 保留：意图确认、访谈研究、草稿、测试用例与有/无对照、逐条断言的证据判定、迭代结构。
- 删除：Claude.ai / Claude Code 专属入口、`eval-viewer`、`assets/`、`scripts/` 下的 Python 脚本、Cowork 交互说明、自动批量派发评审子代理的指令、`agents/` 下的 grader / comparator / analyzer 评审代理、`references/schemas.md` 的 JSON 结构。
- 替换：技能目录与 SKILL.md 结构改为 DSH 插件清单与 agent Markdown；技能触发测试改为主会话选人测试；多轮迭代改为一次即止。
- 新增：记录创建对象、会话级创建模式错误码处理、可见面实际结果断言、越权写入拒绝检查、版本记录约定。

`persona-creator` 为本地产物名称，与 poteto/noodle 及其 skill-creator 无隶属关系。上游仓库根许可证为 MIT，本包未分发其中的 MIT 许可内容。
