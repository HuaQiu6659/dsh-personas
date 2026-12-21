/**
 * dsh-personas 自检。
 * 运行：cd D:\WorkSpaces\dsh-plugins\dsh-personas && node --test --test-isolation=none test/*.test.mjs
 * 不依赖宿主：用 globalThis.__DSH_TOOLS_STUB__ 注入假 defineTool 与假 ctx。
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after } from 'node:test';

import { PersonaService, SELECTION_RECORD, TEAM_RECORD, TOOL_DIAGNOSTICS_VERSION, apply, applyPersona, applyPersonaRules, createSelectionProjection, createTeamProjection, personaText, recordToolDiagnostic, toolDiagnosticsPath } from '../src/host/index.js';
import { routeFor, guessRoute, ROUTES } from '../src/host/model-routing.js';
import { remoteMarketplaces, scanMarketCache, syncMarketplace } from '../src/host/market.js';
import { remote } from '../src/remote.js';
import { backupCache, categoryLabel, assignPersona, assignedPersona, dataDir, dshHome, externalSkillRoots, findPersona, invalidateCache, loadCache, parseFrontmatter, readPlugin, saveCache, scanExternalSkills, scanWorkBuddy, setAllow, setDefaultModel, setInstalled, setInstalledMany, setTools, workbuddyHome, writeJson } from '../src/host/workbuddy.js';
import { createTeam } from '../src/host/teams.js';

/** 测试全程隔离到临时 DSH_HOME，禁止依赖真实用户目录。 */
const TEST_DSH_HOME = mkdtempSync(join(tmpdir(), 'personas-test-home-'));
const ORIGINAL_DSH_HOME = process.env.DSH_HOME;
process.env.DSH_HOME = TEST_DSH_HOME;
after(() => {
  if (ORIGINAL_DSH_HOME === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = ORIGINAL_DSH_HOME;
  rmSync(TEST_DSH_HOME, { recursive: true, force: true });
});

/** 造一个最小 WorkBuddy 插件目录。 */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'wbp-'));
  const plugin = join(root, 'plugins', 'marketplaces', 'my-experts', 'plugins', 'demo-team');
  mkdirSync(join(plugin, '.codebuddy-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'agents'), { recursive: true });
  mkdirSync(join(plugin, 'skills', 'demo-skill'), { recursive: true });
  writeFileSync(join(plugin, '.codebuddy-plugin', 'plugin.json'), JSON.stringify({
    name: 'demo-team',
    expertType: 'team',
    displayName: { en: 'Demo Team', zh: '演示专家团' },
    description: 'demo',
    agents: ['./agents/lead.md', './agents/member.md'],
    skills: ['./skills/demo-skill'],
  }));
  writeFileSync(join(plugin, 'agents', 'lead.md'), [
    '---',
    'name: lead',
    'description: "Team lead"',
    'displayName:',
    '  en: "Lead"',
    '  zh: "队长"',
    'profession:',
    '  en: "Lead"',
    '  zh: "队长"',
    'maxTurns: 180',
    '---',
    '',
    '# 队长',
    '',
    '你是演示专家团的队长。',
  ].join('\n'));
  writeFileSync(join(plugin, 'agents', 'member.md'), '---\nname: member\ndescription: "Member"\n---\n\n# 成员\n\n你是成员。\n');
  writeFileSync(join(plugin, 'skills', 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\ndescription: "Demo skill"\n---\n\nSkill body.\n');
  return { root, plugin };
}

test('parseFrontmatter 解析一层映射与引号', () => {
  const { data, body } = parseFrontmatter('---\nname: x\ndisplayName:\n  zh: "名字"\nmaxTurns: 60\n---\n\n# 标题\n正文\n');
  assert.equal(data.name, 'x');
  assert.equal(data.displayName.zh, '名字');
  assert.equal(data.maxTurns, '60');
  assert.equal(body, '# 标题\n正文');
});

test('readPlugin 把一个团队包展开为多个人设，并带上技能', () => {
  const { plugin } = fixture();
  const personas = readPlugin(plugin, 'my-experts');
  assert.equal(personas.length, 2);
  const lead = personas.find(p => p.id === 'demo-team/lead');
  assert.equal(lead.displayName, '队长');
  assert.equal(lead.maxTurns, 180);
  assert.deepEqual(lead.allow, ['demo-skill']);
  assert.equal(lead.skills[0].content, 'Skill body.');
  assert.match(lead.prompt, /演示专家团的队长/);
});

test('scanWorkBuddy 去重并按 id 排序', () => {
  const { root } = fixture();
  const personas = scanWorkBuddy({ home: root, custom: join(root, 'custom-root') });
  assert.deepEqual(personas.map(p => p.id), ['demo-team/lead', 'demo-team/member']);
});

test('扫描：custom 目录的人设也收录，marketplace 记为 custom', () => {
  const { root } = fixture();
  const custom = join(root, 'custom-root', 'my-agent');
  mkdirSync(join(custom, '.codebuddy-plugin'), { recursive: true });
  mkdirSync(join(custom, 'agents'), { recursive: true });
  writeFileSync(join(custom, '.codebuddy-plugin', 'plugin.json'), JSON.stringify({
    name: 'my-agent', expertType: 'agent', agents: ['./agents/solo.md'],
  }));
  writeFileSync(join(custom, 'agents', 'solo.md'), [
    '---', 'name: solo', 'description: "Solo custom persona"', 'maxTurns: 30', '---', '',
    '# 独行侠', '', '正文足够长以通过最短长度校验，这里补充一些说明文字占位。',
  ].join('\n'));

  const personas = scanWorkBuddy({ home: root, custom: join(root, 'custom-root') });
  const solo = personas.find(persona => persona.id === 'my-agent/solo');
  assert.ok(solo, 'custom 目录人设应被收录');
  assert.equal(solo.marketplace, 'custom');
  assert.equal(solo.name, 'solo');
});

test('缓存往返：导入后按前缀查找，allow 覆盖不丢', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  const personas = scanWorkBuddy({ home: root, custom: join(root, 'custom-root') });
  saveCache(personas, { file });
  const cache = loadCache({ file });
  assert.equal(Object.keys(cache.personas).length, 2);

  assert.equal(setAllow('demo-team/lead', ['only-this'], { file }), true);
  setInstalled('demo-team/lead', true, { file });
  saveCache(personas, { file });
  const after = loadCache({ file }).personas['demo-team/lead'];
  assert.deepEqual(after.allow, ['only-this']);
  assert.equal(after.installed, true);
  assert.equal(loadCache({ file }).personas['demo-team/member'].installed, undefined);

  setInstalled('demo-team/lead', false, { file });
  assert.equal(loadCache({ file }).personas['demo-team/lead'].installed, false);

  const found = findPersona(loadCache({ file }).personas, 'demo-team/le');
  assert.equal(found.ok, true);
  assert.equal(found.persona.id, 'demo-team/lead');
  assert.equal(findPersona(loadCache({ file }).personas, 'demo-team').ok, false);
});

test('applyPersona 注入 prompt section，带技能时注册过滤 skill 工具', async () => {
  const sections = [];
  const registered = [];
  const tools = [];
  const ctx = {
    get: key => key === 'systemPrompt'
      ? { section: s => sections.push(s), getSectionOrder: () => 10200 }
      : key === 'skills'
        ? { register: s => registered.push(s) }
        : key === 'tools'
          ? { register: t => tools.push(t) }
          : undefined,
  };
  const defineTool = definition => definition;
  const persona = {
    id: 'demo-team/lead',
    prompt: '你是队长。',
    allow: ['demo-skill'],
    skills: [{ name: 'demo-skill', description: 'Demo skill', content: 'Skill body.', dir: 'C:/demo/skills/demo-skill', userInvocable: true }],
  };
  applyPersona({ ctx }, persona, defineTool);

  assert.equal(sections.length, 1);
  assert.equal(sections[0].name, 'personas:persona');
  assert.equal(sections[0].order, 10201);
  assert.match(sections[0].text, /你是队长。/);
  assert.match(sections[0].text, /可用技能/);

  assert.equal(registered.length, 1);
  assert.equal(registered[0].name, 'demo-skill');

  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'skill');
  assert.deepEqual(tools[0].parameters.name.enum, ['demo-skill']);
  assert.equal(await tools[0].execute({ name: 'demo-skill' }), 'Skill body.');
  await assert.rejects(() => tools[0].execute({ name: 'other' }), /not available/);
});

test('applyPersona 继承技能的人设注册自带技能但不遮蔽全局 skill 工具', () => {
  const tools = [];
  const registered = [];
  const ctx = {
    get: key => key === 'systemPrompt'
      ? { section: () => {}, getSectionOrder: () => 0 }
      : key === 'skills'
        ? { register: skill => { registered.push(skill); } }
        : key === 'tools'
          ? { register: t => tools.push(t) }
          : undefined,
  };
  const own = { name: 'own-skill', description: 'Own description', content: 'OWN_SKILL_BODY', dir: 'C:/own/skills/own-skill' };
  applyPersona({ ctx }, { id: 'test/own', prompt: 'x', allow: null, skills: [own] }, d => d);
  assert.deepEqual(registered.map(({ name, description, content, source }) => ({ name, description, content, source })), [
    { name: 'own-skill', description: 'Own description', content: 'OWN_SKILL_BODY', source: 'runtime' },
  ]);
  assert.equal(tools.length, 0);
});

test('技能状态从保存、DTO、重扫到注入保持一致：23/4/null/[]', async () => {
  const root = mkdtempSync(join(tmpdir(), 'persona-skills-'));
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  try {
    const personas = [23, 4, null, 0].map(count => {
      const skills = Array.from({ length: count ?? 0 }, (_, i) => ({
        name: `skill-${i}`, description: `Skill ${i}`, content: `body-${i}`, dir: root,
      }));
      return { id: `test/${count}`, name: String(count), prompt: 'persona', skills,
        allow: count === null ? null : skills.map(s => s.name) };
    });
    saveCache(personas);
    const service = new PersonaService(new Map());
    service.userSetVisibleSkills('test/23', []);
    assert.deepEqual(service.list().personas.find(p => p.id === 'test/23').allow, []);
    service.userSetVisibleSkills('test/23', personas[0].allow);
    service.userSetVisibleSkills('test/4', null);
    saveCache(personas);
    assert.equal(service.list().personas.find(p => p.id === 'test/4').allow, null, '重扫保留明确继承');
    service.userSetVisibleSkills('test/4', personas[1].allow);
    for (const persona of personas) {
      const dto = service.list().personas.find(p => p.id === persona.id);
      assert.deepEqual(dto.allow, persona.allow);
      assert.deepEqual(dto.skillNames, persona.skills.map(s => s.name));
      const tools = [], registered = [];
      const ctx = { get: key => key === 'systemPrompt' ? { section: () => {} }
        : key === 'skills' ? { register: s => registered.push(s) }
        : key === 'tools' ? { register: t => tools.push(t) } : undefined };
      applyPersona({ ctx }, loadCache().personas[persona.id], d => d);
      assert.deepEqual(registered.map(s => s.name), persona.allow ?? []);
      assert.equal(tools.length, persona.allow === null ? 0 : 1);
      if (tools.length) await assert.rejects(() => tools[0].execute({ name: 'host-only' }), /not available/);
    }
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    invalidateCache();
    rmSync(root, { recursive: true, force: true });
  }
});

test('setInstalledMany 批量入库，未知 id 返回 failed', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  saveCache(scanWorkBuddy({ home: root }), { file });
  const result = setInstalledMany(['demo-team/lead', 'demo-team/member', 'no-such'], true, { file });
  assert.deepEqual(result.ok, ['demo-team/lead', 'demo-team/member']);
  assert.deepEqual(result.failed, ['no-such']);
  const cache = loadCache({ file });
  assert.equal(cache.personas['demo-team/lead'].installed, true);
  assert.equal(cache.personas['demo-team/member'].installed, true);
  const again = setInstalledMany(['no-such'], true, { file });
  assert.deepEqual(again.ok, []);
  assert.deepEqual(again.failed, ['no-such']);
});

