/**
 * dsh-personas：导入 WorkBuddy 专家人设，并在创建子智能体时把人设
 * 以系统提示词（system-prompt section）方式持续注入该子智能体。
 *
 * 主会话工具 `personas`：
 *   import / list / use / clear / status
 * `use` 只是排队：之后创建的每个子智能体按顺序领一个人设，领完耗尽。
 *
 * 注入点：`agent/created` 是串行 awaited 的，注册进子 ctx 的 section 赶在子
 * 首个提示词组装之前生效，且 section 每轮随提示词重建——子智能体不会「几轮后
 * 忘了自己是谁」。
 *
 * 技能可见性：人设自带 `skills`（WorkBuddy plugin.json 声明）时，子智能体只见
 * 这些技能；做法是在子 ctx 里遮蔽全局 `skill` 工具（全局 catalog 由
 * dsh-tool-skill 按「自身工具可见」判定发布，同名 scoped 工具即压掉 catalog），
 * 再注册按 allow 名单过滤的 `skill`。人设不带技能的（allow === null）不遮蔽，
 * 子智能体继承父会话的完整技能目录。
 *
 * @module dsh-personas
 */
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { remote } from '../remote.js';
import { scanMarketCache, syncAllMarketplaces } from './market.js';
import {
  TEAM_ERROR_CODES, TeamAdmissionError, admitTeamMember, createTeam, deleteTeam, filterTeamPersonas,
  listTeams, resolveTeamScope, updateTeam,
} from './teams.js';
import {
  assignPersona, assignedPersona, cachePath, categoryLabel, dataDir,
  findPersona, loadCache, readOptionalJson, readPlugin, saveCache, scanExternalSkills, scanWorkBuddy,
  setAllow, setInstalled, setInstalledMany, setPromptOverride, setTools, setDefaultModel, workbuddyHome, invalidateCache, writeJson,
} from './workbuddy.js';
import { sanitizePromptTemplate } from './template-safety.js';

/** Cordis 插件名。 */
export const name = 'personas';

/** 主会话人设选择的 plugin record 类型。 */
export const SELECTION_RECORD = 'plugin:personas/selection';

/** 主会话专家团选择的 plugin record 类型。 */
export const TEAM_RECORD = 'plugin:personas/team';

/** 硬依赖工具注册表；systemPrompt/skills 软取。 */
export const inject = ['tools'];

/**
 * 从宿主解析任意 DSH 依赖模块（link 安装的插件解析不到 @deepseek-ai/*）。
 * @param {string} moduleName - 模块名。
 * @returns {unknown|undefined} 解析失败返回 undefined。
 */
