/**
 * 人设默认模型路由：查表（精确对照）+ 关键词兜底。
 * 入库（install）时对未配置 model 的人设自动补配；configure 可显式覆写。
 * 一般任务和一般代码修改 → group/easy；
 * 设计类任务、测试类任务、难缠/难找 bug 修复 → group/hard。
 * 路由值与 settings.yaml llm-pi-ai.providers.magpie.models 对齐。
 */
export const ROUTES = {
  hard: { provider: 'magpie', model: 'group/hard' },
  easy: { provider: 'magpie', model: 'group/easy' },
};

/** 58 条精确对照（2026-12-09 已入库清单）。键为人设 id，值为路由档位。 */
const EXACT = {
  'dsh-plugin-dev/dsh-plugin-dev': 'hard',
  'frontend-backend-experts/frontend-developer': 'easy',
  'game-studio/accessibility-specialist': 'easy',
  'game-studio/ai-programmer': 'easy',
  'game-studio/analytics-engineer': 'easy',
  'game-studio/art-director': 'hard',
  'game-studio/audio-director': 'hard',
  'game-studio/community-manager': 'easy',
  'game-studio/creative-director': 'hard',
  'game-studio/devops-engineer': 'easy',
  'game-studio/economy-designer': 'hard',
  'game-studio/engine-programmer': 'hard',
  'game-studio/game-designer': 'hard',
  'game-studio/gameplay-programmer': 'easy',
  'game-studio/godot-csharp-specialist': 'easy',
  'game-studio/godot-gdextension-specialist': 'hard',
  'game-studio/godot-gdscript-specialist': 'easy',
  'game-studio/godot-shader-specialist': 'hard',
  'game-studio/godot-specialist': 'hard',
  'game-studio/lead-programmer': 'hard',
  'game-studio/level-designer': 'hard',
  'game-studio/live-ops-designer': 'hard',
  'game-studio/localization-lead': 'hard',
  'game-studio/narrative-director': 'hard',
  'game-studio/network-programmer': 'hard',
  'game-studio/performance-analyst': 'hard',
  'game-studio/producer': 'easy',
  'game-studio/prototyper': 'easy',
  'game-studio/qa-lead': 'hard',
  'game-studio/qa-tester': 'hard',
  'game-studio/release-manager': 'easy',
  'game-studio/security-engineer': 'hard',
  'game-studio/sound-designer': 'hard',
  'game-studio/systems-designer': 'hard',
  'game-studio/technical-artist': 'hard',
  'game-studio/technical-director': 'hard',
  'game-studio/tools-programmer': 'easy',
  'game-studio/ue-blueprint-specialist': 'easy',
  'game-studio/ue-gas-specialist': 'hard',
  'game-studio/ue-replication-specialist': 'hard',
  'game-studio/ue-umg-specialist': 'easy',
  'game-studio/ui-programmer': 'easy',
  'game-studio/unity-addressables-specialist': 'easy',
  'game-studio/unity-dots-specialist': 'hard',
  'game-studio/unity-shader-specialist': 'hard',
  'game-studio/unity-specialist': 'hard',
  'game-studio/unity-ui-specialist': 'easy',
  'game-studio/unreal-specialist': 'hard',
  'game-studio/ux-designer': 'hard',
  'game-studio/world-builder': 'easy',
  'game-studio/writer': 'easy',
  'magpie-plugin-dev/magpie-plugin-dev': 'hard',
  'persona-engineer/persona-engineer': 'hard',
  'product-manager/pm': 'easy',
  'review-board/framework-architect': 'hard',
  'review-board/power-user-critic': 'hard',
  'senior-developer/senior-developer': 'easy',
  'weekly-report-drafter/weekly-report-drafter': 'easy',
};

/** hard 词根：设计/测试/架构/审查/安全/性能/难缠边界（难找 bug 聚集地）。 */
const HARD_PATTERN = /lead|chief|principal|architect|director|review|critic|audit|security|performance|replication|netcode|shader|gas|dots|gdextension|native|qa|test|design|debug|总监|负责人|首席|权威|审查|评审|架构|安全|性能|测试|设计|调试/;
/** easy 词根：实现/引擎用法/文档/周报/社区/流程。 */
const EASY_PATTERN = /specialist|programmer|implement|coder|writer|tester|draft|report|程序员|工程师|专家|写手|起草|周报|实现|文案/;

/** 关键词兜底：hard 词根优先（宁可重），未命中按一般任务归 easy。 */
export function guessRoute(id) {
  if (HARD_PATTERN.test(id)) return ROUTES.hard;
  if (EASY_PATTERN.test(id)) return ROUTES.easy;
  return ROUTES.easy;
}

/** 得到该人设应绑定的路由对象（新对象，避免共享引用被改写）。 */
export function routeFor(id) {
  const tier = EXACT[id];
  const route = tier !== undefined ? ROUTES[tier] : guessRoute(id);
  return { ...route };
}

/**
 * 入库补配：persona 未配置 model 时按表写入默认路由；已有配置不覆盖。
 * 返回写入的路由，未写入返回 null。
 */
export function applyDefaultRoute(persona) {
  if (persona === null || typeof persona !== 'object') return null;
  if (persona.model !== null && typeof persona.model === 'object') return null;
  const route = routeFor(persona.id);
  persona.model = route;
  return route;
}