test('categoryLabel 中文映射与未分类回退', () => {
  assert.equal(categoryLabel('02-Engineering'), '技术工程');
  assert.equal(categoryLabel('17-CampusGuide'), '高校新生攻略');
  assert.equal(categoryLabel(''), '未分类');
  assert.equal(categoryLabel(undefined), '未分类');
  assert.equal(categoryLabel('99-Unknown'), '99-Unknown');
});

test('createSelectionProjection 折叠 selection 记录：选择/取消/再选', () => {
  const def = createSelectionProjection();
  assert.equal(def.key, 'workbuddyPersona');
  let state = def.init();
  assert.deepEqual(state, { personaId: null });
  const record = personaId => ({ ignorable: true, type: SELECTION_RECORD, data: { personaId } });

  state = def.apply(state, record('demo-team/lead'));
  assert.deepEqual(state, { personaId: 'demo-team/lead' });

  // 非本插件记录、缺 data 字段：状态不变且返回同一引用
  const before = state;
  assert.ok(Object.is(def.apply(state, { ignorable: true, type: 'plugin:other/x', data: {} }), before));
  assert.ok(Object.is(def.apply(state, { ignorable: true, type: SELECTION_RECORD, data: {} }), before));
  assert.ok(Object.is(def.apply(state, { ignorable: true, type: SELECTION_RECORD, data: { personaId: 42 } }), before));
  assert.ok(Object.is(def.apply(state, { type: SELECTION_RECORD, data: { personaId: 'x' } }), before));

  // 取消选择 → null；重复值不产生新引用（whole-value 抑制）
  state = def.apply(state, record(null));
  assert.deepEqual(state, { personaId: null });
  assert.ok(Object.is(def.apply(state, record(null)), state));
  const viewA = def.wire.view(state);
  assert.ok(Object.is(def.wire.view(state), viewA), 'view 应复用引用抑制发布');
  state = def.apply(state, record('demo-team/member'));
  assert.deepEqual(state, { personaId: 'demo-team/member' });
  assert.deepEqual(def.wire.view(state), { personaId: 'demo-team/member' });
});

test('selectPersona 校验未入库并写选择记录', async (t) => {
  const { root } = fixture();
  const file = join(root, 'personas', 'index.json'); // 与默认 cachePath(DSH_HOME) 一致
  mkdirSync(dirname(file), { recursive: true });
  saveCache(scanWorkBuddy({ home: root }), { file });
  setInstalledMany(['demo-team/lead'], true, { file });
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  const records = [];
  const service = new PersonaService(new Map(), {
    async appendSelection(sessionId, data) {
      records.push({ sessionId, data });
      return true;
    },
  });

  await service.selectPersona('session-1', 'demo-team/lead');
  assert.deepEqual(records, [{ sessionId: 'session-1', data: { personaId: 'demo-team/lead' } }]);
  await service.selectPersona('session-1', null);
  assert.deepEqual(records[1], { sessionId: 'session-1', data: { personaId: null } });

  await assert.rejects(() => service.selectPersona('session-1', 'demo-team/member'), /not installed/);
  await assert.rejects(() => service.selectPersona('session-1', 'no-such'), /not installed/);
  await assert.rejects(() => service.selectPersona('', 'demo-team/lead'), /sessionId/);
  await assert.rejects(() => service.selectPersona('session-1', ''), /personaId/);

  const failing = new PersonaService(new Map(), { appendSelection: async () => false });
  await assert.rejects(() => failing.selectPersona('session-1', 'demo-team/lead'), /会话服务不可用/);
  process.env.DSH_HOME = savedHome;
});

test('list() 附 categoryId 与中文 categoryLabel', (t) => {
  const { root } = fixture();
  const file = join(root, 'personas', 'index.json'); // 与默认 cachePath(DSH_HOME) 一致
  mkdirSync(dirname(file), { recursive: true });
  saveCache(scanWorkBuddy({ home: root }), { file });
  const savedHome2 = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  const service = new PersonaService(new Map());
  const listed = service.list();
  const lead = listed.personas.find(p => p.id === 'demo-team/lead');
  assert.ok(lead, 'list 应包含 fixture 人设');
  assert.equal(typeof lead.categoryId, 'string');
  assert.equal(lead.categoryLabel, '未分类'); // fixture 无 categoryId
  // categoryLabel 逻辑已在独立用例验证，这里只验证 list 字段存在
  assert.ok('categoryLabel' in listed.personas[0]);
  assert.equal(lead.expertType, 'team'); // fixture plugin.json expertType=team
  assert.equal(typeof lead.teamName, 'string');
  setInstalledMany(['demo-team/lead'], true, { file });
  assert.equal(service.list().installedCount, 1);
  // 批量出库：服务层第二参数 false，整团一次写盘
  service.userSetInstalledMany(['demo-team/lead', 'demo-team/member'], false);
  assert.equal(service.list().installedCount, 0);
  assert.equal(service.removePersona, undefined, '删除功能应已移除');
  process.env.DSH_HOME = savedHome2;
});

test('list() 团队名中文兜底：displayName 空串时用 group 描述首句', (t) => {
  const { root } = fixture();
  const file = join(root, 'personas', 'index.json');
  mkdirSync(dirname(file), { recursive: true });
  saveCache([{
    id: 'a-share/lead',
    plugin: 'a-share-analysis',
    displayName: '中文名',
    profession: '',
    prompt: 'x',
    skills: [],
    allow: null,
    group: { type: 'team', displayName: '', description: '股票分析技能集，覆盖宏观研究', categoryId: 'finance' },
  }], { file });
  const savedHome3 = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  try {
    const listed = new PersonaService(new Map()).list();
    const lead = listed.personas.find(p => p.id === 'a-share/lead');
    assert.ok(lead, 'list 应包含构造的人设');
    assert.equal(lead.teamName, '股票分析技能集'); // 中文描述首句，非英文 plugin id
  } finally {
    if (savedHome3 === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome3;
  }
});

test('agent/created 主会话所有来源（含 resume）都挂 main-persona section', () => {
  const { root } = fixture();
  const file = join(root, 'personas', 'index.json');
  mkdirSync(dirname(file), { recursive: true });
  saveCache(scanWorkBuddy({ home: root }), { file });
  const savedHome4 = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  const handlers = new Map();
  const sections = [];
  const mainSections = [];
  const makeAgentCtx = () => ({
    get: key => key === 'systemPrompt'
      ? { section: s => sections.push(s), getSectionOrder: () => 0 }
      : key === 'tools' ? { register: () => () => {} } : undefined,
  });
  const ctx = {
    on: (event, handler) => { (handlers.get(event) ?? handlers.set(event, []).get(event)).push(handler); },
    provide: () => {},
    get: () => undefined,
    effect: fn => fn(),
    inject: (names, fn) => fn({ get: () => undefined }),
    tools: { register: () => () => {} },
    logger: { warn: () => {} },
  };
  apply(ctx);
  for (const source of ['startup', 'resume', 'clear', 'compact']) {
    const agent = {
      session: { header: { id: `s-${source}`, origin: 'user', source } },
      ctx: makeAgentCtx(),
    };
    for (const handler of handlers.get('agent/created') ?? []) handler({ agent });
    // agent.ctx 的 section 注册进 sections；每个来源都应挂 main-persona
    const names = sections.map(s => s.name);
    assert.ok(names.includes('personas:main-persona'), `source=${source} 应挂 main-persona section`);
    mainSections.push(sections.pop());
  }
  // section.text 无选择时返回空串（投影未注册 → readSelection undefined）
  assert.equal(mainSections[0].text(), '');
  if (savedHome4 === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome4;
});

/** 造带投影的主会话环境：可切换 personaId，记录技能/工具注册次数。 */
function mainHarness(root) {
  const handlers = new Map();
  const sections = [];
  let skillsRegistered = 0;
  let toolsRegistered = 0;
  let skillDisposals = 0;
  let toolDisposals = 0;
  let scopedTool;
  const listeners = [];
  let personaId = null;
  let teamId = null;
  let personasTool;
  const session = { header: { id: 'main-1', source: 'startup' } };
  const agentCtx = {
    get: key => key === 'systemPrompt'
      ? { section: s => sections.push(s), getSectionOrder: () => 0 }
      : key === 'skills'
        ? { register: () => { skillsRegistered += 1; return () => { skillDisposals += 1; }; } }
        : key === 'tools'
          ? { register: tool => { scopedTool = tool; toolsRegistered += 1; return () => { toolDisposals += 1; }; } }
          : undefined,
  };
  const registry = {
    register: (def) => ({ then(cb) {
      cb({ stateOf: () => def?.key === 'workbuddyTeam' ? { teamId } : { personaId } });
      return this;
    }, catch() { return this; } }),
    onChanged: listener => { listeners.push(listener); return () => {}; },
  };
  let provided;
  const ctx = {
    on: (event, handler) => { (handlers.get(event) ?? handlers.set(event, []).get(event)).push(handler); },
    provide: (name, instance) => { if (name === 'workbuddyPersonas') provided = instance },
    get: name => name === 'sessions' ? { get: id => id === session.header.id ? session : undefined }
      : undefined,
    effect: fn => fn(),
    inject: (names, fn) => fn({ sessionProjections: registry, get: () => undefined }),
    tools: { register: tool => { personasTool = tool; return () => {}; } },
    logger: { warn: () => {} },
  };
  apply(ctx);
  for (const handler of handlers.get('agent/created') ?? []) handler({ agent: { session, ctx: agentCtx } });
  const section = sections.find(s => s.name === 'personas:main-persona');
  return {
    section,
    personasTool,
    session,
    scopedTool: () => scopedTool,
    counts: () => ({ skillsRegistered, toolsRegistered, skillDisposals, toolDisposals }),
    /** 模拟宿主投影提交：改状态并广播 wire view 变化。 */
    select(next) {
      personaId = next;
      for (const listener of listeners) listener(session, 'workbuddyPersona', { personaId: next }, 1);
    },
    selectTeam(next) {
      teamId = next;
      for (const listener of listeners) listener(session, 'workbuddyTeam', { teamId: next }, 1);
    },
  };
}

test('技能 null↔[] 重建主会话遮蔽，RPC 与排队反馈保持一致', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedTool = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead'], true);
    const parse = remote.descriptors.find(d => d.method === 'userSetVisibleSkills').parameters[1].codec.create().parse;
    for (const value of [null, [], ['demo-skill']]) assert.deepEqual(parse(value), value);
    for (const value of [undefined, '', {}, [1]]) {
      assert.throws(() => parse(value), /人设操作参数无效/);
      assert.throws(() => setAllow('demo-team/lead', value), /allow must be null or an array/);
    }
    const service = new PersonaService(new Map());
    service.userSetVisibleSkills('demo-team/lead', null);
    const harness = mainHarness(root);
    harness.select('demo-team/lead');
    // 未配置（allow 为 null）：只登记包自带的 1 个技能，不注册遮蔽用的 skill 工具，全局目录保持可见
    assert.deepEqual(harness.counts(), { skillsRegistered: 1, toolsRegistered: 0, skillDisposals: 0, toolDisposals: 0 });
    const use = () => harness.personasTool.execute({ action: 'use', personas: ['demo-team/lead'] }, { agent: { session: { header: { id: 'main-1' } } } });
    assert.match(await use(), /可见技能：继承父会话/);

    service.userSetVisibleSkills('demo-team/lead', []);
    assert.match(harness.section.text(), /没有可用技能/);
    assert.deepEqual(harness.counts(), { skillsRegistered: 1, toolsRegistered: 1, skillDisposals: 1, toolDisposals: 0 });
    assert.equal(harness.scopedTool().parameters.name.enum, undefined);
    await assert.rejects(() => harness.scopedTool().execute({ name: 'demo-skill' }), /not available/);
    assert.match(await use(), /可见技能 0 个/);

    service.userSetVisibleSkills('demo-team/lead', null);
    assert.doesNotMatch(harness.section.text(), /可用技能/);
    assert.deepEqual(harness.counts(), { skillsRegistered: 2, toolsRegistered: 1, skillDisposals: 1, toolDisposals: 1 });
    assert.match(await use(), /可见技能：继承父会话/);
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    if (savedTool === undefined) delete globalThis.__DSH_TOOLS_STUB__;
    else globalThis.__DSH_TOOLS_STUB__ = savedTool;
    invalidateCache();
    rmSync(root, { recursive: true, force: true });
  }
});