function resolveDshModule(moduleName) {
  const candidates = [];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath !== '') {
    candidates.push(join(process.resourcesPath, 'app.asar', 'dsh', 'package.json'));
    candidates.push(join(process.resourcesPath, 'app.asar.unpacked', 'dsh', 'package.json'));
  }
  try {
    const execDir = dirname(process.execPath);
    if (execDir !== '') candidates.push(join(execDir, 'resources', 'app.asar', 'dsh', 'package.json'));
  } catch { /* ignore */ }
  try {
    const dir = dirname(process.argv[1] ?? '');
    if (dir !== '') {
      candidates.push(join(dir, '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
      candidates.push(join(dir, '..', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
    }
  } catch { /* ignore */ }
  for (const home of [process.env.DSH_HOME, join(homedir(), '.dsh')].filter(Boolean)) {
    candidates.push(join(home, 'package.json'));
    for (const profile of ['desktop', 'web', 'headless', 'default']) {
      candidates.push(join(home, 'profiles', profile, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
      candidates.push(join(home, 'profiles', profile, 'package.json'));
    }
  }
  for (const pkg of candidates) {
    try {
      if (!pkg || !existsSync(pkg)) continue;
      const mod = createRequire(pkg)(moduleName);
      if (mod !== undefined) return mod;
    } catch { /* try next */ }
  }
  return undefined;
}

/**
 * 从宿主解析 defineTool。
 * @returns {Function|undefined} 解析不到返回 undefined，服务与 UI 仍可用。
 */
function loadDefineTool() {
  if (typeof globalThis.__DSH_TOOLS_STUB__ === 'function') return globalThis.__DSH_TOOLS_STUB__;
  const mod = resolveDshModule('@deepseek-ai/dsh-tools');
  const fn = mod?.defineTool ?? mod?.default?.defineTool;
  return typeof fn === 'function' ? fn : undefined;
}

/** 工具动作。 */
const ACTIONS = ['list', 'use', 'clear', 'status'];

/**
 * 注册插件。
 * @param {any} ctx - host 插件上下文。
 */
export function apply(ctx) {
  // defineTool 可选：解析失败时工具与技能遮蔽不可用，但服务、UI、人设注入照常。
  const defineTool = loadDefineTool();
  if (defineTool === undefined) ctx.logger?.warn('[dsh-personas] @deepseek-ai/dsh-tools 未解析到，agent 工具与技能遮蔽停用');

  /** 惰性取 defineTool：agent/created 晚于插件加载，届时可能已可解析。 */
  const lazyTool = () => defineTool ?? (cached ??= loadDefineTool());
  let cached;

  /** 待用队列：父会话 id → 人设 id 数组。 */
  const pins = new Map();
  const dispatchTails = new Map();

  /**
   * 写一条 plugin record。宿主没有 plugin record 通道时返回 false，调用方据此报错。
   * 不能用 `session.append`：实测它会写进日志，但宿主读回时按未知事件类型拒绝整个会话
   * （`contains event type "plugin:personas/selection" unknown to this harness`）。
   * 0.3.0-rc.2 把 appendPluginRecord 从 @deepseek-ai/dsh-session 挪到了
   * @deepseek-ai/dsh-session-store，旧包只在 rc.1 及之前有效，两个都查。
   */
  async function appendRecord(sessionId, record, data) {
    const sessions = readOptional(ctx, 'sessions');
    const session = typeof sessions?.get === 'function' ? sessions.get(sessionId) : undefined;
    if (session === undefined) return false;
    const store = resolveDshModule('@deepseek-ai/dsh-session-store');
    const legacy = resolveDshModule('@deepseek-ai/dsh-session');
    const append = typeof store?.appendPluginRecord === 'function'
      ? store.appendPluginRecord
      : legacy?.appendPluginRecord;
    if (typeof append !== 'function') return false;
    try {
      append(session, record, data);
    } catch (error) {
      // 同步抛错与 flush 失败同样意味着这次选择没落盘：返回 false 让调用方报错，不冒泡。
      ctx.logger?.warn(`[dsh-personas] 写 plugin record 失败: ${error.message}`);
      return false;
    }
    try { await sessions.flush(session); } catch (error) {
      ctx.logger?.warn(`[dsh-personas] flush 会话选择失败: ${error.message}`);
    }
    return true;
  }

  const service = new PersonaService(pins, {
    ctx,
    appendSelection: (sessionId, data) => appendRecord(sessionId, SELECTION_RECORD, data),
    appendTeam: (sessionId, data) => appendRecord(sessionId, TEAM_RECORD, data),
  });
  ctx.provide('workbuddyPersonas', service);
  registerRemote(ctx);
  registerProjection(ctx);
  ctx.on('dispose', () => {
    // 进程内注册表属于单次 apply：不清空会把已结束会话的 agent ctx 一直留在内存里。
    mainAgents.clear();
    externalSkillsCache.clear();
    for (const off of projectionDisposers.reverse()) {
      try { off(); } catch { /* 订阅方已自行撤销 */ }
    }
    projectionDisposers = [];
  });

  const tool = defineTool === undefined ? undefined : defineTool({
    name: 'personas',
    description: '子智能体人设与专家团。只有已入库的人设可被选用。list 按关键词列已入库人设，必须带 query，例如 query: "unity client"，不带 query 只返回分组计数。use 把已入库人设排进本会话接下来新建子智能体的队列，每个子智能体按顺序取一个。clear 清空队列。status 报告队列、候选数、已入库数与当前专家团。当前会话选定专家团后，list 与 use 只接受团内已入库成员。入队的人设会成为对应子智能体的系统提示词并贯穿其整个生命周期，子智能体只看到该人设可见范围内的技能与工具。',
    parameters: {
      action: { type: 'string', required: true, enum: ACTIONS, description: 'list | use | clear | status' },
      personas: { type: 'array', items: { type: 'string' }, description: 'use 用：人设 id（或唯一前缀），每个即将创建的子智能体一个。' },
      query: { type: 'string', description: 'list 用：对人设 id、显示名与职业字段的大小写不敏感过滤。' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args, exec) {
      const session = exec.agent?.session;
      const sessionId = session?.header?.id ?? session?.id;
      switch (args.action) {
        case 'list': return runList(args, session);
        case 'use': return runUse(args, sessionId, session);
        case 'clear': return runClear(sessionId);
        case 'status': return runStatus(sessionId, session);
        default: throw new Error(`unknown action "${args.action}"`);
      }
    },
  });
  if (tool !== undefined) ctx.tools.register(tool);

  // 子智能体创建：按父会话队列领人设，注入子 ctx。冷恢复的子会话不经过这里，
  // 靠 assignments.json 在恢复时补回。
  ctx.on('agent/created', async ({ agent, source, signal }) => {
    const header = agent?.session?.header;
    if (header === undefined) return;
    if (header.origin !== 'subagent') {
      // 主会话（startup/resume/clear/compact 等任意来源）：不一次性注入——换 preset
      // 只重绑插件组不重发 agent/created，且 resume 的旧会话也要补挂，所以全部挂载；
      // section.text 每步动态读投影，随选择切换人设与技能遮蔽。
      registerMainPersona(agent, lazyTool());
      return;
    }
    const parentId = header.parentSession;
    if (parentId === undefined) return;
    const previous = dispatchTails.get(parentId);
    let release;
    const tail = new Promise(resolve => { release = resolve; });
    dispatchTails.set(parentId, tail);
    try {
      if (previous !== undefined) await previous;
      const queue = pins.get(parentId);
      if (queue !== undefined && queue.length === 0) pins.delete(parentId);
      // 只窥队首：授权校验（routing.apply）可能抛错，失败时必须保留队首供重试再领。
      const queued = queue !== undefined && queue.length > 0 ? queue[0] : undefined;
      let personaId = queued;
      if (personaId === undefined) {
        // 冷恢复/续接：目标子会话分配表里已有就直接接回，不消耗队列。
        personaId = assignedPersona(header.id);
        if (personaId === undefined) {
          // 嵌套调用者可能只有 assignments.json 人设（applyPersona 不写选择投影），
          // 先按调用者会话读回已分配人设，避免孙代理因父投影为空被团队准入误拒。
          personaId = assignedPersona(parentId);
        }
        if (personaId === undefined) {
          // 无人设队列时继承父会话当前选择，子智能体与主会话保持同一身份。
          const parentSession = readOptional(ctx, 'sessions')?.get?.(parentId);
          personaId = parentSession === undefined ? undefined : readSelection(parentSession);
          if (typeof personaId !== 'string' || personaId === '') personaId = undefined;
        }
      }
      // 未入库的人设不注入也不接回：主会话可能选了候选（未 install），继承与冷恢复都要挡住。
      const found = personaId === undefined ? undefined : loadCache().personas[personaId];
      if (found?.installed !== true && personaId !== undefined) {
        ctx.logger?.warn?.(`[dsh-personas] 人设 "${personaId}" 未入库，跳过注入；请用户在设置页入库。`);
      }
      const persona = found?.installed === true ? found : undefined;
      // 团队准入：按子代理树根会话的团队判定。拒绝时队首、分配表、路由全都不动。
      const admission = await teamAdmission(ctx, agent.session, persona?.id ?? personaId, signal);
      if (!admission.ok) {
        ctx.logger?.warn?.(`[dsh-personas] 拒绝子智能体 ${shortAgentId(agent)}：${admission.reason}`);
        throw new TeamAdmissionError(admission.code, admission.reason);
      }
      const childScope = scopeOfContext(agent?.ctx);
      recordLiveToolDiagnostic({
        stage: 'agent-created',
        agentId: shortAgentId(agent),
        source: typeof source === 'string' ? source : null,
        personaId: persona?.id ?? null,
        allowCount: Array.isArray(persona?.tools) ? persona.tools.length : null,
        restrictType: typeof readOptional(agent?.ctx, 'tools')?.restrict,
        scopeKnown: childScope !== undefined,
        scopeId: scopeIdOf(childScope),
        reason: persona === undefined ? 'no-persona' : 'selected',
      });
      const routing = readOptional(ctx, 'subagents')?.[Symbol.for('dsh.subagentModelRouting')];
      if (routing !== undefined) await routing.apply(agent, persona?.model, { source, signal });
      // 授权通过后才消费队列并写分配表：失败保留队首、不写绑定，重试仍领得到人设。
      if (queued !== undefined && queue[0] === queued) {
        queue.shift();
        if (queue.length === 0 && pins.get(parentId) === queue) pins.delete(parentId);
      }
      if (persona !== undefined) {
        assignPersona(header.id, persona.id);
        applyPersona(agent, persona, lazyTool());
      }
    } finally {
      if (dispatchTails.get(parentId) === tail) dispatchTails.delete(parentId);
      release();
    }
  });

  // 工具前置准入：派生与发消息在工具正文执行前拒绝，调用不产生副作用。
  // 目标名字解析是异步的（subagents.resolveName），只能用 async waterfall，
  // 不能塞给同步的 ctx.tools.guard。
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await teamToolDecision(ctx, pins, exec);
    if (decision !== null) return decision;
    return typeof next === 'function' ? next() : { kind: 'allow' };
  });

  // 启动 2 秒后后台重扫一次：WorkBuddy 侧新增或改名（含市场）自动跟进缓存，
  // 用户 installed/allow 改动由 saveCache 保留。失败只记日志不阻塞。与设置页手动重扫走同一个 userImport。
  ctx.effect(() => {
    const timer = setTimeout(() => {
      void service.userImport().catch(error => {
        ctx.logger?.warn?.(`personas: 后台重扫失败：${error instanceof Error ? error.message : String(error)}`);
      });
    }, 2000);
    return () => clearTimeout(timer);
  }, 'personas: background rescan');

  /** 读当前会话的专家团作用域；未选团返回 null，配置无效直接抛错。 */
  function sessionTeamScope(session) {
    const teamId = readTeamSelection(session);
    if (typeof teamId !== 'string' || teamId === '') return null;
    const scope = resolveTeamScope(teamId, { table: loadCache().personas });
    if (!scope.ok) throw new Error(scope.reason);
    return scope;
  }

  /** 列出已入库人设。无 query 时只给分组统计——全量列表由设置页承担。 */
  function runList(args, session) {
    const scope = sessionTeamScope(session);
    const cache = loadCache();
    const all = Object.values(cache.personas);
    const installed = all.filter(persona => persona.installed === true);
    const personas = filterTeamPersonas(installed, scope);
    if (all.length === 0) return '还没有已入库人设，请用户在设置页入库。';
    if (personas.length === 0) {
      if (scope !== null) {
        return `当前专家团“${scope.team.name}”没有可用成员（团内共 ${scope.team.memberPersonaIds.length} 人，${scope.unavailableMemberIds.length} 人不可用）。请让用户调整专家团或入库成员。`;
      }
      return '还没有已入库人设，请用户在设置页入库。';
    }
    const teamLine = scope === null ? '' : `当前专家团“${scope.team.name}”：${personas.length} 个可用成员。\n`;
    if (typeof args.query !== 'string' || args.query.trim() === '') {
      // ponytail: 无 query 输出分组计数而非全量，避免 205 条刷爆上下文
      const byPlugin = new Map();
      for (const persona of personas) {
        const bucket = byPlugin.get(persona.plugin) ?? [];
        bucket.push(persona);
        byPlugin.set(persona.plugin, bucket);
      }
      const lines = [...byPlugin.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 15)
        .map(([plugin, bucket]) => {
          const sample = bucket.slice(0, 3).map(describe).join('；');
          return `- ${plugin}（${bucket.length}）：${sample}${bucket.length > 3 ? ' …' : ''}`;
        });
      return `${teamLine}缓存 ${personas.length} 个人设（最近扫描 ${cache.importedAt ?? '未知'}）。按任务带 query 过滤再选，例如 query: "unity 客户端"。人设最多的来源：\n${lines.join('\n')}`;
    }
    const filtered = filterPersonas(personas, args.query);
    if (filtered.length === 0) {
      return scope === null
        ? `没有匹配 "${args.query}" 的人设。`
        : `当前专家团“${scope.team.name}”没有匹配 "${args.query}" 的可用成员。`;
    }
    const shown = filtered.slice(0, 20);
    const more = filtered.length > shown.length ? `\n…另有 ${filtered.length - shown.length} 条，收窄 query 再查。` : '';
    return `${teamLine}匹配 "${args.query}" ${filtered.length} 个：\n\n${summarize(shown)}${more}`;
  }

  /** 排队人设（只允许已入库的）。 */
  function runUse(args, sessionId, session) {
    if (sessionId === undefined) throw new Error('personas use requires a calling agent session');
    const requested = Array.isArray(args.personas) ? args.personas.filter(p => typeof p === 'string' && p !== '') : [];
    if (requested.length === 0) throw new Error('action "use" requires a non-empty personas array');
    const scope = sessionTeamScope(session);
    const table = Object.fromEntries(Object.entries(loadCache().personas).filter(([, p]) => p.installed === true));
    if (Object.keys(table).length === 0) {
      return scope === null
        ? '还没有已入库人设，请用户在设置页入库。'
        : `当前专家团“${scope.team.name}”没有可用成员，未加入队列。请让用户调整专家团或入库成员。`;
    }
    const allowed = scope === null
      ? table
      : Object.fromEntries(Object.entries(table).filter(([id]) => scope.memberIds.includes(id)));
    const resolved = [];
    for (const query of requested) {
      const found = findPersona(allowed, query);
      if (!found.ok) {
        // 先按团内候选报错，避免把团外名称/数量带进提示；只有精确命中团外
        // 已入库人设时才给出设计约定的团籍错误。
        if (scope !== null) {
          const outside = findPersona(table, query);
          if (outside.ok && !scope.memberIds.includes(outside.persona.id)) {
            throw new Error(`人设“${outside.persona.id}”不属于当前专家团“${scope.team.name}”，未加入队列。请先用 action: "use" 排入团内已入库人设，或请用户调整专家团。`);
          }
        }
        const hint = found.matches === undefined ? '' : `\n候选：${found.matches.join(', ')}`;
        throw new Error(`${found.error}${hint}`);
      }
      resolved.push(found.persona);
    }
    const queue = pins.get(sessionId) ?? [];
    queue.push(...resolved.map(persona => persona.id));
    pins.set(sessionId, queue);
    const lines = resolved.map((persona, index) => {
      const skills = Array.isArray(persona.allow)
        ? `\n   可见技能 ${persona.allow.length} 个：${persona.allow.join(', ')}`
        : '\n   可见技能：继承父会话';
      return `${index + 1}. ${describe(persona)}${skills}`;
    });
    return `已排队 ${resolved.length} 个人设，按顺序给接下来创建的 ${resolved.length} 个子智能体：\n${lines.join('\n')}`;
  }

  /** 清空队列。 */
  function runClear(sessionId) {
    if (sessionId !== undefined) pins.delete(sessionId);
    return '已清空本会话的人设队列。';
  }

  /** 队列与缓存状态：只报数量、扫描时间、专家团与队列，不暴露内部文件路径。 */
  function runStatus(sessionId, session) {
    const queue = sessionId === undefined ? [] : pins.get(sessionId) ?? [];
    const cache = loadCache();
    const table = Object.values(cache.personas);
    let teamLine = '专家团：未选择（全部人设）';
    const teamId = readTeamSelection(session);
    if (typeof teamId === 'string' && teamId !== '') {
      const scope = resolveTeamScope(teamId, { table: cache.personas });
      teamLine = scope.ok
        ? `专家团：“${scope.team.name}”（${scope.memberIds.length} 可用 / ${scope.unavailableMemberIds.length} 不可用，id ${scope.team.id}）`
        : `专家团：无效（${scope.reason}）`;
    }
    return [
      `候选：${table.length} 条，已入库 ${table.filter(p => p.installed === true).length} 条`,
      `最近扫描：${cache.importedAt ?? '从未扫描'}`,
      teamLine,
      queue.length === 0 ? '队列为空' : `队列：${queue.join(' → ')}`,
    ].join('\n');
  }
}

/** 按 query 过滤（id、显示名、专业、描述）。 */
/** 本地扫描优先，远程市场补缺（同 id 先到先得）。 */
function mergePersonas(local, market) {
  const seen = new Set(local.map(persona => persona.id));
  return [...local, ...market.filter(persona => !seen.has(persona.id))];
}

function filterPersonas(personas, query) {  if (typeof query !== 'string' || query.trim() === '') return personas;
  const needle = query.trim().toLowerCase();
  return personas.filter(persona => [persona.id, persona.displayName, persona.profession, persona.description]
    .some(field => typeof field === 'string' && field.toLowerCase().includes(needle)));
}

/** 团队的中文显示名：displayName → group 描述首句 → plugin id。 */
function teamDisplayName(persona) {
  const displayName = persona.group?.displayName;
  if (typeof displayName === 'string' && displayName !== '') return displayName;
  const description = persona.group?.description;
  if (typeof description === 'string') {
    const first = description.split(/[，。；;,.!！?？\n]/)[0].trim().slice(0, 24);
    if (first !== '') return first;
  }
  return persona.plugin;
}

/** 人设的一行标题。 */
function describe(persona) {
  const extra = [persona.displayName, persona.profession].filter(value => typeof value === 'string' && value !== '');
  return extra.length > 0 ? `${persona.id} — ${extra.join(' · ')}` : persona.id;
}

/** 列表渲染。 */
function summarize(personas) {
  return personas.map((persona) => {
    const description = typeof persona.description === 'string' && persona.description !== ''
      ? `\n   ${persona.description.slice(0, 200)}`
      : '';
    return `- ${describe(persona)}${description}`;
  }).join('\n');
}

/**
 * 外部技能扫描缓存：按 roots key，避免每次子智能体创建都重读上百个 SKILL.md。
 * 带 TTL：会话里新装的技能不必重启 DSH 就能被下一次组装看到。
 */
const EXTERNAL_SKILLS_TTL_MS = 5 * 60_000;
const externalSkillsCache = new Map();
function cachedExternalSkills() {
  const key = process.env.WB_EXTRA_SKILLS_ROOTS ?? 'default';
  const now = Date.now();
  let entry = externalSkillsCache.get(key);
  if (entry === undefined || now - entry.at >= EXTERNAL_SKILLS_TTL_MS) {
    entry = { at: now, skills: scanExternalSkills() };
    externalSkillsCache.set(key, entry);
  }
  return entry.skills;
}

/** 可见技能全集：人设自带优先，两个外部技能根按 name 去重补齐。 */
function skillPool(persona) {
  const own = Array.isArray(persona.skills) ? persona.skills : [];
  const seen = new Set(own.map(skill => skill.name));
  return [...own, ...cachedExternalSkills().filter(skill => !seen.has(skill.name))];
}

/** allow 名单命中的实际技能对象；继承或无匹配时返回空。 */
function selectedSkills(persona) {
  const allow = Array.isArray(persona.allow) && persona.allow.length > 0 ? persona.allow : [];
  if (allow.length === 0) return [];
  const pool = skillPool(persona);
  return allow.map(name => pool.find(skill => skill.name === name)).filter(Boolean);
}

/**
 * 人设的系统提示词文本：正文（promptOverride 优先）+（allow 非空时）技能目录。
 * 输出统一过 sanitizePromptTemplate：宿主 parser 会拒绝的 `{{...}}` 组在此改写，
 * 保证 section 注入不会让整轮提示词组装失败。
 */
export function personaText(persona) {
  const skills = selectedSkills(persona);
  const body = typeof persona.promptOverride === 'string' && persona.promptOverride.trim() !== ''
    ? persona.promptOverride
    : persona.prompt;
  if (skills.length === 0) return sanitizePromptTemplate(Array.isArray(persona.allow)
    ? `${body}\n\n## 可用技能\n此人设没有可用技能。不要尝试加载其他技能。`
    : body);
  const catalog = skills
    .map(skill => `- ${skill.name}: ${skill.description}`)
    .join('\n');
  return sanitizePromptTemplate(`${body}\n\n## 可用技能\n你的技能目录只有下面这些。其他技能对你不可见，不要尝试加载。\n${catalog}\n\n任务需要上述技能之外的技能时，直接说明需求，交给主会话或其他子智能体。`);
}

/**
 * 在 ctx 里按 allow 名单遮蔽技能：注册白名单技能 + 同名 `skill` 工具压掉全局目录。
 * @returns {Function} disposer，撤销全部注册。
 */
function maskSkills(ctx, persona, defineTool) {
  if (!Array.isArray(persona.allow)) {
    const skills = Array.isArray(persona.skills) ? persona.skills : [];
    if (skills.length === 0) return () => {};
    const registry = readOptional(ctx, 'skills');
    if (registry?.register === undefined) {
      ctx.logger?.warn?.(`[dsh-personas] 人设 ${persona.id} 带 ${skills.length} 个自带技能，但 ctx.skills 不可用，技能登记跳过`);
      return () => {};
    }
    const disposers = [];
    for (const skill of skills) {
      const disposer = registry.register({
        name: skill.name,
        description: skill.description,
        content: skill.content,
        path: join(skill.dir, 'SKILL.md'),
        source: 'runtime',
        resourceBase: { kind: 'directory', path: skill.dir },
        invocation: { modelInvocable: true, userInvocable: skill.userInvocable !== false },
      });
      if (typeof disposer === 'function') disposers.push(disposer);
    }
    return () => {
      for (const disposer of disposers.reverse()) {
        try { disposer(); } catch { /* ignore */ }
      }
    };
  }
  const skills = selectedSkills(persona);
  const allow = skills.map(skill => skill.name);
  if (typeof defineTool !== 'function') {
    ctx.logger?.warn?.(`[dsh-personas] 人设 ${persona.id} 带 ${allow.length} 个技能，但 defineTool 不可用，技能遮蔽跳过`);
    return () => {};
  }
  const disposers = [];
  const registry = readOptional(ctx, 'skills');
  if (registry?.register !== undefined) {
    for (const skill of skills) {
      if (!allow.includes(skill.name)) continue;
      const disposer = registry.register({
        name: skill.name,
        description: skill.description,
        content: skill.content,
        path: join(skill.dir, 'SKILL.md'),
        source: 'runtime',
        resourceBase: { kind: 'directory', path: skill.dir },
        invocation: { modelInvocable: true, userInvocable: skill.userInvocable !== false },
      });
      if (typeof disposer === 'function') disposers.push(disposer);
    }
  }
  // 遮蔽全局 skill 工具即压掉全局 catalog（dsh-tool-skill 只在自身工具可见时
  // 发布目录），子智能体只看到 allow 名单。
  const tools = readOptional(ctx, 'tools');
  if (tools?.register !== undefined) {
    disposers.push(tools.register(defineTool({
      name: 'skill',
      description: allow.length > 0
        ? `Load the full instructions for one of this persona's skills. Available: ${allow.join(', ')}.`
        : 'This persona has no available skills.',
      parameters: {
        name: { type: 'string', required: true, ...(allow.length > 0 ? { enum: allow } : {}), description: 'The exact skill name.' },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      async execute(args) {
        if (!allow.includes(args.name)) throw new Error(`skill "${args.name}" is not available to this persona`);
        const skill = skills.find(entry => entry.name === args.name);
        if (skill === undefined) throw new Error(`skill "${args.name}" has no cached body; re-import personas`);
        return skill.content;
      },
    })));
  }
  return () => {
    for (const disposer of disposers.reverse()) {
      try { disposer(); } catch { /* ignore */ }
    }
  };
}

/**
 * 工具白名单诊断：只落安全标量，复用有界 JSON 存储，最多 200 条。
 */
export const TOOL_DIAGNOSTICS_VERSION = '2026-12-12.2';

export function toolDiagnosticsPath(env = process.env) {
  return join(dataDir(env), 'tool-diagnostics.json');
}

const DIAGNOSTIC_FIELDS = [
  'stage', 'agentId', 'source', 'personaId', 'allowCount', 'restrictType',
  'scopeKnown', 'scopeId', 'reason', 'beforeVisible', 'afterVisible', 'leakedNames', 'errorName',
];

export function recordToolDiagnostic(entry, options = {}) {
  try {
    const file = options.file ?? toolDiagnosticsPath(options.env ?? process.env);
    const prior = readOptionalJson(file);
    const rows = (Array.isArray(prior) ? prior : []).slice(-199);
    const row = { ts: Date.now(), version: TOOL_DIAGNOSTICS_VERSION };
    for (const field of DIAGNOSTIC_FIELDS) if (entry?.[field] !== undefined) row[field] = entry[field];
    rows.push(row);
    writeJson(file, rows);
  } catch { /* diagnostics must never break persona injection */ }
}

/** 仅 live Host 落盘；node --test 不污染用户诊断文件。 */
function isLiveHost() {
  return typeof process.versions?.electron === 'string' || typeof process.resourcesPath === 'string';
}

function recordLiveToolDiagnostic(entry) {
  if (isLiveHost()) recordToolDiagnostic(entry);
}

/** 用宿主公开 scopeOf 读 ctx 的 scope；测试可注入同签名 helper。 */
function scopeOfContext(ctx) {
  const scopeOf = globalThis.__DSH_SCOPE_OF__ ?? resolveDshModule('@deepseek-ai/dsh-scope')?.scopeOf;
  return typeof scopeOf === 'function' ? scopeOf(ctx) : undefined;
}

function scopeIdOf(scope) {
  if (typeof scope === 'string' || typeof scope === 'symbol') return String(scope).slice(0, 80);
  if (scope !== null && typeof scope === 'object' && typeof scope.id === 'string') return scope.id.slice(0, 80);
  return null;
}

function viewOf(tools, scope) {
  try {
    return typeof tools?.view === 'function' ? tools.view(scope) : undefined;
  } catch {
    return undefined;
  }
}

function shortAgentId(agent) {
  const id = typeof agent?.session?.header?.id === 'string' ? agent.session.header.id : null;
  return id === null ? null : id.slice(0, 36);
}

/**
 * 人设的工具白名单与默认模型：在 agent ctx 内限制可用工具集，并按人设切换模型。
 * 失败只告警——工具名不在全局可限制集合里不应阻断人设注入。
 * @param {any} ctx - agent ctx（必须带 scope，tools.restrict 需要）。
 * @param {object} persona - 缓存中的人设记录。
 * @param {any} [agent] - 需要切换模型时传入 agent。
 * @returns {Function[]} 撤销器。
 */
export function applyPersonaRules(ctx, persona, agent, options = {}) {
  const record = typeof options.record === 'function'
    ? options.record
    : isLiveHost() ? recordToolDiagnostic : () => {};
  const rawScope = scopeOfContext(ctx);
  const tools = readOptional(ctx, 'tools');
  const allow = persona?.tools;
  const allowCount = Array.isArray(allow) ? allow.length : null;
  const base = {
    agentId: shortAgentId(agent),
    personaId: persona?.id ?? null,
    allowCount,
    restrictType: typeof tools?.restrict,
    scopeKnown: rawScope !== undefined,
    scopeId: scopeIdOf(rawScope),
  };
  const skipReason = !Array.isArray(allow) ? 'no-allow'
    : allow.length === 0 ? 'empty-allow'
      : typeof tools?.restrict !== 'function' ? 'skip-no-restrict' : null;
  record({ ...base, stage: 'rules-entry', reason: skipReason });

  const disposers = [];
  if (skipReason === null) {
    try {
      const before = rawScope !== undefined ? viewOf(tools, rawScope) : undefined;
      const beforeVisible = before?.visible instanceof Map ? before.visible.size : null;
      const restrictable = before?.restrictableNames;
      const effectiveAllow = restrictable instanceof Set ? allow.filter(name => restrictable.has(name)) : allow;
      const disposer = tools.restrict({ allow: effectiveAllow });
      if (typeof disposer === 'function') disposers.push(disposer);
      const after = rawScope !== undefined ? viewOf(tools, rawScope) : undefined;
      const afterVisible = after?.visible instanceof Map ? after.visible.size : null;
      const leakedNames = after?.visible instanceof Map
        ? [...after.visible.keys()].filter(name => !allow.includes(name)).slice(0, 8)
        : [];
      const reason = rawScope === undefined ? 'scope-unknown'
        : beforeVisible === null || afterVisible === null ? 'view-unavailable'
          : leakedNames.length > 0 ? 'unexplained-visible' : 'restrict-called-view-clean';
      record({ ...base, stage: 'rules-result', reason, beforeVisible, afterVisible, leakedNames });
    } catch (error) {
      record({ ...base, stage: 'rules-error', reason: 'restrict-threw', errorName: error?.name ?? 'Error' });
      console.warn(`[dsh-personas] 人设 ${persona.id} 工具白名单未生效：${error.message}`);
    }
  }
  const model = persona.model;
  const managedRoute = agent?.session?.header?.origin === 'subagent'
    && readOptional(ctx, 'subagents')?.[Symbol.for('dsh.subagentModelRouting')] !== undefined;
  if (!managedRoute && agent?.model?.select !== undefined && model !== null && typeof model === 'object'
    && typeof model.provider === 'string' && typeof model.model === 'string') {
    try {
      agent.model.select({ provider: model.provider, model: model.model, reasoningEffort: model.reasoningEffort });
    } catch (error) {
      console.warn(`[dsh-personas] 人设 ${persona.id} 默认模型未生效：${error.message}`);
    }
  }
  return disposers;
}

/**
 * 把人设注入到子智能体 ctx。
 * @param {any} agent - 新建的子智能体。
 * @param {object} persona - 缓存中的人设记录。
 * @param {Function} defineTool - 宿主 defineTool。
 */
export function applyPersona(agent, persona, defineTool) {
  const childCtx = agent.ctx;
  const prompt = readOptional(childCtx, 'systemPrompt');
  if (prompt?.section !== undefined) {
    const order = typeof prompt.getSectionOrder === 'function'
      ? prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 1
      : 1;
    prompt.section({ name: 'personas:persona', order, text: personaText(persona) });
  }
  maskSkills(childCtx, persona, defineTool);
  applyPersonaRules(childCtx, persona, agent);
}

/**
 * 主会话 agent 注册表：session id → 遮蔽控制。
 * 选择变化时由投影事件驱动遮蔽重建，不必等到下一次提示词组装。
 * @type {Map<string, { applyMask: (persona: object|undefined) => void, currentPersona: () => object|undefined, ctx: any }>}
 */
const mainAgents = new Map();

/**
 * 主会话人设注入：section.text 每次组装时读投影，选择变化时撤销旧遮蔽再按
 * 新人设重建。取消选择（personaId null）时清空注入与遮蔽。
 * @param {any} agent - 主会话 agent。
 * @param {Function} defineTool - 宿主 defineTool。
 */
function registerMainPersona(agent, defineTool) {
  const session = agent.session;
  const ctx = agent.ctx;
  const prompt = readOptional(ctx, 'systemPrompt');
  if (prompt?.section === undefined) return;
  // 位置固定：始终排在 deployment:persona-prefix 之后一位，与层数无关。
  const order = typeof prompt.getSectionOrder === 'function'
    ? prompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 1
    : 1;
  let disposers = [];
  let appliedKey;
  const clearMask = () => {
    for (const disposer of disposers.reverse()) {
      try { disposer(); } catch { /* ignore */ }
    }
    disposers = [];
    appliedKey = undefined;
  };
  /** 遮蔽状态键：人设 id + 技能/工具名单 + 默认模型。任一变化都要重建。 */
  const maskKey = (persona) => [
    persona.id,
    JSON.stringify(persona.allow ?? null),
    Array.isArray(persona.tools) ? persona.tools.join(',') : '',
    JSON.stringify(persona.model ?? null),
  ].join('|');
  /** 按当前选择取人设记录；无选择、记录缺失或未入库返回 undefined（候选不注入主会话）。 */
  const currentPersona = () => {
    const personaId = readSelection(session);
    if (typeof personaId !== 'string' || personaId === '') return undefined;
    const persona = loadCache().personas[personaId];
    return persona?.installed === true ? persona : undefined;
  };
  /** 应用（或撤销）人设的技能遮蔽、工具白名单与默认模型。 */
  const applyMask = (persona) => {
    clearMask();
    if (persona === undefined) return;
    disposers = [maskSkills(ctx, persona, defineTool), ...applyPersonaRules(ctx, persona, agent)];
    appliedKey = maskKey(persona);
  };
  const sessionId = session?.header?.id ?? session?.id;
  if (sessionId !== undefined) {
    // 先删再插：Map 的插入顺序就是注册先后，listTools 靠它取「最近注册的主会话」。
    mainAgents.delete(sessionId);
    mainAgents.set(sessionId, { applyMask, currentPersona, ctx });
  }
  prompt.section({
    name: 'personas:main-persona',
    order,
    text: () => {
      const persona = currentPersona();
      if (persona === undefined) {
        clearMask();
        return '';
      }
      // 兜底：选择事件未送达时在这里补一次。正常路径由投影事件驱动，
      // 遮蔽在下一步工具收集之前就位，不会引起工具集抖动。
      if (appliedKey !== maskKey(persona)) applyMask(persona);
      return personaText(persona);
    },
  });
  // resume 场景：选择早于 agent/created，能读到就立即应用。
  const initial = currentPersona();
  if (initial !== undefined) applyMask(initial);
}

/** 读主会话的人设投影；投影不可用时返回 undefined。 */
function readSelection(session) {
  try {
    return selectionHandle?.stateOf?.(session)?.personaId;
  } catch {
    return undefined;
  }
}

/** 读主会话的团队投影；未选团或投影不可用时返回 undefined。 */
function readTeamSelection(session) {
  try {
    return teamHandle?.stateOf?.(session)?.teamId;
  } catch {
    return undefined;
  }
}

/** 持久化会话头：冷会话（不在 ctx.sessions 里）唯一的公开读法。 */
async function statSessionHeader(ctx, id, signal) {
  const persistence = readOptional(ctx, 'sessionPersistence');
  if (typeof persistence?.stat !== 'function') return undefined;
  try {
    const snapshot = await persistence.stat(id, { signal });
    return snapshot?.header ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * 沿 parentSession 上溯到子代理树根会话。
 *
 * 直接父会话可能没有团队投影（嵌套子代理的空投影），必须走到树根再判团队；
 * 中间层可能是冷会话，退回持久化 header 继续上溯。根是否在内存由调用方决定：
 * 团队投影只能折叠内存会话，需要读团队状态的调用方会因此 fail-closed。
 *
 * @returns {Promise<{ok:true, id:string, session?: object} | {ok:false, reason:string}>}
 */
async function resolveRootSession(ctx, session, signal) {
  let header = session?.header;
  if (header === undefined) return { ok: false, reason: '会话不在内存中。' };
  let live = session;
  const seen = new Set();
  for (;;) {
    const id = typeof header?.id === 'string' ? header.id : undefined;
    if (id === undefined) return { ok: false, reason: '会话头缺少 id。' };
    if (seen.has(id)) return { ok: false, reason: `会话祖先链成环（${id}）。` };
    if (seen.size >= 64) return { ok: false, reason: '会话祖先链过深。' };
    seen.add(id);
    const parentId = header.parentSession;
    if (header.origin !== 'subagent' || typeof parentId !== 'string' || parentId === '') {
      return { ok: true, id, session: live };
    }
    const parent = readOptional(ctx, 'sessions')?.get?.(parentId);
    if (parent?.header !== undefined) {
      live = parent;
      header = parent.header;
      continue;
    }
    const stored = await statSessionHeader(ctx, parentId, signal);
    if (stored === undefined) return { ok: false, reason: `父会话 ${parentId} 不可读。` };
    live = undefined;
    header = stored;
  }
}

/**
 * 读会话当前团队：{ok:true, teamId} 或 {ok:false, reason}。
 * 投影句柄缺失/未就绪/状态非法一律不可读——调用方 fail-closed，不得当成「无团」。
 */
async function readTeamState(session) {
  if (session === undefined) return { ok: false, reason: '会话不在内存中。' };
  if (teamHandle === undefined && teamRegistration !== undefined) {
    try {
      await teamRegistration;
    } catch { /* 注册失败按不可用处理 */ }
  }
  const handle = teamHandle;
  if (handle?.stateOf === undefined) return { ok: false, reason: '团队投影不可用。' };
  let state;
  try {
    state = handle.stateOf(session);
  } catch (error) {
    return { ok: false, reason: `团队投影读取失败：${error instanceof Error ? error.message : String(error)}` };
  }
  if (state === null || typeof state !== 'object') return { ok: false, reason: '团队投影状态无效。' };
  if (state.teamId === null) return { ok: true, teamId: null };
  if (typeof state.teamId === 'string' && state.teamId !== '') return { ok: true, teamId: state.teamId };
  return { ok: false, reason: '团队投影状态无效。' };
}

/** 团队快照：成员只算已入库交集，与 personas 工具的过滤口径一致。 */
function teamSnapshot(teamId) {
  let table;
  try {
    table = loadCache().personas;
  } catch (error) {
    return { ok: false, reason: `人设缓存不可读：${error instanceof Error ? error.message : String(error)}` };
  }
  const scope = resolveTeamScope(teamId, { table });
  if (!scope.ok) return { ok: false, reason: scope.reason };
  return { ok: true, teamId, memberIds: scope.memberIds };
}

/**
 * 创建期准入：按子代理树根会话的团队判定人设位置。
 * @returns {Promise<{ok:true, teamId:string|null} | {ok:false, code:string, reason:string}>}
 */
async function teamAdmission(ctx, session, personaId, signal) {
  const root = await resolveRootSession(ctx, session, signal);
  if (!root.ok) {
    return { ok: false, code: TEAM_ERROR_CODES.STATE_UNAVAILABLE, reason: `团队状态不可读：${root.reason}` };
  }
  if (root.session === undefined) {
    return {
      ok: false,
      code: TEAM_ERROR_CODES.STATE_UNAVAILABLE,
      reason: `团队状态不可读：根会话 ${root.id} 不在内存中。`,
    };
  }
  const state = await readTeamState(root.session);
  if (!state.ok) {
    return { ok: false, code: TEAM_ERROR_CODES.STATE_UNAVAILABLE, reason: `团队状态不可读：${state.reason}` };
  }
  if (state.teamId === null) return { ok: true, teamId: null };
  const snapshot = teamSnapshot(state.teamId);
  if (!snapshot.ok) {
    return { ok: false, code: TEAM_ERROR_CODES.STATE_UNAVAILABLE, reason: snapshot.reason };
  }
  try {
    admitTeamMember({
      rootId: root.id,
      childId: typeof session?.header?.id === 'string' ? session.header.id : null,
      teamId: state.teamId,
      personaId: typeof personaId === 'string' && personaId !== '' ? personaId : null,
      teamState: { teamId: state.teamId, memberPersonaIds: snapshot.memberIds },
    });
  } catch (error) {
    if (error instanceof TeamAdmissionError) return { ok: false, code: error.code, reason: error.message };
    throw error;
  }
  return { ok: true, teamId: state.teamId };
}

/** 工具拒绝决策：info 带稳定错误码，供模型与投影区分拒绝原因。 */
function denyDecision(code, reason) {
  return { kind: 'deny', reason, info: { name: 'TeamAdmissionError', code, reason } };
}

/** 派生子智能体的工具：默认名 subagent；tool-subagent 允许自定义名，靠 guidance section 认。 */
function isSpawnTool(exec) {
  if (exec?.name === 'subagent') return true;
  return exec?.definition?.guidance?.section === 'tool:subagent';
}

/** 目标会话的树根：live 优先，冷会话走持久化 header。 */
async function targetRootOf(ctx, id, signal) {
  const live = readOptional(ctx, 'sessions')?.get?.(id);
  if (live?.header !== undefined) return await resolveRootSession(ctx, live, signal);
  const header = await statSessionHeader(ctx, id, signal);
  if (header === undefined) return { ok: false, reason: `目标会话 ${id} 不可读。` };
  return await resolveRootSession(ctx, { header }, signal);
}

/**
 * send_message 目标校验：必须在本子树，且其分配人设是团队成员。
 * 目标名字解析是异步的，因此本函数只能挂 async waterfall，不能进同步 guard。
 * @returns {Promise<null|object>} null=放行，否则 PreToolDecision。
 */
async function sendMessageDecision(ctx, exec, root, snapshot) {
  const name = typeof exec.arguments?.agent === 'string' ? exec.arguments.agent : '';
  if (name === '') return denyDecision(TEAM_ERROR_CODES.TARGET_OUTSIDE, 'send_message 缺少目标 agent。');
  let targetId;
  try {
    targetId = await readOptional(ctx, 'subagents')?.resolveName?.(exec.agent, name, exec.signal);
  } catch (error) {
    return denyDecision(
      TEAM_ERROR_CODES.TARGET_OUTSIDE,
      `目标不在当前子代理树：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (exec.signal?.aborted === true) return { kind: 'cancel' };
  if (typeof targetId !== 'string' || targetId === '') {
    return denyDecision(TEAM_ERROR_CODES.TARGET_OUTSIDE, `目标 "${name}" 不在当前子代理树。`);
  }
  // 发给树根（主会话）不在成员约束内：主会话人设不是团队成员。
  if (targetId === root.id) return null;
  const targetRoot = await targetRootOf(ctx, targetId, exec.signal);
  if (exec.signal?.aborted === true) return { kind: 'cancel' };
  if (targetRoot.ok !== true || targetRoot.id !== root.id) {
    const why = targetRoot.ok === true ? `归属子树 ${targetRoot.id}` : targetRoot.reason;
    return denyDecision(TEAM_ERROR_CODES.TARGET_OUTSIDE, `目标 "${name}" 不在当前子代理树（${why}）。`);
  }
  let personaId;
  try {
    personaId = assignedPersona(targetId);
  } catch {
    personaId = undefined;
  }
  try {
    admitTeamMember({
      rootId: root.id,
      childId: targetId,
      teamId: snapshot.teamId,
      personaId: typeof personaId === 'string' && personaId !== '' ? personaId : null,
      teamState: { teamId: snapshot.teamId, memberPersonaIds: snapshot.memberIds },
    });
  } catch (error) {
    if (error instanceof TeamAdmissionError) return denyDecision(error.code, error.message);
    throw error;
  }
  return null;
}

/**
 * 工具前置准入判定。返回 null 表示交给 waterfall 其余环节（不影响该工具原有语义）。
 * @param {any} ctx - 插件 ctx。
 * @param {Map<string, string[]>} pins - 父会话待用队列，用于预测新子代理的人设。
 * @param {any} exec - 宿主 ToolExecution。
 */
async function teamToolDecision(ctx, pins, exec) {
  const isMessage = exec?.name === 'send_message';
  if (!isMessage && !isSpawnTool(exec)) return null;
  if (exec.signal?.aborted === true) return { kind: 'cancel' };
  const session = exec.agent?.session;
  if (session?.header === undefined) {
    return denyDecision(TEAM_ERROR_CODES.STATE_UNAVAILABLE, '团队状态不可读：调用方会话不在内存中。');
  }
  const root = await resolveRootSession(ctx, session, exec.signal);
  if (exec.signal?.aborted === true) return { kind: 'cancel' };
  if (!root.ok) return denyDecision(TEAM_ERROR_CODES.STATE_UNAVAILABLE, `团队状态不可读：${root.reason}`);
  if (root.session === undefined) {
    return denyDecision(TEAM_ERROR_CODES.STATE_UNAVAILABLE, `团队状态不可读：根会话 ${root.id} 不在内存中。`);
  }
  const state = await readTeamState(root.session);
  if (exec.signal?.aborted === true) return { kind: 'cancel' };
  if (!state.ok) return denyDecision(TEAM_ERROR_CODES.STATE_UNAVAILABLE, `团队状态不可读：${state.reason}`);
  // 无团：不改变任何工具语义，旧会话零影响。
  if (state.teamId === null) return null;
  const snapshot = teamSnapshot(state.teamId);
  if (!snapshot.ok) return denyDecision(TEAM_ERROR_CODES.STATE_UNAVAILABLE, snapshot.reason);
  if (isMessage) return await sendMessageDecision(ctx, exec, root, snapshot);
  try {
    // 队首优先（与创建期领取顺序一致），否则按调用方已分配人设预测；嵌套调用者可能
    // 只有 assignments.json 人设而无选择投影，再退回当前选择。
    const selected = pins.get(session.header.id)?.[0]
      ?? assignedPersona(session.header.id)
      ?? readSelection(session);
    admitTeamMember({
      rootId: root.id,
      childId: null,
      teamId: snapshot.teamId,
      personaId: typeof selected === 'string' && selected !== '' ? selected : null,
      teamState: { teamId: snapshot.teamId, memberPersonaIds: snapshot.memberIds },
    });
  } catch (error) {
    if (error instanceof TeamAdmissionError) return denyDecision(error.code, error.message);
    throw error;
  }
  return null;
}

/**
 * 人设选择投影定义。key 'workbuddyPersona'，折叠 selection plugin record 的
 * whole-value 状态 {personaId}。schemas 缺省用轻量 parse 兜底（测试环境）。
 * @param {{state?: unknown, view?: unknown}} [schemas] - zod schema。
 */
export function createSelectionProjection(schemas = {}) {
  const stateSchema = schemas.state ?? { parse: value => value };
  const viewSchema = schemas.view ?? { parse: value => value };
  let lastPersonaId;
  let lastView;
  return {
    key: 'workbuddyPersona',
    stateVersion: 1,
    stateSchema,
    init: () => ({ personaId: null }),
    apply: (state, event) => {
      if (event?.ignorable !== true || event?.type !== SELECTION_RECORD) return state;
      const data = event.data;
      const personaId = data !== null && typeof data === 'object'
        && (data.personaId === null || typeof data.personaId === 'string')
        ? data.personaId
        : undefined;
      if (personaId === undefined) return state;
      if (Object.is(state.personaId, personaId)) return state;
      return { ...state, personaId };
    },
    wire: {
      viewSchema,
      view: (state) => {
        if (!Object.is(state.personaId, lastPersonaId)) {
          lastPersonaId = state.personaId;
          lastView = { personaId: state.personaId };
        }
        return lastView;
      },
    },
  };
}

/**
 * 专家团选择投影。key 'workbuddyTeam'，折叠 team record 的 whole-value 状态 {teamId}。
 * 旧会话没有该字段时 teamId 为 null，继续走全部人设的旧逻辑。
 * @param {{state?: unknown, view?: unknown}} [schemas] - zod schema。
 */
export function createTeamProjection(schemas = {}) {
  const stateSchema = schemas.state ?? { parse: value => value };
  const viewSchema = schemas.view ?? { parse: value => value };
  let lastTeamId;
  let lastView;
  return {
    key: 'workbuddyTeam',
    stateVersion: 1,
    stateSchema,
    init: () => ({ teamId: null }),
    apply: (state, event) => {
      if (event?.ignorable !== true || event?.type !== TEAM_RECORD) return state;
      const data = event.data;
      const teamId = data !== null && typeof data === 'object'
        && (data.teamId === null || typeof data.teamId === 'string')
        ? data.teamId
        : undefined;
      if (teamId === undefined) return state;
      if (Object.is(state.teamId, teamId)) return state;
      return { ...state, teamId };
    },
    wire: {
      viewSchema,
      view: (state) => {
        if (!Object.is(state.teamId, lastTeamId)) {
          lastTeamId = state.teamId;
          lastView = { teamId: state.teamId };
        }
        return lastView;
      },
    },
  };
}

/** 投影句柄，注册成功后可用。 */
let selectionHandle;
let teamHandle;
/** 团队投影注册 Promise：句柄未就绪时准入要等它，避免把「还没注册」当成「无团」。 */
let teamRegistration;

/** 投影事件订阅的 disposer：dispose 时必须撤销，否则回调继续持有已结束会话。 */
let projectionDisposers = [];
/** 投影注册代次：重复 apply 时旧注册的句柄回调不得覆盖新一次。 */
let projectionGeneration = 0;

/** 注册人设选择投影；sessionProjections 不可用时降级并告警。 */
function registerProjection(ctx) {
  // 同一进程可能多次 apply（测试复用进程）：句柄属于单次会话，先清掉上一次的。
  selectionHandle = undefined;
  teamHandle = undefined;
  teamRegistration = undefined;
  const generation = ++projectionGeneration;
  // 上一次 apply 的订阅不能留：它会继续驱动上一批 agent ctx。
  for (const off of projectionDisposers.reverse()) {
    try { off(); } catch { /* 订阅方已自行撤销 */ }
  }
  projectionDisposers = [];
  // sessionProjections 可能晚于本插件就绪（fiber LOADING 期 get 返 undefined 且
  // 事后不补通知）：用 ctx.inject 声明依赖，服务晚到时自动补注册。
  ctx.inject(['sessionProjections'], (scoped) => {
    const registry = scoped.sessionProjections;
    if (registry?.register === undefined) {
      ctx.logger?.warn('[dsh-personas] sessionProjections 不可用，主会话人设注入停用');
      return;
    }
    const zod = resolveDshModule('zod');
    const schemas = zod
      ? {
        state: zod.object({ personaId: zod.string().nullable() }),
        view: zod.object({ personaId: zod.string().nullable() }),
      }
      : {};
    registry.register(createSelectionProjection(schemas))
      .then((handle) => { if (generation === projectionGeneration) selectionHandle = handle; })
      .catch((error) => {
        ctx.logger?.warn(`[dsh-personas] 投影注册失败: ${error.message}`);
      });
    const teamSchemas = zod
      ? {
        state: zod.object({ teamId: zod.string().nullable() }),
        view: zod.object({ teamId: zod.string().nullable() }),
      }
      : {};
    teamRegistration = registry.register(createTeamProjection(teamSchemas))
      .then((handle) => {
        // 代次守卫：重复 apply 时，旧一次注册的回调不得覆盖新一次的句柄。
        if (generation !== projectionGeneration) return undefined;
        teamHandle = handle;
        return handle;
      })
      .catch((error) => {
        ctx.logger?.warn(`[dsh-personas] 团队投影注册失败: ${error.message}`);
        return undefined;
      });
    // 选择变化事件：立即重建该会话的技能遮蔽，不等下一次提示词组装。
    // 工具集在下一步收集前就稳定下来，避免组装期抖动影响请求缓存前缀。
    if (typeof registry.onChanged === 'function') {
      const off = registry.onChanged((session, key, value) => {
        if (key !== 'workbuddyPersona') return;
        const sessionId = session?.header?.id ?? session?.id;
        const entry = sessionId === undefined ? undefined : mainAgents.get(sessionId);
        if (entry === undefined) return;
        const personaId = value?.personaId;
        const persona = typeof personaId === 'string' && personaId !== ''
          ? loadCache().personas[personaId]
          : undefined;
        // 未入库的人设不注入：选择事件照常送达，但遮蔽按候选处理（清空）。
        entry.applyMask(persona?.installed === true ? persona : undefined);
      });
      // 订阅本身也是资源：保存 disposer，dispose 时撤销。
      if (typeof off === 'function') projectionDisposers.push(off);
    }
  });
}

/** 取宿主服务；isolate 域拿不到时返回 undefined。 */
function readOptional(ctx, key) {
  try {
    return ctx.get(key);
  } catch {
    return undefined;
  }
}

/**
 * 扫描 WorkBuddy 目录与远程市场，返回候选与逐市场状态文案（不落盘）。
 * 工具 import 与 Remote import / userImport 共用这一处：saveCache 是整表替换，
 * 只扫本地会把市场人设抹掉。
 * 闸门在各入口（工具 / Remote 写方法）完成，这里只做扫描。
 * @returns {Promise<{ personas: Array<object>, marketNote: string[] }>}
 */
async function scanCache() {
  const home = workbuddyHome();
  if (!existsSync(home)) throw new Error(`WorkBuddy 目录不存在：${home}`);
  let local = scanWorkBuddy({ home });
  const marketNote = [];
  try {
    const results = await syncAllMarketplaces();
    for (const result of results) {
      marketNote.push(`${result.name}: ${{ fresh: '已更新', cached: '无变化', failed: '失败（跳过）' }[result.status]}`);
    }
    local = mergePersonas(local, scanMarketCache({ readPlugin }));
  } catch (error) {
    // 无网络或市场不可用：降级为仅本地，不阻塞导入。
    marketNote.push(`远程市场失败（跳过）：${error instanceof Error ? error.message : String(error)}`);
  }
  return { personas: local, marketNote };
}

/**
 * 扫描并写缓存。
 * @returns {Promise<{ count: number, kept: number, path: string }>}
 */
async function scanAndSaveCache() {
  const { personas } = await scanCache();
  const result = saveCache(personas);
  return { count: result.count, kept: result.kept.length, path: result.file };
}

function applyInstalled(id, installed) {
  if (!setInstalled(id, installed)) throw new Error(`unknown persona "${id}"`);
  return null;
}

function applyInstalledMany(ids, installed = true) {
  if (!Array.isArray(ids) || ids.length === 0
    || ids.some(id => typeof id !== 'string' || id === '')) {
    throw new Error('setInstalledMany requires a non-empty array of persona ids');
  }
  const result = setInstalledMany(ids, installed === true);
  if (result.ok.length === 0) throw new Error(`no persona updated; unknown: ${result.failed.join(', ')}`);
  return { installed: result.ok, unknown: result.failed };
}

function applyVisibleSkills(id, allow) {
  if (!setAllow(id, allow)) throw new Error(`unknown persona "${id}"`);
  return null;
}

function applyTools(id, tools) {
  if (!setTools(id, tools)) throw new Error(`unknown persona "${id}"`);
  invalidateCache();
  return null;
}

function applyDefaultModel(id, selection) {
  if (!setDefaultModel(id, selection)) throw new Error(`unknown persona "${id}"`);
  invalidateCache();
  return null;
}

/** 提示词写入本体，只做数据写入。 */
function applyPrompt(id, prompt) {
  if (!setPromptOverride(id, prompt)) throw new Error(`unknown persona "${id}"`);
  invalidateCache();
  return null;
}

/**
 * 设置页与工具共用的服务面。保持纯同步/轻量，供 Remote 直接转发。
 */
export class PersonaService {
  /**
   * @param {Map<string, string[]>} pins - 队列状态由 apply 持有，页面只读。
   * @param {{appendSelection?: Function, appendTeam?: Function, ctx?: any}} [hooks] - apply 注入的会话写入钩子。
   */
  constructor(pins, hooks = {}) {
    this.pins = pins;
    this.hooks = hooks;
    this.pluginCtx = hooks.ctx;
    this.typertRemote = Object.freeze({ service: this, serviceKey: 'workbuddyPersonas', namespace: 'workbuddyPersonas' });
  }

  /** 缓存摘要，供列表渲染。 */
  list() {
    const cache = loadCache();
    const table = Object.values(cache.personas);
    return {
      importedAt: cache.importedAt ?? null,
      path: cachePath(),
      installedCount: table.filter(persona => persona.installed === true).length,
      personas: table.map(persona => ({
        id: persona.id,
        name: persona.name,
        plugin: persona.plugin,
        marketplace: persona.marketplace,
        displayName: persona.displayName ?? '',
        profession: persona.profession ?? '',
        categoryId: persona.group?.categoryId ?? '',
        categoryLabel: categoryLabel(persona.group?.categoryId),
        expertType: persona.group?.type ?? 'agent',
        teamName: teamDisplayName(persona),
        description: persona.description ?? '',
        maxTurns: persona.maxTurns ?? null,
        installed: persona.installed === true,
        skillNames: Array.isArray(persona.skills) ? persona.skills.map(skill => skill.name) : [],
        allow: Array.isArray(persona.allow) ? persona.allow : null,
        tools: Array.isArray(persona.tools) && persona.tools.length > 0 ? persona.tools : null,
        model: persona.model !== null && typeof persona.model === 'object' ? persona.model : null,
      })),
    };
  }

  /** 用户管理来源（设置页专用）：重新扫描。 */
  async userImport() {
    const result = await scanAndSaveCache();
    return result;
  }

  /** 用户管理来源（设置页专用）。 */
  userSetInstalled(id, installed) {
    return applyInstalled(id, installed);
  }

  /** 用户管理来源（设置页专用）。 */
  userSetInstalledMany(ids, installed = true) {
    return applyInstalledMany(ids, installed);
  }

  /** 用户管理来源：创建团队，沿用 teams.js 的成员 installed 校验。 */
  userCreateTeam(name, memberPersonaIds = [], id = null) {
    return createTeam({ id: id || undefined, name, memberPersonaIds }, { table: loadCache().personas });
  }

  /** 用户管理来源：更新团队，沿用 teams.js 的版本冲突保护。 */
  userUpdateTeam(id, name, memberPersonaIds, expectedVersion = null) {
    return updateTeam(id, { name, memberPersonaIds }, {
      table: loadCache().personas,
      expectedVersion: expectedVersion === null ? undefined : expectedVersion,
    });
  }

  /** 用户管理来源：删除团队，沿用 teams.js 的版本冲突保护。 */
  userDeleteTeam(id, expectedVersion = null) {
    const deleted = deleteTeam(id, { expectedVersion: expectedVersion === null ? undefined : expectedVersion });
    if (!deleted) throw new Error(`team "${id}" does not exist`);
    return null;
  }

  /**
   * 保存主会话的人设选择：写 plugin record 并 flush 持久化。
   * personaId null 表示取消选择。
   */
  async selectPersona(sessionId, personaId) {
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('selectPersona requires a sessionId');
    if (personaId !== null && (typeof personaId !== 'string' || personaId === '')) {
      throw new Error('personaId must be a string or null');
    }
    if (personaId !== null) {
      const persona = loadCache().personas[personaId];
      if (persona?.installed !== true) throw new Error(`persona "${personaId}" is not installed`);
    }
    const ok = await this.hooks.appendSelection?.(sessionId, { personaId });
    if (ok !== true) throw new Error('会话服务不可用，无法保存人设选择');
    return null;
  }

  /** 团队列表：含可用/不可用成员；配置损坏时抛错。 */
  listTeams() {
    return listTeams({ table: loadCache().personas });
  }

  /**
   * 保存主会话的专家团选择：写 plugin record 并 flush 持久化。
   * teamId null 表示恢复为全部人设。
   */
  async selectTeam(sessionId, teamId) {
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('selectTeam requires a sessionId');
    if (teamId !== null && (typeof teamId !== 'string' || teamId === '')) {
      throw new Error('teamId must be a string or null');
    }
    if (teamId !== null) {
      const scope = resolveTeamScope(teamId, { table: loadCache().personas });
      if (!scope.ok) throw new Error(scope.reason);
    }
    const ok = await this.hooks.appendTeam?.(sessionId, { teamId });
    if (ok !== true) throw new Error('会话服务不可用，无法保存专家团选择');
    return null;
  }

  /** 用户管理来源（设置页专用）。 */
  userSetVisibleSkills(id, allow) {
    return applyVisibleSkills(id, allow);
  }

  /** 单个人设详情：含原文与当前生效提示词（覆写优先）。 */
  getPersona(id) {
    const persona = loadCache().personas[id];
    if (persona === undefined) return null;
    const original = typeof persona.prompt === 'string' ? persona.prompt : '';
    const override = typeof persona.promptOverride === 'string' && persona.promptOverride.trim() !== ''
      ? persona.promptOverride
      : null;
    return {
      id: persona.id,
      displayName: persona.displayName ?? persona.name,
      prompt: original,
      promptOverride: override,
      effective: override ?? original,
      tools: Array.isArray(persona.tools) && persona.tools.length > 0 ? persona.tools : null,
      model: persona.model !== null && typeof persona.model === 'object' ? persona.model : null,
    };
  }

  /** 用户管理来源（设置页专用）。 */
  userSetTools(id, tools) {
    return applyTools(id, tools);
  }

  /** 用户管理来源（设置页专用）。 */
  userSetDefaultModel(id, selection) {
    return applyDefaultModel(id, selection);
  }

  /**
   * 当前 agent 作用域内可见的工具，供抽屉勾选。
   * @param {string[]} [exclude] - 需要忽略的内部工具名。
   */
  listTools() {
    // Remote 没有会话参数，取不到「当前会话」：按注册顺序取最近注册的主会话，
    // 而不是永远取第一个（第一个可能是已结束或被 resume 顶掉的旧会话）。
    const agent = [...mainAgents.values()].at(-1);
    const tools = readOptional(agent?.ctx ?? this.pluginCtx, 'tools');
    if (tools?.definitions === undefined) return { tools: [] };
    const items = tools.definitions()
      .filter(definition => definition.name !== 'run_code')
      .map(definition => ({ name: definition.name, description: typeof definition.description === 'string' ? definition.description : '' }));
    return { tools: items };
  }

  /** 用户管理来源（设置页专用）。 */
  userSetPrompt(id, prompt) {
    return applyPrompt(id, prompt);
  }

  /**
   * 可见技能全集：人设自带 + 两个外部技能根，供抽屉按来源分组展示。
   * @param {string|null} id - 人设 id；非空时把该人设自带技能也并入。
   */
  listSkills(id = null) {
    const own = id === null ? [] : (loadCache().personas[id]?.skills ?? []);
    const seen = new Set(own.map(skill => skill.name));
    const skills = [
      ...own.map(skill => ({ name: skill.name, description: skill.description ?? '', source: 'persona', category: '' })),
      ...cachedExternalSkills()
        .filter(skill => !seen.has(skill.name))
        .map(skill => ({ name: skill.name, description: skill.description, source: skill.source, category: skill.category })),
    ];
    return { skills };
  }

  /**
   * 顶栏只读展示用：查一个会话当前的人设。
   * 子会话查分配表，主会话由客户端投影提供 id，这里只负责补名字。
   * @param {string} sessionId
   * @param {string|null} [personaId] - 已知 id（主会话投影）时直接解析。
   */
  sessionPersona(sessionId, personaId = null) {
    if (typeof sessionId !== 'string' || sessionId === '') throw new Error('sessionPersona requires a sessionId');
    const id = typeof personaId === 'string' && personaId !== '' ? personaId : assignedPersona(sessionId);
    if (typeof id !== 'string' || id === '') return { personaId: null, label: '', origin: null };
    const persona = loadCache().personas[id];
    return {
      personaId: id,
      label: persona === undefined ? id : (persona.displayName || persona.name || id),
      origin: assignedPersona(sessionId) === id ? 'subagent' : 'main',
    };
  }
}

/** 注册 Typert Remote 描述符（页面经 ctx.remote 调用）。 */
function registerRemote(ctx) {
  let registered = false;
  let timer;

  function registerOnce(typert) {
    if (registered || typeof typert?.register !== 'function') return;
    registered = true;
    try {
      typert.register({
        package: remote.package,
        face: 'host',
        schemas: [],
        model: { services: [], events: [], objects: [] },
        invocations: remote.descriptors,
      });
      clearInterval(timer);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 同一 face 重复注册会让宿主进程 exit 1：它不算「还没注册」，要按 error 级别留痕
      // 并终止轮询，否则每 500ms 重试一次、把失败刷成静默。
      if (message.includes('already registered')) {
        clearInterval(timer);
        ctx.logger?.error?.(`[dsh-personas] Typert face 已被注册，停止重试: ${message}`);
        return;
      }
      registered = false;
      ctx.logger?.warn(`[dsh-personas] Typert registration failed: ${message}`);
    }
  }

  function readTypert(context) {
    try {
      return context.get('typert');
    } catch {
      return undefined;
    }
  }

  try {
    ctx.inject(['typert'], (scoped) => {
      try {
        registerOnce(scoped.typert);
      } catch {
        registerOnce(readTypert(scoped));
      }
    });
  } catch {
    // 下面的可选查找也能跨 Cordis isolate 边界。
  }
  if (!registered) registerOnce(readTypert(ctx));
  if (!registered) {
    ctx.effect(() => {
      let attempts = 0;
      timer = setInterval(() => {
        registerOnce(readTypert(ctx));
        if (++attempts === 20) clearInterval(timer);
      }, 500);
      timer.unref?.();
      return () => clearInterval(timer);
    }, 'personas: wait for Typert');
  }
}
