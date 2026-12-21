# 可选人设模板

本目录存放随插件分发的 custom 人设模板。模板不自动写入用户运行时目录，也不注入默认工具提示词；需要时按下面步骤复制、导入、入库并入队。本文与模板正文统一称运行时为 DSH，不使用 agent harness 等漂移称呼。

## persona-creator

`persona-creator/` 是专用于创建、调优与验证 DSH 子智能体人设的可选人设。工作流改编自 poteto/noodle 的 `skills/skill-creator`（来源提交 `82d2921c52370f23f29086de81ccfb600939c037`，Apache-2.0；仓库 MIT），已改写为 DSH 的 manifest / agent Markdown / skills 格式。

### 1. 复制到用户自定义目录

在 PowerShell 中执行，把 `<repo>` 替换为 `dsh-plugins` 仓库根目录：

```powershell
$src = '<repo>\dsh-personas\personas\persona-creator'
$dst = Join-Path $env:USERPROFILE '.dsh\personas\custom\persona-creator'
if (Test-Path -LiteralPath $dst) { throw '目标已存在；先人工备份或改名，确认后再复制，避免覆盖现有人设。' }
New-Item -ItemType Directory -Force (Split-Path -LiteralPath $dst) | Out-Null
Copy-Item -LiteralPath $src -Destination $dst -Recurse
```

复制后保留目录中的 `.codebuddy-plugin/plugin.json`、`agents/persona-creator.md`、`skills/persona-method/SKILL.md` 与 `LICENSE-APACHE-2.0.txt`。展开后的目标为 `%USERPROFILE%\.dsh\personas\custom\persona-creator`。

### 2. 导入候选

调用 `personas` 工具：

```text
personas(action:"import")
```

`personas(action:"status")` 报告的自定义目录应与 `$dst` 一致。导入后 `persona-creator/persona-creator` 进入候选缓存。

### 3. 配置可见面并入库

custom 人设必须先 configure 才能 install。`tools` 传实际可用的工具名（至少一项，空数组表示不限制）；`skills` 传模板自带技能名：

```text
personas(action:"configure", personas:["persona-creator/persona-creator"], tools:["personas","read","write","edit","glob","grep"], skills:["persona-method"])
```

```text
personas(action:"install", personas:["persona-creator/persona-creator"])
```

用 `personas(action:"list", query:"persona-creator")` 确认可见。

### 4. 启用

```text
personas(action:"use", personas:["persona-creator/persona-creator"])
```

随后主会话新建一个子智能体，该人设作为系统提示词注入并贯穿其生命周期。也可在设置页「智能体人设」中手动选择。技能可见面只以人设注入的 `persona-method` 为准；会话技能总目录只表示可发现范围，不代表该子代理可见，实际以 configure 后的 allow 与注入结果为准。

### 5. 用它创建新人设

向该子智能体描述目标人设。它按 `skills/persona-method/SKILL.md` 的顺序执行：确认意图与边界 → 只读查重 → 写插件目录与人格正文 → `personas(action:"import")` / `personas(action:"configure", ...)` / `personas(action:"install", ...)` → 提出派发测试请求 → 按结果迭代。创建结果落在新构建的 `%USERPROFILE%\.dsh\personas\custom\<插件名>\`，不覆盖现有生产人设；是否替换由用户确认。

### 验收状态

自动化测试覆盖模板可扫描、技能可解析、无默认 preset 注入、工具描述不含创作引导。尚未完成真实 DSH 子代理端到端派发验证；`persona-creator-template` 仅验证模板结构、可见面契约与测试记录格式。

### 第三方声明

工作流与评测结构改编自 [poteto/noodle](https://github.com/poteto/noodle) 的 `skills/skill-creator`，来源提交 `82d2921c52370f23f29086de81ccfb600939c037`，Apache-2.0；完整许可证见 `persona-creator/LICENSE-APACHE-2.0.txt`。仓库本身为 MIT。已改写为 DSH 人设格式，未引入 Python 评测脚本或常驻评审代理。