test('主会话稳定选择期：section 位置固定、文本恒同、不重复注册遮蔽', () => {
  const { root } = fixture();
  const file = join(root, 'personas', 'index.json');
  mkdirSync(dirname(file), { recursive: true });
  saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }), { file });
  setInstalledMany(['demo-team/lead'], true, { file });
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  const harness = mainHarness(root);

  // 位置固定：order = DEPLOYMENT_PERSONA_PREFIX(0) + 1
  assert.equal(harness.section.order, 1);
  assert.equal(harness.section.text(), '', '未选择时不注入');

  harness.select('demo-team/lead');
  const first = harness.section.text();
  assert.match(first, /演示专家团的队长/);
  assert.match(first, /可用技能/);
  const afterSelect = harness.counts();
  assert.equal(afterSelect.skillsRegistered, 1, '选择事件应已建好遮蔽');
  assert.equal(afterSelect.toolsRegistered, 1);

  // 连续多步组装：文本逐字相同，且不产生任何新的注册/撤销
  for (let step = 0; step < 5; step += 1) {
    assert.equal(harness.section.text(), first, `第 ${step} 步文本应与首步完全一致`);
  }
  assert.deepEqual(harness.counts(), afterSelect, '稳定期不得抖动工具集');

  // 取消选择：清空注入并撤销遮蔽
  harness.select(null);
  assert.equal(harness.section.text(), '');
  assert.equal(harness.counts().skillDisposals, 1);
  assert.equal(harness.counts().toolDisposals, 1);
  process.env.DSH_HOME = savedHome;
});

test('切换人设只重建一次遮蔽，文本随之变化一次', () => {
  const { root } = fixture();
  const file = join(root, 'personas', 'index.json');
  mkdirSync(dirname(file), { recursive: true });
  saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }), { file });
  setInstalledMany(['demo-team/lead', 'demo-team/member'], true, { file });
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  const harness = mainHarness(root);

  harness.select('demo-team/lead');
  const leadText = harness.section.text();
  harness.select('demo-team/member');
  const memberText = harness.section.text();
  assert.notEqual(memberText, leadText);
  assert.match(memberText, /你是成员/);
  assert.equal(harness.counts().skillsRegistered, 2, '两次选择各建一次');
  assert.equal(harness.counts().skillDisposals, 1, '旧遮蔽撤销一次');
  // 团队技能对全体成员可见：切换后重建同名 skill 工具，总数为 2
  assert.equal(harness.counts().toolsRegistered, 2);
  assert.equal(harness.counts().toolDisposals, 1);
  for (let step = 0; step < 3; step += 1) assert.equal(harness.section.text(), memberText);
  assert.equal(harness.counts().skillsRegistered, 2);
  process.env.DSH_HOME = savedHome;
});

test('loadCache 记忆化：文件未变复用解析结果，变更后重新读盘', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  const personas = scanWorkBuddy({ home: root, custom: join(root, 'custom-root') });
  saveCache(personas, { file });

  const a = loadCache({ file });
  const b = loadCache({ file });
  assert.ok(Object.is(a, b), '文件未变时应返回同一对象（不重复解析）');

  // 写入路径显式失效
  setInstalled('demo-team/lead', true, { file });
  const c = loadCache({ file });
  assert.ok(!Object.is(a, c));
  assert.equal(c.personas['demo-team/lead'].installed, true);

  // 外部改动（mtime/size 变化）也能被发现
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  raw.personas['demo-team/member'].installed = true;
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  invalidateCache(file);
  assert.equal(loadCache({ file }).personas['demo-team/member'].installed, true);

  // 文件删除后回到空表，不留陈旧记忆
  rmSync(file);
  assert.deepEqual(loadCache({ file }).personas, {});
});

test('sessionPersona：主会话按传入 id、子会话查分配表、未知 id 回退 id', () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = join(root, 'dsh-home');
  saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
  const service = new PersonaService(new Map(), {});

  assert.deepEqual(service.sessionPersona('main-1'), { personaId: null, label: '', origin: null });
  const main = service.sessionPersona('main-1', 'demo-team/lead');
  assert.equal(main.personaId, 'demo-team/lead');
  assert.equal(main.label, '队长');
  assert.equal(main.origin, 'main');

  assignPersona('child-1', 'demo-team/member');
  const child = service.sessionPersona('child-1');
  assert.equal(child.personaId, 'demo-team/member');
  assert.equal(child.origin, 'subagent');

  assert.equal(service.sessionPersona('x', 'ghost/id').label, 'ghost/id');
  assert.throws(() => service.sessionPersona(''), /requires a sessionId/);
  process.env.DSH_HOME = savedHome;
});

test('子智能体无队列时继承父会话当前人设并写入分配表', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = join(root, 'dsh-home');
  saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
  setInstalledMany(['demo-team/lead'], true); // 未入库的人设不注入，继承测试要入库

  const handlers = new Map();
  const sections = [];
  const parentSession = { header: { id: 'parent-1' } };
  let selected = 'demo-team/lead';
  const ctx = {
    on: (event, handler) => { (handlers.get(event) ?? handlers.set(event, []).get(event)).push(handler); },
    provide: () => {},
    get: key => key === 'sessions' ? { get: id => id === 'parent-1' ? parentSession : undefined } : undefined,
    effect: fn => fn(),
    inject: (names, fn) => fn({
      sessionProjections: {
        register: def => ({ then(cb) { cb({ stateOf: () => def?.key === 'workbuddyTeam' ? { teamId: null } : { personaId: selected } }); return this; }, catch() { return this; } }),
        onChanged: () => () => {},
      },
      get: () => undefined,
    }),
    tools: { register: () => () => {} },
    logger: { warn: () => {} },
  };
  apply(ctx);
  const child = {
    session: { header: { id: 'child-9', origin: 'subagent', parentSession: 'parent-1' } },
    ctx: { get: key => key === 'systemPrompt' ? { section: s => sections.push(s), getSectionOrder: () => 0 } : undefined },
  };
  for (const handler of handlers.get('agent/created') ?? []) await handler({ agent: child });
  assert.ok(sections.some(s => s.name === 'personas:persona'), '子智能体应挂人设 section');
  assert.equal(assignedPersona('child-9'), 'demo-team/lead');
  process.env.DSH_HOME = savedHome;
});

test('市场接入：注册表解析 + 解包目录扫描', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'wbp-mkt-'));
  try {
    writeFileSync(join(tmp, 'known_marketplaces.json'), JSON.stringify({
      'my-market': { manifestName: 'my-market', source: { source: 'zip', url: 'https://download.example.test/market-a.zip' } },
      'local-one': { manifestName: 'local-one', source: { source: 'directory', path: 'C:/x' } },
    }));
    assert.deepEqual(remoteMarketplaces({ file: join(tmp, 'known_marketplaces.json') }), [
      { name: 'my-market', url: 'https://download.example.test/market-a.zip' },
    ]);

    const plugin = join(tmp, 'market-cache', 'my-market', 'plugins', 'mkt-team');
    mkdirSync(join(plugin, '.codebuddy-plugin'), { recursive: true });
    mkdirSync(join(plugin, 'agents'), { recursive: true });
    writeFileSync(join(plugin, '.codebuddy-plugin', 'plugin.json'), JSON.stringify({
      name: 'mkt-team', expertType: 'team', agents: ['./agents/solo.md'],
    }));
    writeFileSync(join(plugin, 'agents', 'solo.md'), [
      '---', 'name: solo', 'description: "Market persona"', 'maxTurns: 40', '---', '',
      '# 市场人设', '', '正文足够长以通过最短长度校验，这里补充一些说明文字占位。',
    ].join('\n'));

    const personas = scanMarketCache({ root: join(tmp, 'market-cache'), readPlugin });
    assert.equal(personas.length, 1);
    assert.equal(personas[0].marketplace, 'my-market');
    assert.equal(personas[0].id, 'mkt-team/solo');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('外部技能根：一层与两层目录扫描，按来源与分类标注', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'wbp-skill-'));
  try {
    mkdirSync(join(tmp, 'flat-skill'), { recursive: true });
    writeFileSync(join(tmp, 'flat-skill', 'SKILL.md'), '---\nname: flat-skill\ndescription: "扁平技能"\n---\n\nFlat body.\n');
    mkdirSync(join(tmp, 'developer', 'nested-skill'), { recursive: true });
    writeFileSync(join(tmp, 'developer', 'nested-skill', 'SKILL.md'), '---\nname: nested-skill\ndescription: "嵌套技能"\n---\n\nNested body.\n');
    const roots = externalSkillRoots({ WB_EXTRA_SKILLS_ROOTS: tmp });
    assert.deepEqual(roots, [{ dir: tmp, source: 'extra' }]);
    const skills = scanExternalSkills({ roots });
    assert.deepEqual(skills.map(s => s.name).sort(), ['flat-skill', 'nested-skill']);
    assert.equal(skills.find(s => s.name === 'flat-skill').category, '');
    assert.equal(skills.find(s => s.name === 'nested-skill').category, 'developer');
    assert.equal(skills.find(s => s.name === 'nested-skill').source, 'extra');
    assert.equal(skills.find(s => s.name === 'nested-skill').content, 'Nested body.');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('listSkills 合并人设自带与外部技能，按来源分组', (t) => {
  const { root } = fixture();
  const file = join(root, 'personas', 'index.json');
  mkdirSync(dirname(file), { recursive: true });
  saveCache(scanWorkBuddy({ home: root }), { file });
  const savedHome = process.env.DSH_HOME;
  const savedRoots = process.env.WB_EXTRA_SKILLS_ROOTS;
  const skillsRoot = mkdtempSync(join(tmpdir(), 'wbp-extskill-'));
  try {
    mkdirSync(join(skillsRoot, 'ext-skill'), { recursive: true });
    writeFileSync(join(skillsRoot, 'ext-skill', 'SKILL.md'), '---\nname: ext-skill\ndescription: "外部技能"\n---\n\nExternal body.\n');
    process.env.DSH_HOME = root;
    process.env.WB_EXTRA_SKILLS_ROOTS = skillsRoot;
    const service = new PersonaService(new Map());
    const listed = service.listSkills('demo-team/lead');
    const byName = new Map(listed.skills.map(s => [s.name, s]));
    assert.equal(byName.get('demo-skill').source, 'persona'); // 人设自带
    assert.equal(byName.get('ext-skill').source, 'extra'); // 外部根
    assert.equal(byName.get('ext-skill').description, '外部技能');
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
    if (savedRoots === undefined) delete process.env.WB_EXTRA_SKILLS_ROOTS; else process.env.WB_EXTRA_SKILLS_ROOTS = savedRoots;
    rmSync(skillsRoot, { recursive: true, force: true });
  }
});

test('applyPersona 可加载外部根技能：allow 命中后 scoped skill 工具可读正文', async () => {
  const savedRoots = process.env.WB_EXTRA_SKILLS_ROOTS;
  const skillsRoot = mkdtempSync(join(tmpdir(), 'wbp-extmask-'));
  try {
    mkdirSync(join(skillsRoot, 'ext-skill'), { recursive: true });
    writeFileSync(join(skillsRoot, 'ext-skill', 'SKILL.md'), '---\nname: ext-skill\ndescription: "外部技能"\n---\n\nExternal body.\n');
    process.env.WB_EXTRA_SKILLS_ROOTS = skillsRoot;
    const tools = [];
    const registered = [];
    const ctx = {
      get: key => key === 'systemPrompt'
        ? { section: () => {}, getSectionOrder: () => 0 }
        : key === 'skills'
          ? { register: s => registered.push(s) }
          : key === 'tools'
            ? { register: t => tools.push(t) }
            : undefined,
    };
    applyPersona({ ctx }, { id: 'x/y', prompt: 'x', allow: ['ext-skill'], skills: [] }, d => d);
    assert.equal(registered.length, 1);
    assert.equal(registered[0].name, 'ext-skill');
    assert.equal(await tools[0].execute({ name: 'ext-skill' }), 'External body.');
  } finally {
    if (savedRoots === undefined) delete process.env.WB_EXTRA_SKILLS_ROOTS; else process.env.WB_EXTRA_SKILLS_ROOTS = savedRoots;
    rmSync(skillsRoot, { recursive: true, force: true });
  }
});

test('setTools / setDefaultModel 持久化，重扫缓存不丢', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  const personas = scanWorkBuddy({ home: root, custom: join(root, 'custom-root') });
  saveCache(personas, { file });

  assert.equal(setTools('demo-team/lead', ['read', 'write'], { file }), true);
  assert.equal(setDefaultModel('demo-team/lead', { provider: 'deepseek', model: 'v3' }, { file }), true);
  assert.equal(setTools('missing', ['read'], { file }), false);

  saveCache(personas, { file });
  const after = loadCache({ file }).personas['demo-team/lead'];
  assert.deepEqual(after.tools, ['read', 'write']);
  assert.deepEqual(after.model, { provider: 'deepseek', model: 'v3' });

  // 空数组 / null 表示不限制
  setTools('demo-team/lead', [], { file });
  setDefaultModel('demo-team/lead', null, { file });
  const cleared = loadCache({ file }).personas['demo-team/lead'];
  assert.equal(cleared.tools, null);
  assert.equal(cleared.model, null);
});

