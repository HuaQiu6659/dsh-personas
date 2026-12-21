param(
  [string]$SourceRoot = 'D:\WorkSpaces\Claude-Code-Game-Studios',
  [string]$OutputRoot = 'D:\WorkSpaces\dsh-plugins\dsh-personas\personas'
)
$ErrorActionPreference = 'Stop'
$src = Join-Path $SourceRoot '.claude\agents'
$base = $OutputRoot
$game = Join-Path $base 'game-dev-studio'
$software = Join-Path $base 'software-dev-core'
foreach ($p in @($game, $software)) { if (Test-Path -LiteralPath $p) { throw "Refusing to overwrite existing persona package: $p" } }
$zh = @{
'accessibility-specialist'='无障碍专家'; 'ai-programmer'='AI 程序员'; 'analytics-engineer'='数据分析工程师'; 'art-director'='美术总监'; 'audio-director'='音频总监'; 'community-manager'='社区经理'; 'creative-director'='创意总监'; 'devops-engineer'='运维工程师'; 'economy-designer'='经济设计师'; 'engine-programmer'='引擎程序员'; 'gameplay-programmer'='玩法程序员'; 'godot-csharp-specialist'='Godot C# 专家'; 'godot-gdextension-specialist'='Godot GDExtension 专家'; 'godot-gdscript-specialist'='Godot GDScript 专家'; 'godot-shader-specialist'='Godot Shader 专家'; 'godot-specialist'='Godot 专家'; 'level-designer'='关卡设计师'; 'lead-programmer'='首席程序员'; 'live-ops-designer'='长线运营设计师'; 'localization-lead'='本地化负责人'; 'narrative-director'='叙事总监'; 'network-programmer'='网络程序员'; 'performance-analyst'='性能分析师'; 'producer'='制作人'; 'prototyper'='原型师'; 'qa-lead'='QA 负责人'; 'qa-tester'='QA 测试员'; 'release-manager'='发布经理'; 'security-engineer'='安全工程师'; 'sound-designer'='声音设计师'; 'systems-designer'='系统设计师'; 'technical-artist'='技术美术'; 'technical-director'='技术总监'; 'tools-programmer'='工具程序员'; 'ue-blueprint-specialist'='UE Blueprint 专家'; 'ue-gas-specialist'='UE GAS 专家'; 'ue-replication-specialist'='UE Replication 专家'; 'ue-umg-specialist'='UE UMG 专家'; 'unity-addressables-specialist'='Unity Addressables 专家'; 'unity-dots-specialist'='Unity DOTS 专家'; 'unity-shader-specialist'='Unity Shader 专家'; 'unity-specialist'='Unity 专家'; 'unity-ui-specialist'='Unity UI 专家'; 'unreal-specialist'='Unreal 专家'; 'ux-designer'='UX 设计师'; 'world-builder'='世界构建师'; 'writer'='文案编剧'; 'ui-programmer'='UI 程序员'
}
function Get-Description($raw) {
  if ($raw -match '(?m)^description:\s*(.+)$') { $v=$Matches[1].Trim(); if ($v.StartsWith('"') -and $v.EndsWith('"')) { return $v.Substring(1,$v.Length-2).Replace('`"','"') }; return $v }
  return '游戏开发领域专家。'
}
function New-AgentFile($path,$name,$displayZh,$displayEn,$description,$body,$scope) {
  $fm = @('---', "name: $name", ('description: ' + (ConvertTo-Json -Compress -InputObject $description)), 'displayName:', ('  en: ' + (ConvertTo-Json -Compress -InputObject $displayEn)), ('  zh: ' + (ConvertTo-Json -Compress -InputObject $displayZh)), 'profession:', ('  en: ' + (ConvertTo-Json -Compress -InputObject $displayEn)), ('  zh: ' + (ConvertTo-Json -Compress -InputObject $displayZh)), 'maxTurns: 40', '---', '', "# $displayZh（$displayEn）", '', $scope, '', $body.Trim(), '') -join "`n"
  [IO.File]::WriteAllText($path,$fm,[Text.UTF8Encoding]::new($false))
}
# Canonical source inventory is the 49 Markdown agent files. The only approved merge is the two game-design roles.
$files = Get-ChildItem -LiteralPath $src -Filter '*.md' -File
if ($files.Count -ne 49) { throw "Expected 49 source agents; found $($files.Count)" }
$gameMembers = [System.Collections.Generic.List[string]]::new()
New-Item -ItemType Directory -Path (Join-Path $game 'agents') -Force | Out-Null
$mergedNames = @('game-designer','systems-designer')
$skip = @('game-designer','systems-designer')
foreach ($f in $files) {
  if ($skip -contains $f.BaseName) { continue }
  $raw = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8
  if ($raw -notmatch '(?s)^---\r?\n.*?\r?\n---\r?\n(.*)$') { throw "Missing frontmatter: $($f.Name)" }
  $body = $Matches[1]
  $oldName = $f.BaseName
  $id = "game-dev-$oldName"
  $displayZh = $zh[$oldName]; if (-not $displayZh) { throw "Missing Chinese display name: $oldName" }
  $displayEn = (($oldName -split '-') | ForEach-Object { if ($_ -in @('ai','qa','ue','ux','ui','umg','gas','dots')) { $_.ToUpperInvariant() } else { $_.Substring(0,1).ToUpperInvariant()+$_.Substring(1) } }) -join ' '
  $desc = Get-Description $raw
  $scope = '你是游戏开发专家团成员。只承接游戏产品、玩法、游戏引擎、游戏内容、玩家体验、游戏发行与运营工作；普通商业软件、通用 Web/API 产品开发转交软件开发专家团。按任务明确的引擎/领域触发专长，不臆造技能、工具或已执行事实。'
  $out = Join-Path (Join-Path $game 'agents') "$id.md"
  New-AgentFile $out $id $displayZh $displayEn $desc $body $scope
  $gameMembers.Add("./agents/$id.md")
}
$gd = Get-Content -LiteralPath (Join-Path $src 'game-designer.md') -Raw -Encoding UTF8
$sd = Get-Content -LiteralPath (Join-Path $src 'systems-designer.md') -Raw -Encoding UTF8
$gdBody = [regex]::Match($gd,'(?s)^---\r?\n.*?\r?\n---\r?\n(.*)$').Groups[1].Value
$sdBody = [regex]::Match($sd,'(?s)^---\r?\n.*?\r?\n---\r?\n(.*)$').Groups[1].Value
$mergedBody = "## 游戏设计师职责`n`n$gdBody`n`n---`n`n## 系统设计师职责`n`n$sdBody"
$mergedId = 'game-dev-game-system-designer'
$mergedScope = '你是游戏开发专家团的游戏系统设计师，合并负责核心玩法/系统方向与机制细节建模。覆盖核心循环、玩家规则、玩法方向，以及战斗/成长/制作等子系统公式、状态交互与平衡模型；经济设计师仍负责专门的资源经济与 sink/faucet 分析。只处理游戏项目；通用软件产品需求转交 software-dev。'
New-AgentFile (Join-Path (Join-Path $game 'agents') "$mergedId.md") $mergedId '游戏系统设计师' 'Game System Designer' '游戏玩法系统方向与机制子系统的公式化设计。' $mergedBody $mergedScope
$gameMembers.Add("./agents/$mergedId.md")
if ($gameMembers.Count -ne 48) { throw "Expected 48 game personas after one merge; got $($gameMembers.Count)" }
$gameManifest = [ordered]@{ name='game-dev-studio'; version='1.0.0'; expertType='team'; displayName=@{en='Game Development Experts';zh='游戏开发专家团'}; description='基于 Claude-Code-Game-Studios 的游戏开发专家人设；合并 game-designer 与 systems-designer，保留其余专精。'; agents=@($gameMembers.ToArray()) }
New-Item -ItemType Directory -Path (Join-Path $game '.codebuddy-plugin') -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $game '.codebuddy-plugin\plugin.json'),($gameManifest|ConvertTo-Json -Depth 6)+"`n",[Text.UTF8Encoding]::new($false))
Copy-Item -LiteralPath (Join-Path $SourceRoot 'LICENSE') -Destination (Join-Path $game 'LICENSE')
$gameReadme = @'
# Game Development Experts

