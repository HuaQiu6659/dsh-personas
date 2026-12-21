# 智能体人设（dsh-personas）

把 WorkBuddy 的专家人设导入 DSH，并在创建子智能体时按序注入。设置页与侧栏入口名「智能体人设」。

## 用法

1. **导入候选**：设置页「智能体人设」→ 导入，或让模型调用 `personas` 工具 action=`import`（可选 `query` 过滤）。扫描 `~/.workbuddy/plugins/marketplaces` 全部 agents；联网时按 `~/.workbuddy/plugins/known_marketplaces.json` 的 zip 直链增量同步远程市场（`ETag` 缓存，`tar.exe` 解包到 `~/.dsh/personas/market-cache/`）。写入候选缓存 `~/.dsh/personas/index.json`。**候选不等于可选**。
2. **入库**：action=`install`，`personas: [id 或唯一前缀]`，只能装已在缓存里的项；入库后才出现在列表且可被选用。
3. **挑选**：action=`list` 必须带 `query`（对 id、显示名、职业做大小写不敏感过滤，如 `query: "unity client"`）；不带 `query` 只返回分组计数。当前缓存 261 条候选、58 条已入库。
4. **排入队列**：action=`use`，`personas: [id]`，每个即将新建的子智能体一个；之后每个新建子智能体按序领走一个，人设正文作为系统提示词 section 每轮注入。
5. **其他**：`configure` 给人设收窄可用工具/技能名单（`tools`/`skills` 传 id 数组，`[]` 表示不限工具/无可用技能；`query` 非空时把名单登记为领域模板，供后续 configure 复用），也可传 `model: {provider, model, reasoningEffort?}` 覆写人设默认模型；`clear` 清空当前会话队列；`status` 报告队列、缓存条数、自定义人设目录。

默认模型路由：`install` 时对未配置模型的人设自动按表补配（已配置的不覆盖），子智能体创建时按 `explicit > persona.model > taskModel` 优先级生效（dsh-subagent-task-model dispatch）。路由分两档（一般任务/一般代码→Easy；设计/测试/难缠 bug→Hard）：`magpie/group/hard`（架构/审查/测试/安全/性能/引擎权威）、`magpie/group/easy`（实现/引擎用法/文档/流程）；映射表与关键词兜底见 `src/host/model-routing.js`。

技能：人设带技能时子智能体只见勾选的技能；设置页技能抽屉按来源分组展示「人设自带 / 用户技能 `~/.agents/skills` / 工作区技能 `D:\\WorkSpaces\\skills` / 其他」，勾选写回 `allow` 字段；`WB_EXTRA_SKILLS_ROOTS`（分号/逗号分隔）可覆盖外部技能根。

自建人设：可选模板见 [personas/README.md](personas/README.md)。按文档把模板复制到 `status` 报告的自定义目录（`<dsh-home>/personas/custom/<插件名>/`），再依次执行 `import` → `configure` → `install` → `use`。**入库前先 configure**：自建（custom）人设有创建期闸门，清单未声明 `tools` 时直接 `install` 会报「未配置可见工具/技能」；`configure` 至少传 `tools`/`skills` 之一（`tools: []` 表示不限制工具）。最小 plugin.json 示例：

```json
{
  "agents": ["./agents/my-helper.md"],
  "tools": ["skill", "read"]
}
```

（`name` 可省略，回落插件目录名；不声明 `tools` 时必须先走 `configure`。）

## 人设创建模式与写授权

`personas` 的写动作 `import` / `install` / `configure` 只在「人设创建模式」会话里、且该会话授权有效时可用；设置页的入库与配置不受影响。入口是聊天创建页的模式「人设创建模式」（agent preset `persona-creator`，由插件 `dsh-persona-creator-mode` 注册）。

- 授权在用户于该会话发送第一条消息时建立，有效期 30 分钟；输入区状态条显示状态，提供「结束授权」与「重新授权」。
- 授权只属于该会话：重启、重新打开（resume）或切换模式后失效；不传给子智能体与 fork。
- 第一条消息不是用户在输入框亲自提交（定时提醒、`session_call` 注入）时不建立授权；错过首条消息的会话在状态条点「开启创建授权」。
- 未授权返回 `PERSONA_WRITE_REQUIRES_CREATOR_MODE`，授权已结束返回 `PERSONA_CREATOR_AUTH_EXPIRED`，授权状态读不到返回 `PERSONA_CREATOR_STATE_UNAVAILABLE`；三者都不写入任何人设。
- 软边界：直接调用宿主 Remote、进程内插件代码直接调用服务方法，不在校验范围内，沿用控制面信任假设。

## 数据文件

- `~/.dsh/personas/index.json` 缓存（候选 + 入库标记）
- `~/.dsh/personas/assignments.json` 人设-子智能体绑定（冷恢复用）
- `~/.dsh/personas/market-cache/` 远程市场 zip 解包缓存与 `etags.json`

`DSH_HOME` / `WORKBUDDY_HOME` 只接受绝对路径；相对值（含 `process.env.X = undefined` 产生的字面量 `"undefined"`）被忽略，回落到 `~/.dsh` / `~/.workbuddy`。

## 自检

```
node --test --test-isolation=none test/*.test.mjs
```

## 团队准入：软边界与未覆盖路径（2026-12-17）

按用户裁定（父卡 f8b93b5b 决策 `96b5400c`，「软边界先行」），专家团准入以软过滤形态发布：`list`/`use` 软过滤、创建期 `agent/created` 首步前准入、`tools/pre-execute` 工具守卫、`send_message` 异步解析后目标校验、嵌套调用者分配继承修复，全部在插件层，**不构成完整宿主硬边界**（团外派发无法在可信提交点拦截）。当前 `dsh-personas` 已列入 desktop profile 的 `dsh.profile.bundles` 并符号链接到本插件目录，尚未重启 DSH、未做真机验证。决策引用、覆盖/未覆盖清单与测试口径详见 `D:\WorkSpaces\dsh-plugins\docs\reviews\2026-12-09\persona-team\mvp2\team-admission.md`（测试 101 total / 98 pass / 0 fail / 0 cancelled / 3 skipped / EXIT=0，3 个 real-cordis 用例为宿主能力跳过，非真机通过）。

明示未覆盖（不得静默降级）：

- 外部 provider 子代理准入（acp / claude-code / codex / dsh-sdk）
- `sendMessage` 锁内提交授权
- Session 落盘前与冷恢复根准入
- 工具 gate 检查/提交竞态

T2/T3 不在本次范围。