test('模型路由：查表精确命中 + 关键词兜底', () => {
  assert.deepEqual(routeFor('dsh-plugin-dev/dsh-plugin-dev'), { provider: 'magpie', model: 'group/hard' });
  assert.deepEqual(routeFor('game-studio/qa-tester'), { provider: 'magpie', model: 'group/hard' }, '测试类按用户规则归 hard');
  assert.deepEqual(routeFor('game-studio/gameplay-programmer'), { provider: 'magpie', model: 'group/easy' });
  // 兜底：未在表内的 id 走关键词；hard 词根优先于 easy
  assert.deepEqual(guessRoute('foo/bar-architect'), ROUTES.hard);
  assert.deepEqual(guessRoute('foo/bar-security-engineer'), ROUTES.hard);
  assert.deepEqual(guessRoute('foo/bar-review-lead'), ROUTES.hard, '审查/lead 词命中 hard 不被 easy 词覆盖');
  assert.deepEqual(guessRoute('foo/bar-implementer'), ROUTES.easy);
  assert.deepEqual(guessRoute('foo/bar-totally-unrelated'), ROUTES.easy, '未命中一律按一般任务归 easy');
  assert.deepEqual(routeFor('totally-unknown/id'), ROUTES.easy);
  // routeFor 返回新对象，改写不污染查表
  const r = routeFor('dsh-plugin-dev/dsh-plugin-dev');
  r.model = 'tampered';
  assert.equal(routeFor('dsh-plugin-dev/dsh-plugin-dev').model, 'group/hard');
});

test('install 自动补配默认模型：未配置写入、已配置不覆盖、卸载不写', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  const personas = scanWorkBuddy({ home: root, custom: join(root, 'custom-root') });
  saveCache(personas, { file });
  const ids = ['demo-team/lead', 'demo-team/member'];
  // 先给 lead 手动配一个模型，验证不覆盖
  setDefaultModel('demo-team/lead', { provider: 'deepseek', model: 'v3' }, { file });
  setInstalledMany(ids, true, { file });
  const after = loadCache({ file }).personas;
  assert.deepEqual(after['demo-team/lead'].model, { provider: 'deepseek', model: 'v3' }, '已配置的不覆盖');
  assert.ok(after['demo-team/member'].model !== null && typeof after['demo-team/member'].model === 'object', '未配置的已补配');
  assert.equal(after['demo-team/member'].model.provider, 'magpie');
  assert.equal(after['demo-team/member'].model.model, 'group/easy');
  // 卸载不写入路由
  setInstalledMany(['demo-team/member'], false, { file });
  const uninstalled = loadCache({ file }).personas['demo-team/member'];
  assert.ok(uninstalled.model !== null && typeof uninstalled.model === 'object', '卸载不清空也不重复写');
});

test('主会话工具目录取最近注册的主会话 agent，单改 reasoningEffort 会重新应用模型', () => {
  const source = readFileSync(new URL('../src/host/index.js', import.meta.url), 'utf8');
  const register = source.slice(source.indexOf('function registerMainPersona('), source.indexOf('/** 读主会话的人设投影'));
  const listTools = source.slice(source.indexOf('  listTools() {'), source.indexOf('  userSetPrompt(id, prompt) {'));
  const persona = { id: 'test', installed: true, tools: null, model: { provider: 'p', model: 'm', reasoningEffort: 'low' } };
  const mainAgents = new Map();
  const selections = [];
  const harness = new Function('mainAgents', 'readOptional', 'visibleSkills', 'readSelection', 'loadCache', 'maskSkills', 'applyPersonaRules', 'personaText', `${register}; return { registerMainPersona, ${listTools} };`)(
    mainAgents, (ctx, key) => ctx?.get(key), () => [], () => persona.id,
    () => ({ personas: { test: persona } }), () => [],
    (_ctx, value) => { selections.push(value.model.reasoningEffort); return []; }, () => '',
  );
  let section;
  const ctx = { get: key => key === 'systemPrompt'
    ? { section: value => { section = value; } }
    : { definitions: () => [{ name: 'agent-tool' }, { name: 'run_code' }] } };
  // 旧会话先注册：listTools 曾固定取第 0 个，会把已结束会话的工具集当成当前会话的。
  const staleCtx = { get: key => key === 'systemPrompt'
    ? { section: () => {}, getSectionOrder: () => 0 }
    : { definitions: () => [{ name: 'stale-tool' }] } };
  harness.registerMainPersona({ ctx: staleCtx, session: { id: 'old' } }, () => {});
  harness.registerMainPersona({ ctx, session: { id: 'test' } }, () => {});
  assert.deepEqual(harness.listTools.call({ pluginCtx: { get: () => undefined } }), { tools: [{ name: 'agent-tool', description: '' }] });
  persona.model.reasoningEffort = 'high';
  section.text();
  assert.deepEqual(selections.slice(-2), ['low', 'high']);
});