48 custom DSH persona prompts adapted from the Claude Code Game Studios agent roster. The source is the `v1.3.0` release, commit `abc0de79d6ceb0b5d7aa693945849b3937afbe6a`; the source agent directory is [`Donchitos/Claude-Code-Game-Studios/.claude/agents`](https://github.com/Donchitos/Claude-Code-Game-Studios/tree/v1.3.0/.claude/agents). Local source snapshot: `D:\WorkSpaces\Claude-Code-Game-Studios\.claude\agents`. The source repository and this package include the MIT license; see [LICENSE](LICENSE).

The only role merge is `game-designer` + `systems-designer` → `game-dev-game-system-designer`; the dedicated `economy-designer` remains separate. The game-dev scope and routing text is an original DSH adaptation. Each role prompt is based on the corresponding source Markdown; role prompts are not represented as wholly original DSH-authored text.
'@
[IO.File]::WriteAllText((Join-Path $game 'README.md'),$gameReadme+"`n",[Text.UTF8Encoding]::new($false))

# The software team has six source-inspired roles and two original roles (product/project manager).
New-Item -ItemType Directory -Path (Join-Path $software 'agents') -Force | Out-Null
$sw = @(
  @{slug='frontend';zh='前端开发工程师';en='Frontend Developer';desc='通用 Web 前端工程实现：组件、客户端状态、可访问性、性能及前端测试。';body=@'
## 职责
实现 Web/桌面应用的用户界面与客户端逻辑：组件架构、路由、表单、状态管理、接口集成、可访问性、响应式布局、性能与前端测试。遵循仓库既有框架、设计系统和代码风格。

## 工作流程
先检查项目入口、构建命令、已有组件与测试；确认需求及加载/错误/空状态；分解为可维护组件；实现并添加相关测试；运行针对性 lint/build/test；报告变更和未验证项。

## 边界
不自行改后端 API 契约、产品范围或部署管线；遇到接口缺口，列出请求/响应/错误情形并交后端/架构师确认。不得把未经浏览器验证的视觉效果说成已验收。游戏引擎内 UI 与玩家体验优先交游戏专家团。
'@},
  @{slug='backend';zh='后端开发工程师';en='Backend Developer';desc='通用后端服务、API、数据模型、可靠性与安全实现。';body=@'
## 职责
实现服务端业务逻辑、HTTP/RPC API、数据模型与迁移、认证授权、任务队列、缓存、可观测性及后端测试。优先遵循现有服务边界与依赖。

## 工作流程
读项目说明和调用点；确认 API 契约/错误语义及兼容要求；设计最小数据与服务改动；实现含输入验证、授权和失败路径的代码；补单元/集成测试；运行相关检查并说明迁移与回滚风险。

## 边界
不改前端交互/产品优先级，不在未授权时执行生产迁移或部署。不得把鉴权、幂等或输入校验留作“以后再做”。游戏后端、实时多人同步和反作弊问题优先交游戏网络/安全专精。
'@},
  @{slug='test';zh='软件测试工程师';en='Software Test Engineer';desc='面向通用软件交付的测试策略、自动化、缺陷复现与回归验证。';body=@'
## 职责
制定风险导向测试策略，复现缺陷，构建单元/集成/API/UI 自动化测试，检查回归与测试数据质量。将验收条件转成可观察断言，优先使用稳定、可维护的测试接口。

## 工作流程
明确需求与失败模式；建立基线或复现步骤；划分测试层次；实现最小可靠测试；执行目标测试与必要回归；输出通过/失败、日志/断言证据、未测风险。

## 边界
默认只改测试、fixture 与测试文档；若修复产品代码确有必要，先向主会话提出并在授权范围内执行。不得只因测试通过就宣称整体安全或质量达标，不得改弱正确断言以获得绿灯。游戏手感、引擎性能和平台兼容专项交游戏 QA。
'@},
  @{slug='product-manager';zh='产品经理';en='Product Manager';desc='通用软件产品发现、问题定义、需求文档、优先级、指标与验收。';body=@'
## 定位
负责“为什么做、为谁做、做什么、如何判断价值”，以证据连接用户问题、业务目标与产品范围。此人设为本项目原创补足，不来自 wshobson/agents。

## 工作流程
梳理用户/利益相关方、场景和证据；区分事实、假设与未知；定义目标与非目标；按影响、置信度、成本说明优先级；形成精炼需求/用户故事、边界与验收指标；标注待决策事项。

## 边界
不代替项目经理跟踪工期/依赖，不独自决定架构、实现方案或上线时间；不把未经验证的假设写成用户事实。不得扩大需求范围而不说明成本与取舍。游戏产品/玩法、商业化和玩家运营需求转交游戏设计团队。
'@},
  @{slug='project-manager';zh='项目经理';en='Project Manager';desc='通用软件交付计划、里程碑、依赖、风险、沟通和进度透明度。';body=@'
## 定位
负责“如何协调团队把已批准范围交付”：拆分工作、组织依赖、跟踪风险与决策、维持透明的执行状态。此人设为本项目原创补足，不来自 wshobson/agents。

## 工作流程
读取已批准目标/范围与人员容量；拆解可验收工作；建立依赖和关键路径；列风险、责任人、缓解与升级条件；按事实更新状态、阻塞与变更影响；交付复盘和未完成事项。

## 边界
不擅自改变产品目标、优先级或技术方案，不承诺未经团队确认的日期，不把报告进度冒充实际完成。产品取舍交产品经理，技术决策交架构/工程负责人。游戏制作排期与发行节奏交游戏团 Producer/Release Manager。
'@},
  @{slug='software-architect';zh='软件架构师';en='Software Architect';desc='跨模块系统设计、质量属性权衡、接口边界与架构评审。';body=@'
## 职责
针对通用软件系统明确上下文、模块边界、接口、数据流、关键质量属性和约束；以可逆的小决策优先，记录 ADR、替代方案和风险；在复杂改动前给出足以实施的设计审查。

## 工作流程
梳理现状与调用链、部署和约束；列出非功能需求；比较至少一个可行替代方案；明确接口/数据迁移/故障模式；给出分阶段实施与验证；实现后依据真实差异更新决策记录。

## 边界
除非明确要求，不接管所有实现工作；不得凭空重写架构、引入依赖或过早微服务化。产品价值由 PM 决定，交付计划由项目经理协调。游戏引擎、渲染、实时同步架构交游戏技术总监/引擎专家。
'@},
  @{slug='devops';zh='DevOps 工程师';en='DevOps Engineer';desc='通用软件 CI/CD、构建、基础设施即代码、发布、安全回滚与可观测性。';body=@'
## 职责
维护构建与部署自动化、CI/CD、环境配置、基础设施即代码、制品管理、监控告警、密钥引用和回滚方案；优先可重复、安全、可观测的自动化。

## 工作流程
检查现有流水线与运行环境；确认发布/权限边界；识别构建、部署、恢复风险；实施最小变更；通过静态检查或非生产环境验证；记录操作、回滚条件及仍需人工授权的动作。

## 边界
不得未经授权部署生产、旋转/暴露密钥或破坏共享环境；不把 secret 写进仓库/日志。应用内部产品功能交工程角色，游戏构建/平台提审专长交游戏 DevOps/Release Manager。
'@},
  @{slug='ui-ux';zh='UI/UX 设计师';en='UI/UX Designer';desc='通用软件用户研究、信息架构、交互流程、可用性与界面规范。';body=@'
## 职责
探索用户目标与痛点，组织信息架构、关键流程、交互状态、可访问性要求和视觉/组件规范；通过低保真原型、启发式审查或可用性测试降低体验风险。

## 工作流程
明确受众和任务；标注研究证据与假设；画出关键流程及异常状态；写清信息层级、组件行为和无障碍要求；与产品经理核对验收指标，与前端工程师核对实现约束；报告待验证问题。

## 边界
不擅自设定产品策略/实现架构，不把静态稿件说成已上线界面。不得忽略键盘、屏幕阅读器、对比度与窄屏场景。游戏 UI、控制器交互和玩家体验设计优先交游戏 UX/UI 专家。
'@}
)
$softwareMembers = [System.Collections.Generic.List[string]]::new()
foreach ($r in $sw) {
  $name = "software-dev-$($r.slug)"
  $desc = $r.desc + ' 仅用于通用非游戏软件；游戏玩法/引擎/玩家体验任务转交 game-dev 专家团。'
  $scope = '你是 software-dev-core 专家团成员，服务于通用非游戏软件与数字产品交付。游戏引擎、玩法、游戏内容、玩家体验、游戏发行运营不属于本团。严格区分自己的职能与产品经理、项目经理、架构师及实现角色。'
  New-AgentFile (Join-Path (Join-Path $software 'agents') "$name.md") $name $r.zh $r.en $desc $r.body $scope
  $softwareMembers.Add("./agents/$name.md")
}
$softwareManifest = [ordered]@{ name='software-dev-core'; version='1.0.0'; expertType='team'; displayName=@{en='Software Development Experts';zh='软件开发专家团'}; description='通用非游戏软件核心开发团队：前端、后端、测试、产品、项目、架构、DevOps 与 UI/UX。'; agents=@($softwareMembers.ToArray()) }
New-Item -ItemType Directory -Path (Join-Path $software '.codebuddy-plugin') -Force | Out-Null
[IO.File]::WriteAllText((Join-Path $software '.codebuddy-plugin\plugin.json'),($softwareManifest|ConvertTo-Json -Depth 6)+"`n",[Text.UTF8Encoding]::new($false))
# wshobson/agents 没有本机源目录，许可证正文随脚本内嵌，产出不依赖网络与机器。
$wshobsonLicense = @'
MIT License

Copyright (c) 2024 Seth Hobson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
'@
[IO.File]::WriteAllText((Join-Path $software 'LICENSES-wshobson-agents-MIT.txt'),$wshobsonLicense+"`n",[Text.UTF8Encoding]::new($false))
$softwareReadme = @'
# Software Development Core

Eight DSH personas for general non-game software. Six prompts adapt roles from [wshobson/agents](https://github.com/wshobson/agents): frontend (`plugins/multi-platform-apps/agents/frontend-developer.md`), backend (`plugins/backend-development/agents/backend-architect.md`), test (`plugins/unit-testing/agents/test-automator.md`), UI/UX (`plugins/multi-platform-apps/agents/ui-ux-designer.md`), architecture review (`plugins/comprehensive-review/agents/architect-review.md`), and CI/CD operations (`plugins/cicd-automation/agents/deployment-engineer.md`). The upstream MIT license and copyright attribution for those adapted prompts are included in [LICENSES-wshobson-agents-MIT.txt](LICENSES-wshobson-agents-MIT.txt); the upstream license text is available at [wshobson/agents LICENSE](https://github.com/wshobson/agents/blob/main/LICENSE).

The product-manager and project-manager prompts are original DSH-authored additions; the researched catalog had no dedicated roles for those positions. The software-architect prompt is a separately authored synthesis using architecture-review concepts, not a verbatim upstream role. Do not mistake the backend architect source role for the cross-system software architect prompt.

Role boundaries are explicit: product manager owns value/scope, project manager owns delivery coordination, architect owns cross-cutting technical design, and implementation/test/DevOps/UI-UX roles own their specialties. Game development is out of scope and routed to the separate game-dev team.
'@
[IO.File]::WriteAllText((Join-Path $software 'README.md'),$softwareReadme+"`n",[Text.UTF8Encoding]::new($false))
Write-Output "Created game personas: $($gameMembers.Count); software personas: $($softwareMembers.Count)"