test('设置页重扫与缓存落盘同源：市场人设不会被整表替换抹掉', async () => {
  const source = readFileSync(new URL('../src/host/index.js', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('async function scanCache() {'), source.indexOf('export class PersonaService'));
  const saved = [];
  const harness = new Function('workbuddyHome', 'existsSync', 'scanWorkBuddy', 'syncAllMarketplaces', 'scanMarketCache', 'mergePersonas', 'saveCache', 'readPlugin',
    `${body}\nreturn { scanCache, scanAndSaveCache };`)(
    () => '/wb',
    () => true,
    () => [{ id: 'local/a', installed: false }],
    async () => [],
    () => [{ id: 'market/b', installed: false }],
    (local, market) => [...local, ...market],
    personas => { saved.push(personas.map(p => p.id)); return { count: personas.length, kept: [], file: '/cache.json' }; },
    () => [],
  );
  assert.deepEqual(await harness.scanAndSaveCache(), { count: 2, kept: 0, path: '/cache.json' });
  assert.deepEqual(saved, [['local/a', 'market/b']]);
  // 工具侧没有重扫动作：设置页 userImport 是唯一的重扫入口，只经这一处扫描落盘。
  assert.equal((source.match(/await scanAndSaveCache\(/g) ?? []).length, 1);
  // 扫描实现只有 scanAndSaveCache 下面这一份；设置页不再另写一份（此前两份曾漂移）。
  assert.equal((source.match(/await scanCache\(\)/g) ?? []).length, 1);
  assert.equal((source.match(/await syncAllMarketplaces\(\)/g) ?? []).length, 1);
});

test('applyPersona 应用工具白名单与默认模型', async () => {
  const restricted = [];
  const revoked = [];
  const selections = [];
  const ctx = {
    get: key => key === 'systemPrompt'
      ? { section: () => {}, getSectionOrder: () => 0 }
      : key === 'tools'
        ? { register: () => {}, restrict: (filter) => { restricted.push(filter); return () => revoked.push(filter); } }
        : undefined,
  };
  const agent = { ctx, model: { select: selection => selections.push(selection) } };
  applyPersona(agent, {
    id: 'x/y', prompt: 'x', allow: [], skills: [],
    tools: ['read', 'grep'], model: { provider: 'deepseek', model: 'v3' },
  }, d => d);

  assert.deepEqual(restricted, [{ allow: ['read', 'grep'] }]);
  assert.deepEqual(selections, [{ provider: 'deepseek', model: 'v3', reasoningEffort: undefined }]);

  // 工具名不被宿主接受时只告警，不阻断注入
  const strictCtx = {
    get: key => key === 'systemPrompt'
      ? { section: () => {}, getSectionOrder: () => 0 }
      : key === 'tools'
        ? { register: () => {}, restrict: () => { throw new Error('tools.restrict() names unknown global tool "nope"') } }
        : undefined,
  };
  applyPersona({ ctx: strictCtx }, { id: 'x/z', prompt: 'x', allow: [], skills: [], tools: ['nope'], model: null }, d => d);
});

test('子智能体模型由统一路由接管，人设旧路径不覆盖显式选择', () => {
  const selections = [];
  const persona = { id: 'x/y', tools: [], model: { provider: 'p', model: 'persona' } };
  const agent = { session: { header: { origin: 'subagent' } }, model: { select: value => selections.push(value) } };
  applyPersonaRules({ get: key => key === 'subagents' ? { [Symbol.for('dsh.subagentModelRouting')]: {} } : undefined }, persona, agent);
  assert.deepEqual(selections, []);
  applyPersonaRules({ get: () => undefined }, persona, agent);
  assert.equal(selections[0].model, 'persona');
});

test('非绝对的 DSH_HOME/WORKBUDDY_HOME 被忽略，缓存不写进 cwd', () => {
  // process.env.X = undefined 会存成字面量 "undefined"，join 后变成 cwd 相对路径。
  const bad = { DSH_HOME: 'undefined', WORKBUDDY_HOME: 'relative/wb' };
  assert.equal(dshHome(bad), join(homedir(), '.dsh'));
  assert.equal(dataDir(bad), join(homedir(), '.dsh', 'personas'));
  assert.equal(workbuddyHome(bad), join(homedir(), '.workbuddy'));
  const root = mkdtempSync(join(tmpdir(), 'wbh-'));
  assert.equal(dshHome({ DSH_HOME: root }), root);
});

// —— 卡 656b89d5：configure 动作 / 未入库守卫 / 创建期闸门 ——

/** 造一个 custom 人设插件目录，manifest 可带 tools 声明。 */
function customPlugin(root, pluginName, manifestExtra = {}) {
  const plugin = join(root, 'custom-root', pluginName);
  mkdirSync(join(plugin, '.codebuddy-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'agents'), { recursive: true });
  writeFileSync(join(plugin, '.codebuddy-plugin', 'plugin.json'), JSON.stringify({
    name: pluginName, expertType: 'agent', agents: ['./agents/solo.md'], ...manifestExtra,
  }));
  writeFileSync(join(plugin, 'agents', 'solo.md'), [
    '---', 'name: solo', 'description: "Solo gated persona"', 'maxTurns: 30', '---', '',
    '# 独行侠', '', '正文足够长以通过最短长度校验，这里补充一些说明文字占位。',
  ].join('\\n'));
  return plugin;
}

test('未入库人设：主会话选择、子智能体冷恢复与继承都不注入', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') })); // 只扫，不 install
    assignPersona('child-cold-1', 'demo-team/lead'); // 冷恢复场景：分配表已有未入库人设

    const handlers = new Map();
    const sections = [];
    const warnings = [];
    let selected = 'demo-team/lead'; // 主会话当前选择指向未入库人设
    const parentSession = { header: { id: 'parent-cold-1' } };
    const registry = {
      register: def => ({ then(cb) { cb({ stateOf: () => def?.key === 'workbuddyTeam' ? { teamId: null } : { personaId: selected } }); return this; }, catch() { return this; } }),
      onChanged: () => () => {},
    };
    const ctx = {
      on: (event, handler) => { (handlers.get(event) ?? handlers.set(event, []).get(event)).push(handler); },
      provide: () => {},
      get: key => key === 'systemPrompt'
        ? { section: s => sections.push(s), getSectionOrder: () => 0 }
        : key === 'sessions' ? { get: id => id === 'parent-cold-1' ? parentSession : undefined } : undefined,
      effect: fn => fn(),
      inject: (names, fn) => fn({ sessionProjections: registry, get: () => undefined }),
      tools: { register: () => () => {} },
      logger: { warn: msg => warnings.push(msg) },
    };
    apply(ctx);

    // 主会话（startup）：挂 section；选择指向未入库人设 → 文本为空
    for (const handler of handlers.get('agent/created') ?? []) {
      await handler({ agent: { session: { header: { id: 'main-cold-1', origin: 'user', source: 'startup' } }, ctx } });
    }

    // 主会话：选择指向未入库人设 → section 为空
    const mainSection = sections.find(s => s.name === 'personas:main-persona');
    assert.ok(mainSection, '主会话 section 应挂载');
    assert.equal(mainSection.text(), '');

    // 子智能体冷恢复：分配表命中但人设未入库 → 不注入
    const childColdSections = [];
    const childCold = {
      session: { header: { id: 'child-cold-1', origin: 'subagent', parentSession: 'parent-cold-1' } },
      ctx: { get: key => key === 'systemPrompt' ? { section: s => childColdSections.push(s), getSectionOrder: () => 0 } : undefined },
    };
    for (const handler of handlers.get('agent/created') ?? []) await handler({ agent: childCold });
    assert.ok(!childColdSections.some(s => s.name === 'personas:persona'));

    // 子智能体继承：父会话选择未入库人设 → 不注入、也不写分配表
    const childInheritSections = [];
    const childInherit = {
      session: { header: { id: 'child-inherit-1', origin: 'subagent', parentSession: 'parent-cold-1' } },
      ctx: { get: key => key === 'systemPrompt' ? { section: s => childInheritSections.push(s), getSectionOrder: () => 0 } : undefined },
    };
    for (const handler of handlers.get('agent/created') ?? []) await handler({ agent: childInherit });
    assert.ok(!childInheritSections.some(s => s.name === 'personas:persona'));
    assert.equal(assignedPersona('child-inherit-1'), undefined);

    // 子智能体两条路（冷恢复/继承）都留了告警；主会话 section 路径不告警（每步组装都会读）
    assert.equal(warnings.filter(msg => msg.includes('demo-team/lead')).length, 2);
  } finally {
    invalidateCache();
    if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('未入库人设：onChanged 路径同样不注册遮蔽', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedStub = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') })); // 只扫，不 install
    const harness = mainHarness(root);
    harness.select('demo-team/lead');
    assert.equal(harness.section.text(), '');
    assert.deepEqual(harness.counts(), { skillsRegistered: 0, toolsRegistered: 0, skillDisposals: 0, toolDisposals: 0 });
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedStub;
    invalidateCache();
    if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('入库不再有闸门：custom 来源且未配置的人设经设置页路径直接入库', () => {
  const { root } = fixture();
  customPlugin(root, 'plain-team');
  customPlugin(root, 'declared-team', { tools: ['read', 'edit'] });
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    const service = new PersonaService(new Map());
    // 未声明 tools、未配置可见面：单条与批量入库都直接成功（入库闸门已删）
    service.userSetInstalled('plain-team/solo', true);
    assert.equal(loadCache().personas['plain-team/solo'].installed, true);
    service.userSetInstalledMany(['declared-team/solo'], true);
    assert.equal(loadCache().personas['declared-team/solo'].installed, true);
    assert.deepEqual(loadCache().personas['declared-team/solo'].tools, ['read', 'edit']);
    // 取消入库照旧
    service.userSetInstalledMany(['plain-team/solo'], false);
    assert.equal(loadCache().personas['plain-team/solo'].installed, false);
  } finally {
    invalidateCache();
    if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});
test('外部技能根：符号链接目录也收录（Windows junction/软链技能不被静默跳过）', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'wbp-symlink-'));
  try {
    // 链接目标用独立目录与独立技能名：证明扫描能穿过 junction 读到目标 SKILL.md，
    // 且与真实目录条目互不因同名去重而吞并。
    const target = join(tmpdir(), 'wbp-symlink-target-' + Date.now());
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'SKILL.md'), '---\nname: linked-skill\ndescription: "链接技能"\n---\n\nLinked.\n');
    const real = join(tmp, 'real-skill');
    mkdirSync(real, { recursive: true });
    writeFileSync(join(real, 'SKILL.md'), '---\nname: real-skill\ndescription: "真实目录"\n---\n\nReal.\n');
    let linked = '';
    try {
      linked = join(tmp, 'linked-skill');
      symlinkSync(target, linked, 'junction');
    } catch {
      t.skip('当前环境无法创建符号链接/目录连接');
      return;
    }
    try {
      const roots = externalSkillRoots({ WB_EXTRA_SKILLS_ROOTS: tmp });
      const skills = scanExternalSkills({ roots });
      assert.deepEqual(skills.map(s => s.name).sort(), ['linked-skill', 'real-skill']);
      assert.equal(skills.find(s => s.name === 'linked-skill').content, 'Linked.');
      assert.equal(skills.find(s => s.name === 'real-skill').content, 'Real.');
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('WorkBuddy 插件扫描：符号链接插件目录同样收录', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'wbp-symlink-plugin-'));
  try {
    const marketplace = join(tmp, 'plugins', 'marketplaces', 'my-experts', 'plugins');
    // 链接目标的 manifest 用独立名 link-team：id 只能经链接目录到达，证明扫描穿过了链接。
    const real = join(tmp, 'real-team');
    mkdirSync(join(real, '.codebuddy-plugin'), { recursive: true });
    mkdirSync(join(real, 'agents'), { recursive: true });
    writeFileSync(join(real, '.codebuddy-plugin', 'plugin.json'), JSON.stringify({
      name: 'link-team', expertType: 'team', displayName: { en: 'Link' }, skills: [],
    }));
    writeFileSync(join(real, 'agents', 'a.md'), '---\nname: real-agent\ndescription: 链接人设\n---\n\n正文。\n');
    let linked = '';
    try {
      linked = join(marketplace, 'linked-dir');
      mkdirSync(marketplace, { recursive: true });
      symlinkSync(real, linked, 'junction');
    } catch {
      t.skip('当前环境无法创建符号链接/目录连接');
      return;
    }
    const personas = scanWorkBuddy({ home: tmp, custom: join(tmp, 'custom-empty') });
    const ids = personas.map(persona => persona.id);
    assert.ok(ids.includes('link-team/real-agent'), `符号链接插件应被扫描到（id 取自 manifest），实际：${ids.join(', ')}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// —— 卡 30586b82：人设队列事务（授权校验失败不吞队首、不写死绑定）——

test('routing.apply 抛错：队列与分配表不变，重试仍领得到队首人设', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedStub = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead', 'demo-team/member'], true);

    const handlers = new Map();
    const sections = [];
    let service;
    let failures = 0;
    const ctx = {
      on: (event, handler) => { (handlers.get(event) ?? handlers.set(event, []).get(event)).push(handler); },
      provide: (key, impl) => { if (key === 'workbuddyPersonas') service = impl; },
      get: key => key === 'sessions'
        ? { get: id => (id === 'parent-tx' ? { header: { id, origin: 'user' } } : undefined) }
        : key === 'subagents'
          ? { [Symbol.for('dsh.subagentModelRouting')]: { async apply() {
            if (failures > 0) { failures -= 1; throw new Error('Selected subagent model is not authorized'); }
          } } }
          : undefined,
      effect: fn => { fn()?.(); },
      inject: (names, fn) => fn({
        sessionProjections: {
          register: def => ({ then(cb) { cb({ stateOf: () => def?.key === 'workbuddyTeam' ? { teamId: null } : { personaId: null } }); return this; }, catch() { return this; } }),
          onChanged: () => () => {},
        },
        get: () => undefined,
      }),
      tools: { register: () => () => {} },
      logger: { warn: () => {} },
    };
    apply(ctx);

    const parentId = 'parent-tx';
    const created = handlers.get('agent/created') ?? [];
    const fire = async id => {
      const agent = {
        session: { header: { id, origin: 'subagent', parentSession: parentId, source: 'startup' } },
        ctx: {
          get: key => key === 'systemPrompt'
            ? { section: s => sections.push(s), getSectionOrder: () => 0 }
            : key === 'skills' || key === 'tools' ? { register: () => () => {} } : undefined,
        },
      };
      for (const handler of created) await handler({ agent, source: 'startup' });
    };

    // 属性化：随机队首与随机失败次数，失败时队列/分配表不变，成功后按序消费。
    for (let round = 0; round < 40; round += 1) {
      const queue = ['demo-team/lead', 'demo-team/member'].slice(0, 1 + (round % 2));
      const attempts = 1 + (round % 3);
      const childId = `child-tx-${round}`;
      service.pins.set(parentId, [...queue]);
      sections.length = 0;
      failures = attempts;
      for (let i = 0; i < attempts; i += 1) {
        await assert.rejects(() => fire(childId), /not authorized/);
        assert.deepEqual(service.pins.get(parentId), queue, '授权失败必须保留队列');
        assert.equal(assignedPersona(childId), undefined, '授权失败不得写分配表');
        assert.ok(!sections.some(s => s.name === 'personas:persona'), '授权失败不得注入人设');
      }
      failures = 0;
      await fire(childId);
      assert.equal(assignedPersona(childId), queue[0], '成功后绑定队首人设');
      const rest = queue.slice(1);
      if (rest.length === 0) assert.equal(service.pins.get(parentId), undefined, '队列耗尽应删除');
      else assert.deepEqual(service.pins.get(parentId), rest, '成功后只消费一个队首');
      assert.ok(sections.some(s => s.name === 'personas:persona'), '成功后注入人设');
    }
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedStub;
    invalidateCache();
    if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

/** 卡 30586b82：只驱动插件 handler，不创建真实 Agent 或调用模型。 */
async function withDispatchQueue(check) {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedStub = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  const handlers = [];
  const calls = [];
  let service, tool;
  const state = { route: async () => {} };
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead', 'demo-team/member'], true);
    apply({
      on: (event, handler) => { if (event === 'agent/created') handlers.push(handler); },
      provide: (key, value) => { if (key === 'workbuddyPersonas') service = value; },
      get: key => key === 'sessions' ? { get: id => ({ header: { id, origin: 'user' } }) }
        : key === 'subagents' ? {
          [Symbol.for('dsh.subagentModelRouting')]: { async apply(agent, model, options) {
            calls.push(agent.session.header.id);
            await state.route(agent, options);
          } },
        } : undefined,
      inject: (names, fn) => fn({
        sessionProjections: {
          register: def => ({ then(cb) { cb({ stateOf: () => def?.key === 'workbuddyTeam' ? { teamId: null } : { personaId: null } }); return this; }, catch() { return this; } }),
          onChanged: () => () => {},
        },
        get: () => undefined,
      }),
      effect: () => {},
      tools: { register: value => { tool = value; } },
      logger: { warn: () => {} },
    });
    const fire = (id, parent = 'parent', signal) => {
      const agent = {
        session: { header: { id, origin: 'subagent', parentSession: parent } },
        ctx: { get: key => key === 'systemPrompt'
          ? { section: () => {}, getSectionOrder: () => 0 }
          : key === 'skills' || key === 'tools' ? { register: () => () => {} } : undefined },
      };
      return handlers[0]({ agent, source: 'startup', signal });
    };
    const action = (args, parent = 'parent') => tool.execute(args, { agent: { session: { header: { id: parent } } } });
    await check({ pins: service.pins, calls, state, fire, action });
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedStub;
    invalidateCache();
    if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const dispatchTurn = () => new Promise(resolve => setImmediate(resolve));

test('派发事务：deferred同parent双成功分别领取A/B，不双领A', async () => {
  await withDispatchQueue(async ({ pins, calls, state, fire }) => {
    pins.set('parent', ['demo-team/lead', 'demo-team/member']);
    const gate = deferred();
    state.route = async agent => { if (agent.session.header.id === 'first') await gate.promise; };
    const first = fire('first');
    const second = fire('second');
    await dispatchTurn();
    gate.resolve();
    await Promise.all([first, second]);
    assert.equal(assignedPersona('first'), 'demo-team/lead');
    assert.equal(assignedPersona('second'), 'demo-team/member');
    assert.equal(pins.get('parent'), undefined);
    assert.deepEqual(calls, ['first', 'second']);
  });
});

test('派发事务属性：重复项/空队列并发成功与队首消费一一对应', async () => {
  await withDispatchQueue(async ({ pins, state, fire }) => {
    let seed = 30586;
    const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0);
    for (let round = 0; round < 32; round += 1) {
      const parent = `property-${round}`;
      const queue = Array.from({ length: random() % 7 }, () => random() % 3 === 0 ? 'demo-team/member' : 'demo-team/lead');
      pins.set(parent, [...queue]);
      const count = queue.length + 2;
      const gates = Array.from({ length: count }, deferred);
      const entered = [];
      let active = 0;
      state.route = async agent => {
        const i = Number(agent.session.header.id.split(':')[1]);
        assert.equal(active++, 0, '同parent路由临界区不得重叠');
        if (i > 0) assert.equal(assignedPersona(`${parent}:${i - 1}`), queue[i - 1], '前项必须已完成绑定');
        entered.push(i);
        try { await gates[i].promise; } finally { active -= 1; }
      };
      const tasks = Array.from({ length: count }, (_, i) => fire(`${parent}:${i}`, parent));
      for (let i = 0; i < count; i += 1) {
        await dispatchTurn();
        assert.deepEqual(entered, Array.from({ length: i + 1 }, (_, n) => n));
        gates[i].resolve();
        await tasks[i];
        assert.equal(assignedPersona(`${parent}:${i}`), queue[i]);
        const rest = queue.slice(i + 1);
        assert.deepEqual(pins.get(parent) ?? [], rest);
      }
      await Promise.all(tasks);
      assert.equal(pins.has(parent), false);
    }
  });
});

test('派发事务属性：路由失败/取消不消费不绑定且释放后继，跨parent并行', async () => {
  await withDispatchQueue(async ({ pins, calls, state, fire }) => {
    for (let round = 0; round < 12; round += 1) {
      const parent = `failure-${round}`;
      pins.set(parent, ['demo-team/lead', 'demo-team/member']);
      const gate = deferred();
      const controller = new AbortController();
      const failure = new Error(round % 2 ? 'cancelled by routing' : 'routing denied');
      state.route = async (agent, { signal }) => {
        if (agent.session.header.id === `${parent}-first`) {
          await gate.promise;
          if (round % 2) assert.equal(signal.aborted, true);
          throw failure;
        }
      };
      const first = fire(`${parent}-first`, parent, controller.signal);
      const rejected = assert.rejects(first, error => error === failure);
      const second = fire(`${parent}-second`, parent);
      await dispatchTurn();
      assert.equal(calls.includes(`${parent}-second`), false);
      await fire(`${parent}-other`, `${parent}-independent`);
      assert.ok(calls.includes(`${parent}-other`), '其它parent不得被阻塞');
      controller.abort();
      gate.resolve();
      await rejected;
      await second;
      assert.equal(assignedPersona(`${parent}-first`), undefined);
      assert.equal(assignedPersona(`${parent}-second`), 'demo-team/lead');
      assert.deepEqual(pins.get(parent), ['demo-team/member']);
      await fire(`${parent}-third`, parent);
      assert.equal(assignedPersona(`${parent}-third`), 'demo-team/member');
      assert.equal(pins.has(parent), false);
    }
  });
});

test('派发事务属性：clear/use同步变更代次，等待者读取最新队列', async () => {
  await withDispatchQueue(async ({ pins, calls, state, fire, action }) => {
    for (const mode of ['append', 'clear', 'replace']) {
      for (let round = 0; round < 4; round += 1) {
        const parent = `${mode}-${round}`;
        const oldQueue = ['demo-team/lead', 'demo-team/lead'];
        pins.set(parent, oldQueue);
        const gate = deferred();
        state.route = async agent => { if (agent.session.header.id === `${parent}-first`) await gate.promise; };
        const first = fire(`${parent}-first`, parent);
        const second = fire(`${parent}-second`, parent);
        await dispatchTurn();
        assert.equal(calls.includes(`${parent}-second`), false);
        if (mode !== 'append') await action({ action: 'clear' }, parent);
        if (mode !== 'clear') await action({ action: 'use', personas: ['demo-team/member'] }, parent);
        const currentQueue = pins.get(parent);
        if (mode === 'replace') assert.notEqual(currentQueue, oldQueue);
        gate.resolve();
        await Promise.all([first, second]);
        assert.equal(assignedPersona(`${parent}-first`), 'demo-team/lead', '在途者保留已选人设');
        assert.equal(assignedPersona(`${parent}-second`), mode === 'clear' ? undefined : mode === 'replace' ? 'demo-team/member' : 'demo-team/lead');
        assert.deepEqual(pins.get(parent) ?? [], mode === 'append' ? ['demo-team/member'] : []);
      }
    }
  });
});

test('派发事务：读取队列同步异常保持原reject且不阻塞后继', async () => {
  await withDispatchQueue(async ({ pins, fire }) => {
    pins.set('parent', ['demo-team/lead']);
    const get = pins.get;
    const failure = new Error('queue read failed');
    let fail = true;
    pins.get = function (key) {
      if (fail) { fail = false; throw failure; }
      return get.call(this, key);
    };
    const first = fire('read-failed');
    const rejected = assert.rejects(first, error => error === failure);
    const second = fire('after-read-failed');
    await rejected;
    await second;
    assert.equal(assignedPersona('read-failed'), undefined);
    assert.equal(assignedPersona('after-read-failed'), 'demo-team/lead');
    assert.equal(pins.has('parent'), false);
  });
});

test('工具白名单诊断：入口执行/静默跳过/异常/未知归因，不记录 prompt', () => {
  const savedScopeOf = globalThis.__DSH_SCOPE_OF__;
  const scope = { id: 'agent-scope' };
  globalThis.__DSH_SCOPE_OF__ = ctx => ctx.__scope;
  try {
    const records = [];
    const record = entry => records.push(entry);
    const allow = ['read'];
    const persona = { id: 'p/a', tools: allow, prompt: 'SECRET-PROMPT-MUST-NOT-BE-LOGGED' };
    let afterVisible = new Map([...Array.from({ length: 112 }, (_, i) => ['g' + i, {}]), ['read', {}]]);
    const tools = {
      view(candidate) {
        assert.equal(candidate, scope);
        return { visible: afterVisible };
      },
      restrict(filter) {
        assert.deepEqual(filter, { allow });
        return () => {};
      },
    };
    const ctx = { __scope: scope, get: key => key === 'tools' ? tools : undefined };

    applyPersonaRules(ctx, persona, null, { record });
    const entry = records.find(item => item.stage === 'rules-entry');
    assert.equal(entry.personaId, 'p/a');
    assert.equal(entry.allowCount, 1);
    assert.equal(entry.restrictType, 'function');
    assert.equal(entry.scopeKnown, true);
    assert.equal(entry.scopeId, 'agent-scope');
    const result = records.find(item => item.stage === 'rules-result');
    assert.equal(result.reason, 'unexplained-visible');
    assert.equal(result.beforeVisible, 113);
    assert.equal(result.afterVisible, 113);
    assert.deepEqual(result.leakedNames, ['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7']);
    assert.ok(!JSON.stringify(records).includes('SECRET-PROMPT'));

    afterVisible = new Map([['read', {}]]);
    records.length = 0;
    applyPersonaRules(ctx, persona, null, { record });
    assert.equal(records.find(item => item.stage === 'rules-result').reason, 'restrict-called-view-clean');

    records.length = 0;
    const unknownScopeCtx = { get: () => tools };
    applyPersonaRules(unknownScopeCtx, persona, null, { record });
    const unknown = records.find(item => item.stage === 'rules-result');
    assert.equal(unknown.reason, 'scope-unknown');
    assert.equal(unknown.afterVisible, null);

    records.length = 0;
    const brokenViewCtx = {
      __scope: scope,
      get: () => ({ view() { throw new Error('view unavailable'); }, restrict: tools.restrict }),
    };
    applyPersonaRules(brokenViewCtx, persona, null, { record });
    assert.equal(records.find(item => item.stage === 'rules-result').reason, 'view-unavailable');

    records.length = 0;
    const silentCtx = { __scope: scope, get: () => ({ register() {} }) };
    applyPersonaRules(silentCtx, persona, null, { record });
    const silent = records.find(item => item.stage === 'rules-entry');
    assert.equal(silent.reason, 'skip-no-restrict');
    assert.equal(silent.restrictType, 'undefined');
    assert.equal(records.some(item => item.stage === 'rules-result'), false);

    records.length = 0;
    const throwingCtx = {
      __scope: scope,
      get: () => ({ restrict() { throw new Error('SECRET-ERROR-MESSAGE'); } }),
    };
    const savedWarn = console.warn;
    console.warn = () => {};
    try {
      applyPersonaRules(throwingCtx, persona, null, { record });
    } finally {
      console.warn = savedWarn;
    }
    const thrown = records.find(item => item.stage === 'rules-error');
    assert.equal(thrown.reason, 'restrict-threw');
    assert.equal(thrown.errorName, 'Error');
    assert.equal(thrown.error, undefined);
    assert.ok(!JSON.stringify(records).includes('SECRET-ERROR-MESSAGE'));
  } finally {
    if (savedScopeOf === undefined) delete globalThis.__DSH_SCOPE_OF__;
    else globalThis.__DSH_SCOPE_OF__ = savedScopeOf;
  }
});

test('applyPersonaRules no-allow 在公开 view Set 下不抛错且保留 model 配置', () => {
  const savedScopeOf = globalThis.__DSH_SCOPE_OF__;
  const scope = { id: 'agent-scope' };
  globalThis.__DSH_SCOPE_OF__ = ctx => ctx.__scope;
  try {
    for (const personaTools of [undefined, null, 'bad-tools']) {
      let restrictCalls = 0;
      const tools = {
        view: () => ({ visible: new Map([['allowed', {}]]), restrictableNames: new Set(['allowed']) }),
        restrict: () => { restrictCalls++; return () => {}; },
      };
      const selected = [];
      const agent = { session: { header: { id: 'no-allow', origin: 'main' } }, model: { select: value => selected.push(value) } };
      const records = [];
      const persona = { id: 'p/no-allow', tools: personaTools, model: { provider: 'magpie', model: 'group/easy' } };
      assert.doesNotThrow(() => applyPersonaRules({ __scope: scope, get: () => tools }, persona, agent, { record: entry => records.push(entry) }));
      assert.equal(restrictCalls, 0);
      assert.equal(records.find(entry => entry.stage === 'rules-entry').reason, 'no-allow');
      assert.deepEqual(selected, [{ provider: 'magpie', model: 'group/easy', reasoningEffort: undefined }], 'no-allow 不能中断后续 model 配置');
    }
  } finally {
    if (savedScopeOf === undefined) delete globalThis.__DSH_SCOPE_OF__;
    else globalThis.__DSH_SCOPE_OF__ = savedScopeOf;
  }
});

test('applyPersonaRules 以公开 restrictableNames 取交集，view 未知不误关全量', () => {
  const savedScopeOf = globalThis.__DSH_SCOPE_OF__;
  const scope = { id: 'agent-scope' };
  globalThis.__DSH_SCOPE_OF__ = ctx => ctx.__scope;
  try {
    const visible = new Map([['allowed', {}], ['denied', {}], ['own', {}]]);
    const seen = [];
    const viewResult = { visible, restrictableNames: new Set(['allowed', 'denied']) };
    const tools = {
      view: () => viewResult,
      restrict: filter => { seen.push(filter); return () => {}; },
    };
    const ctx = { __scope: scope, get: key => key === 'tools' ? tools : undefined };
    const personaTools = Object.freeze(['allowed', 'own', 'unknown']);
    applyPersonaRules(ctx, { id: 'p/x', tools: personaTools }, null, { record: () => {} });
    assert.deepEqual(seen, [{ allow: ['allowed'] }], '只把可限制 global 交给 restrict');
    assert.deepEqual(personaTools, ['allowed', 'own', 'unknown'], '原 allow 名单不变');

    seen.length = 0;
    const allOwn = Object.freeze(['own']);
    applyPersonaRules(ctx, { id: 'p/x', tools: allOwn }, null, { record: () => {} });
    assert.deepEqual(seen, [{ allow: [] }], '空交集也必须 restrict({allow:[]})');

    seen.length = 0;
    for (const result of [undefined, {}, { restrictableNames: null }, { restrictableNames: ['allowed'] }]) {
      viewResult.visible = visible;
      viewResult.restrictableNames = result?.restrictableNames;
      const unknownView = { view: () => result, restrict: tools.restrict };
      applyPersonaRules({ __scope: scope, get: () => unknownView }, { id: 'p/x', tools: personaTools }, null, { record: () => {} });
      assert.deepEqual(seen.at(-1), { allow: personaTools }, 'view 未知时沿用原 allow，不视作空集合');
    }

    seen.length = 0;
    const records = [];
    applyPersonaRules(ctx, { id: 'p/x', tools: Object.freeze([]) }, null, { record: entry => records.push(entry) });
    assert.equal(seen.length, 0, '原空 tools 语义保持：跳过 restrict');
    assert.equal(records.find(entry => entry.stage === 'rules-entry').reason, 'empty-allow');
  } finally {
    if (savedScopeOf === undefined) delete globalThis.__DSH_SCOPE_OF__;
    else globalThis.__DSH_SCOPE_OF__ = savedScopeOf;
  }
});

test('工具白名单诊断落盘：有界 JSON、版本、字段白名单', () => {
  const root = mkdtempSync(join(tmpdir(), 'persona-diag-'));
  try {
    const file = join(root, 'tool-diagnostics.json');
    recordToolDiagnostic({
      stage: 'rules-entry', personaId: 'p/a', allowCount: 1, prompt: 'SECRET-PROMPT',
    }, { file });
    for (let i = 0; i < 205; i += 1) {
      recordToolDiagnostic({ stage: 'rules-entry', personaId: `p/${i}` }, { file });
    }
    const text = readFileSync(file, 'utf8');
    const rows = JSON.parse(text);
    assert.ok(Array.isArray(rows));
    assert.equal(rows.length, 200, '诊断最多保留 200 条');
    assert.equal(rows[0].personaId, 'p/5');
    assert.equal(rows[rows.length - 1].personaId, 'p/204');
    assert.ok(rows.every(row => row.version === TOOL_DIAGNOSTICS_VERSION));
    assert.equal(rows[0].prompt, undefined);
    assert.ok(!text.includes('SECRET-PROMPT'));
    assert.ok(toolDiagnosticsPath().endsWith('tool-diagnostics.json'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('测试环境显式隔离 DSH_HOME：诊断默认路径不指向真实用户目录', () => {
  assert.equal(process.env.DSH_HOME, TEST_DSH_HOME);
  const file = toolDiagnosticsPath();
  assert.ok(file.startsWith(TEST_DSH_HOME));
  assert.notEqual(file, join(homedir(), '.dsh', 'personas', 'tool-diagnostics.json'));
});

test('status 只报数量、扫描时间、专家团与队列，不含内部路径', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedStub = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    const harness = mainHarness(root);
    const status = String(await harness.personasTool.execute({ action: 'status' }, {
      agent: { session: { header: { id: 'main-1' } } },
    }));
    assert.match(status, /候选：\d+ 条，已入库 \d+ 条/);
    assert.match(status, /最近扫描：/);
    assert.match(status, /专家团：/);
    assert.match(status, /队列为空/);
    assert.doesNotMatch(status, /\.json|personas\/custom|tool-diagnostics|自建人设目录|分配表|领域模板|工具诊断|import|install/);
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedStub;
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});
test('专家团：list/use 按团过滤，越界 use 无队列副作用', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedTool = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead', 'demo-team/member'], true);
    createTeam({ id: 'team-alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] }, { table: loadCache().personas });
    const harness = mainHarness(root);
    harness.selectTeam('team-alpha');
    const run = args => harness.personasTool.execute(args, { agent: { session: harness.session } });

    const list = String(await run({ action: 'list', query: 'demo-team' }));
    assert.match(list, /demo-team\/lead/);
    assert.doesNotMatch(list, /demo-team\/member/);
    const summary = String(await run({ action: 'list' }));
    assert.match(summary, /当前专家团“Alpha”：1 个可用成员/);
    assert.doesNotMatch(summary, /demo-team\/member/);

    await assert.rejects(
      () => run({ action: 'use', personas: ['demo-team/member'] }),
      error => /不属于当前专家团“Alpha”/.test(error.message)
        && /请先用 action: "use" 排入团内已入库人设/.test(error.message),
    );
    assert.match(String(await run({ action: 'status' })), /队列为空/);

    await assert.rejects(
      () => run({ action: 'use', personas: ['demo-team/lead', 'demo-team/member'] }),
      /不属于当前专家团“Alpha”/,
    );
    assert.match(String(await run({ action: 'status' })), /队列为空/);

    await run({ action: 'use', personas: ['demo-team/lead'] });
    assert.match(String(await run({ action: 'status' })), /demo-team\/lead/);
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedTool;
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('专家团：团队不存在时 list/use fail-closed，队列不变', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedTool = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead'], true);
    const harness = mainHarness(root);
    harness.selectTeam('team-missing');
    const run = args => harness.personasTool.execute(args, { agent: { session: harness.session } });
    await assert.rejects(() => run({ action: 'list', query: 'demo-team' }), /不存在或已删除/);
    await assert.rejects(() => run({ action: 'use', personas: ['demo-team/lead'] }), /不存在或已删除/);
    assert.match(String(await run({ action: 'status' })), /无效/);
    assert.match(String(await run({ action: 'status' })), /队列为空/);
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedTool;
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('专家团：未选团保持全部人设旧路径', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedTool = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead', 'demo-team/member'], true);
    const harness = mainHarness(root);
    harness.selectTeam(null);
    const run = args => harness.personasTool.execute(args, { agent: { session: harness.session } });
    const list = String(await run({ action: 'list', query: 'demo-team' }));
    assert.match(list, /demo-team\/lead/);
    assert.match(list, /demo-team\/member/);
    await run({ action: 'use', personas: ['demo-team/member'] });
    assert.match(String(await run({ action: 'status' })), /demo-team\/member/);
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedTool;
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('createTeamProjection 只折叠团队记录，旧状态保持 null', () => {
  const def = createTeamProjection();
  let state = def.init();
  assert.deepEqual(state, { teamId: null });
  assert.ok(Object.is(def.apply(state, { ignorable: true, type: 'plugin:other/x', data: { teamId: 'x' } }), state));
  assert.ok(Object.is(def.apply(state, { ignorable: true, type: TEAM_RECORD, data: {} }), state));
  assert.ok(Object.is(def.apply(state, { ignorable: true, type: TEAM_RECORD, data: { teamId: 42 } }), state));
  assert.ok(Object.is(def.apply(state, { type: TEAM_RECORD, data: { teamId: 'x' } }), state));
  state = def.apply(state, { ignorable: true, type: TEAM_RECORD, data: { teamId: 'team-alpha' } });
  assert.deepEqual(state, { teamId: 'team-alpha' });
  assert.deepEqual(def.wire.view(state), { teamId: 'team-alpha' });
  state = def.apply(state, { ignorable: true, type: TEAM_RECORD, data: { teamId: null } });
  assert.deepEqual(state, { teamId: null });
});

test('selectTeam：校验团队存在并写团队记录，null 恢复全部人设', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead'], true);
    createTeam({ id: 'team-alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] }, { table: loadCache().personas });
    const records = [];
    const service = new PersonaService(new Map(), {
      async appendTeam(sessionId, data) {
        records.push({ sessionId, data });
        return true;
      },
    });
    assert.equal(service.listTeams().length, 1);
    await service.selectTeam('session-1', 'team-alpha');
    assert.deepEqual(records, [{ sessionId: 'session-1', data: { teamId: 'team-alpha' } }]);
    await service.selectTeam('session-1', null);
    assert.deepEqual(records[1], { sessionId: 'session-1', data: { teamId: null } });
    await assert.rejects(() => service.selectTeam('session-1', 'team-missing'), /不存在或已删除/);
    await assert.rejects(() => service.selectTeam('', 'team-alpha'), /sessionId/);
    await assert.rejects(() => service.selectTeam('session-1', ''), /teamId/);
    const failing = new PersonaService(new Map(), { appendTeam: async () => false });
    await assert.rejects(() => failing.selectTeam('session-1', 'team-alpha'), /会话服务不可用/);
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('专家团：选团/换团保留已排队人设及顺序', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedTool = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead', 'demo-team/member'], true);
    createTeam({ id: 'team-all', name: 'Alpha', memberPersonaIds: ['demo-team/lead', 'demo-team/member'] }, { table: loadCache().personas });
    createTeam({ id: 'team-lead', name: 'Beta', memberPersonaIds: ['demo-team/lead'] }, { table: loadCache().personas });
    const harness = mainHarness(root);
    const run = args => harness.personasTool.execute(args, { agent: { session: harness.session } });
    const queued = '队列：demo-team/lead → demo-team/member';

    await run({ action: 'use', personas: ['demo-team/lead', 'demo-team/member'] });
    assert.ok(String(await run({ action: 'status' })).includes(queued));

    harness.selectTeam('team-all');
    let status = String(await run({ action: 'status' }));
    assert.ok(status.includes(queued));
    assert.match(status, /专家团：“Alpha”/);

    harness.selectTeam('team-lead');
    status = String(await run({ action: 'status' }));
    assert.ok(status.includes(queued));
    assert.match(status, /专家团：“Beta”/);

    await run({ action: 'use', personas: ['demo-team/lead'] });
    assert.ok(String(await run({ action: 'status' })).includes(`${queued} → demo-team/lead`));
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedTool;
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('专家团：团外前缀命中多个团外候选时不泄露名称与数量', async () => {
  const { root } = fixture();
  const savedHome = process.env.DSH_HOME;
  const savedTool = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
    setInstalledMany(['demo-team/lead', 'demo-team/member'], true);
    createTeam({ id: 'team-empty', name: 'Empty', memberPersonaIds: [] }, { table: loadCache().personas });
    const harness = mainHarness(root);
    harness.selectTeam('team-empty');
    const run = args => harness.personasTool.execute(args, { agent: { session: harness.session } });

    await assert.rejects(
      () => run({ action: 'use', personas: ['demo-team/'] }),
      error => {
        assert.doesNotMatch(error.message, /demo-team\/lead/);
        assert.doesNotMatch(error.message, /demo-team\/member/);
        assert.doesNotMatch(error.message, /候选/);
        assert.doesNotMatch(error.message, /\b2\b/);
        return true;
      },
    );
    assert.match(String(await run({ action: 'status' })), /队列为空/);
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedTool;
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('appendPluginRecord 同步抛错时返回 false，不把异常抛给调用方', async () => {
  const source = readFileSync(new URL('../src/host/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('  async function appendRecord(');
  const end = source.indexOf('  const service = new PersonaService(');
  assert.ok(start !== -1 && end > start, 'appendRecord 源码切片定位失败');
  const warnings = [];
  const flushed = [];
  const ctx = {
    logger: { warn: message => warnings.push(message) },
    get: key => key === 'sessions' ? { get: () => ({}), flush: session => flushed.push(session) } : undefined,
  };
  const appendRecord = new Function('readOptional', 'resolveDshModule', 'ctx',
    `${source.slice(start, end)}\nreturn appendRecord;`)(
    (context, key) => context.get(key),
    () => ({ appendPluginRecord: () => { throw new Error('record store offline'); } }),
    ctx,
  );
  assert.equal(await appendRecord('s1', SELECTION_RECORD, { personaId: null }), false);
  assert.equal(flushed.length, 0, '写失败不应继续 flush');
  assert.equal(warnings.length, 1);
});

test('writeJson 先序列化再 rename：序列化抛错时原文件完好且不留 .tmp', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  writeJson(file, { version: 2, personas: { a: { id: 'a' } } });
  const good = readFileSync(file, 'utf8');
  const circular = {};
  circular.self = circular;
  assert.throws(() => writeJson(file, circular), /circular|Converting/i);
  assert.equal(readFileSync(file, 'utf8'), good, '原文件必须仍是上一次可解析的内容');
  assert.equal(readdirSync(root).some(name => name.endsWith('.tmp')), false, '不得残留 .tmp');
});

test('index.json 损坏时 saveCache 拒绝覆盖，并留下取证副本', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  const broken = '{ "version": 2, "personas": ';
  writeFileSync(file, broken, 'utf8');
  invalidateCache(file);
  assert.throws(() => saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }), { file }), /损坏或版本不符/);
  assert.equal(readFileSync(file, 'utf8'), broken, '损坏文件必须原样保留，不能以空表重写');
  const backups = readdirSync(join(root, 'backups')).filter(name => name.startsWith('index-corrupt-'));
  assert.equal(backups.length, 1);
  assert.equal(readFileSync(join(root, 'backups', backups[0]), 'utf8'), broken);
});

test('backupCache 只保留最近 20 份备份，取证副本不参与裁剪', () => {
  const { root } = fixture();
  const file = join(root, 'index.json');
  writeJson(file, { version: 2, personas: {} });
  const dir = join(root, 'backups');
  mkdirSync(dir, { recursive: true });
  const base = 1_700_000_000_000;
  for (let i = 0; i < 25; i += 1) writeFileSync(join(dir, `index-${base + i}.json`), '{}', 'utf8');
  writeFileSync(join(dir, `index-corrupt-${base}.json`), '{}', 'utf8');
  backupCache({ file });
  const names = readdirSync(dir).sort();
  assert.equal(names.filter(name => /^index-\d+\.json$/.test(name)).length, 20);
  assert.equal(names.includes(`index-corrupt-${base}.json`), true);
});

test('assignPersona 同值重复调用不重写文件', () => {
  const { root } = fixture();
  const file = join(root, 'assignments.json');
  // 手工写成紧凑格式：只要被重写一次，内容就会变成 writeJson 的 2 空格缩进版。
  const compact = JSON.stringify({ version: 1, assignments: { 'child-a': 'demo-team/lead' } });
  writeFileSync(file, compact, 'utf8');
  assignPersona('child-a', 'demo-team/lead', { file });
  assert.equal(readFileSync(file, 'utf8'), compact, '同值分配不得重写文件');
  assignPersona('child-a', 'demo-team/member', { file });
  assert.equal(assignedPersona('child-a', { file }), 'demo-team/member');
});

test('外部技能缓存带 TTL：会话中新装的技能不必重启即可见', () => {
  const root = mkdtempSync(join(tmpdir(), 'wbp-skills-'));
  const savedRoots = process.env.WB_EXTRA_SKILLS_ROOTS;
  const realNow = Date.now;
  process.env.WB_EXTRA_SKILLS_ROOTS = root;
  try {
    mkdirSync(join(root, 'alpha'), { recursive: true });
    writeFileSync(join(root, 'alpha', 'SKILL.md'), '---\nname: alpha\ndescription: "A"\n---\n\nbody\n');
    const persona = name => ({ id: 'p', prompt: 'x', allow: [name], skills: [] });
    assert.match(personaText(persona('alpha')), /alpha/);
    mkdirSync(join(root, 'beta'), { recursive: true });
    writeFileSync(join(root, 'beta', 'SKILL.md'), '---\nname: beta\ndescription: "B"\n---\n\nbody\n');
    assert.doesNotMatch(personaText(persona('beta')), /beta/, 'TTL 内沿用缓存');
    Date.now = () => realNow() + 10 * 60_000;
    assert.match(personaText(persona('beta')), /beta/, '过期后必须重新扫描');
  } finally {
    Date.now = realNow;
    if (savedRoots === undefined) delete process.env.WB_EXTRA_SKILLS_ROOTS;
    else process.env.WB_EXTRA_SKILLS_ROOTS = savedRoots;
    rmSync(root, { recursive: true, force: true });
  }
});

test('市场解包失败不得删缓存：原目录与 index.json 的用户设置全部保留', async () => {
  const cacheRoot = join(dataDir(), 'market-cache');
  rmSync(cacheRoot, { recursive: true, force: true });
  const destDir = join(cacheRoot, 'demo-market');
  const plugin = join(destDir, 'plugins', 'demo-team');
  mkdirSync(join(plugin, '.codebuddy-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'agents'), { recursive: true });
  writeFileSync(join(plugin, '.codebuddy-plugin', 'plugin.json'), JSON.stringify({ name: 'demo-team', expertType: 'team', agents: ['./agents/lead.md'] }));
  writeFileSync(join(plugin, 'agents', 'lead.md'), '---\nname: lead\ndescription: "Lead"\n---\n\n# Lead\n\n你是市场队长。\n');
  const market = scanMarketCache({ readPlugin });
  assert.equal(market.length, 1);
  const id = market[0].id;
  const file = join(dataDir(), 'index.json');
  saveCache(market, { file });
  const table = loadCache({ file }).personas;
  table[id] = { ...table[id], installed: true, allow: [], promptOverride: '用户改过的提示词' };
  writeJson(file, { version: 2, personas: table });

  const savedFetch = globalThis.fetch;
  const savedTimeout = AbortSignal.timeout;
  globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from('not a zip at all'), headers: { get: () => null } });
  // AbortSignal.timeout 的定时器会把进程多留 30 秒；fetch 已被替身，信号没有意义。
  AbortSignal.timeout = () => undefined;
  try {
    assert.equal(await syncMarketplace({ name: 'demo-market', url: 'https://example.invalid/x.zip' }), 'failed');
  } finally {
    globalThis.fetch = savedFetch;
    AbortSignal.timeout = savedTimeout;
  }
  assert.equal(existsSync(join(destDir, 'plugins', 'demo-team', 'agents', 'lead.md')), true, '解包失败必须保留原缓存目录');
  assert.equal(existsSync(join(cacheRoot, 'demo-market.tmp')), false, '失败后不得残留中间目录');
  // 重扫落盘（等价于下一次 import）后，用户设置仍在。
  saveCache(scanMarketCache({ readPlugin }), { file });
  const after = loadCache({ file }).personas[id];
  assert.equal(after.installed, true);
  assert.deepEqual(after.allow, []);
  assert.equal(after.promptOverride, '用户改过的提示词');
  rmSync(cacheRoot, { recursive: true, force: true });
});

test('同一市场并发同步只发一次网络请求', async () => {
  const cacheRoot = join(dataDir(), 'market-cache');
  rmSync(cacheRoot, { recursive: true, force: true });
  const savedFetch = globalThis.fetch;
  const savedTimeout = AbortSignal.timeout;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: true, status: 304, headers: { get: () => null } }; };
  AbortSignal.timeout = () => undefined;
  try {
    const entry = { name: 'race-market', url: 'https://example.invalid/x.zip' };
    const results = await Promise.all([syncMarketplace(entry), syncMarketplace(entry), syncMarketplace(entry)]);
    assert.deepEqual(results, ['cached', 'cached', 'cached']);
    assert.equal(calls, 1, '并发同步必须复用同一个 Promise');
  } finally {
    globalThis.fetch = savedFetch;
    AbortSignal.timeout = savedTimeout;
    rmSync(cacheRoot, { recursive: true, force: true });
  }
});

test('PersonaService 不再暴露既无 Remote 描述符也无调用者的团队写方法', () => {
  const service = new PersonaService(new Map(), {});
  for (const method of ['createTeam', 'updateTeam', 'deleteTeam']) {
    assert.equal(method in service, false, `${method} 无 Remote 描述符也无生产调用者，按死代码删除`);
  }
  for (const descriptor of remote.descriptors) {
    assert.equal(typeof service[descriptor.method], 'function', `${descriptor.method} 有描述符但服务上没有实现`);
  }
});

test('团队编辑走用户管理 Remote，并沿用已入库成员与版本冲突校验', () => {
  const methods = new Set(remote.descriptors.map(descriptor => descriptor.method));
  for (const method of ['userCreateTeam', 'userUpdateTeam', 'userDeleteTeam']) {
    assert.equal(methods.has(method), true, `${method} 必须声明 Remote 描述符`);
  }
  const savedHome = process.env.DSH_HOME;
  process.env.DSH_HOME = TEST_DSH_HOME;
  try {
    const table = [
      { id: 'p/installed', name: 'Installed', installed: true },
      { id: 'p/not-installed', name: 'Not installed', installed: false },
    ];
    saveCache(table);
    const service = new PersonaService(new Map());
    const created = service.userCreateTeam('Alpha', ['p/installed']);
    assert.deepEqual(created.memberPersonaIds, ['p/installed']);
    assert.equal(created.version, 1);
    assert.throws(() => service.userCreateTeam('Invalid', ['p/not-installed']), /not installed/);
    const updated = service.userUpdateTeam(created.id, 'Beta', ['p/installed'], created.version);
    assert.equal(updated.name, 'Beta');
    assert.equal(updated.version, 2);
    assert.throws(() => service.userUpdateTeam(created.id, 'Stale', ['p/installed'], created.version), /version conflict/);
    assert.throws(() => service.userUpdateTeam(created.id, 'Invalid', ['p/not-installed'], updated.version), /not installed/);
    assert.equal(service.userDeleteTeam(created.id, updated.version), null);
    assert.deepEqual(service.listTeams(), []);
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
  }
});
