import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function drawerHarness(path, overrides = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const drawerSource = source.slice(source.indexOf('    function SkillsDrawer('), source.indexOf('    function PersonaPage('));
  const state = [], effects = [], nodes = [];
  let cursor = 0;
  const drawer = new Function('useState', 'useEffect', 'h', 'SKILL_SOURCES', 'ICONS', 'unwrap', `${drawerSource}; return SkillsDrawer;`)(
    initial => {
      const index = cursor++;
      if (!(index in state)) state[index] = index in overrides ? overrides[index] : typeof initial === 'function' ? initial() : initial;
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
    },
    effect => effects.push(effect),
    (tag, props, ...children) => { const node = { tag, props, children }; nodes.push(node); return node; },
    [['external', '外部技能']],
    {},
    response => {
      if (response !== null && typeof response === 'object' && 'ok' in response) {
        if (response.ok !== true) throw new Error(response.error?.message ?? 'remote call failed');
        return response.value;
      }
      return response;
    },
  );
  return {
    effects, nodes,
    render(props = {}) {
      cursor = 0;
      nodes.length = 0;
      return drawer({ persona: { id: 'test', name: 'test', allow: null, tools: null, skillNames: [] }, ...props });
    },
  };
}

function pageHarness(personas, overrides = {}, path = '../src/client.js') {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const pageSource = source.slice(source.indexOf('    function PersonaPage('), source.indexOf('    function PersonaHero('));
  const values = { 0: { personas, installedCount: personas.filter(p => p.installed).length }, 1: false, ...overrides };
  const refs = {};
  let cursor = 0;
  const nodes = [];
  const page = new Function('useState', 'useEffect', 'useRef', 'h', 'ICONS', 'unwrap', `${pageSource}; return PersonaPage;`)(
    initial => { const i = cursor++; return [i in values ? values[i] : typeof initial === 'function' ? initial() : initial, () => {}]; },
    () => {},
    initial => { const i = cursor++; return i in refs ? refs[i] : (refs[i] = { current: initial }); },
    (tag, props, ...children) => { const node = { tag, props, children }; nodes.push(node); return node; },
    {}, value => value,
  );
  return { nodes, values, render: props => { cursor = 0; nodes.length = 0; return page(props); } };
}

function teamEditorHarness(personas, teams, api, path) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const pageSource = source.slice(source.indexOf('    function PersonaPage('), source.indexOf('    function PersonaHero('));
  const values = { 0: { personas, installedCount: personas.filter(persona => persona.installed).length }, 1: false, 10: teams };
  const refs = [];
  let cursor = 0;
  let refCursor = 0;
  const nodes = [];
  const page = new Function('useState', 'useEffect', 'useRef', 'h', 'ICONS', 'unwrap', `${pageSource}; return PersonaPage;`)(
    initial => {
      const index = cursor++;
      if (!(index in values)) values[index] = typeof initial === 'function' ? initial() : initial;
      return [values[index], next => { values[index] = typeof next === 'function' ? next(values[index]) : next; }];
    },
    () => {},
    initial => { const index = refCursor++; return refs[index] ??= { current: initial }; },
    (tag, props, ...children) => { const node = { tag, props, children }; nodes.push(node); return node; },
    {},
    response => {
      if (response !== null && typeof response === 'object' && 'ok' in response) {
        if (!response.ok) throw new Error(response.error?.message ?? 'remote call failed');
        return response.value;
      }
      return response;
    },
  );
  return {
    nodes,
    render(props = {}) { cursor = 0; refCursor = 0; nodes.length = 0; return page({ connect: async () => api, ...props }); },
  };
}

function nodeText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  return node?.children ? node.children.map(nodeText).join('') : '';
}

// 代次守卫用例需要真实 state/ref 与多次重叠 run，静态 overrides 的 pageHarness 表达不了。
function pageRaceHarness() {
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8');
  const pageSource = source.slice(source.indexOf('    function PersonaPage('), source.indexOf('    function PersonaHero('));
  const values = { 0: null, 1: true, 2: '', 3: '', 4: 'mine', 5: '', 6: null, 7: false, 8: new Set(), 9: 'expert' };
  const refs = [];
  let cursor = 0;
  let nodes = [];
  const page = new Function('useState', 'useEffect', 'useRef', 'h', 'ICONS', 'unwrap', `${pageSource}; return PersonaPage;`)(
    initial => {
      const i = cursor++;
      if (!(i in values)) values[i] = typeof initial === 'function' ? initial() : initial;
      return [values[i], value => { values[i] = typeof value === 'function' ? value(values[i]) : value; }];
    },
    () => {},
    initial => { const i = cursor++; return i in refs ? refs[i] : (refs[i] = { current: initial }); },
    (tag, props, ...children) => { const node = { tag, props, children }; nodes.push(node); return node; },
    {}, value => value,
  );
  return {
    values,
    nodes: () => nodes,
    render: props => { cursor = 0; nodes = []; return page(props); },
  };
}

test('技能抽屉保持23/4/继承/无技能，保存不把空勾选扩大为继承', async () => {
  for (const path of ['../src/client.js', '../lib/client.js']) {
    for (const count of [23, 4, null, 0]) {
      const names = Array.from({ length: count ?? 0 }, (_, i) => `skill-${i}`);
      const allow = count === null ? null : names;
      const harness = drawerHarness(path);
      let saved;
      const props = { persona: { id: 'test', name: 'Test', allow, tools: null, skillNames: names },
        onSave: async (_id, value) => { saved = value.allow; }, onClose: () => {} };
      harness.render(props);
      const checkbox = harness.nodes.find(n => n.tag === 'input' && n.props?.type === 'checkbox');
      assert.equal(checkbox.props.checked, count === null);
      const text = JSON.stringify(harness.nodes);
      if (count !== null) assert.ok(text.includes(`（${count}/0）`));
      await harness.nodes.find(n => n.tag === 'form').props.onSubmit({ preventDefault() {} });
      assert.deepEqual(saved, allow, `${path}: ${count}`);
    }
  }
});

test('未入库 custom 人设也有配置入口，非 custom 未入库人设仍只有入库入口', () => {
  const personas = [
    { id: 'custom', plugin: 'custom-pack', name: 'Custom', displayName: 'Custom', expertType: 'agent', marketplace: 'custom', installed: false, allow: null, skillNames: [] },
    { id: 'market', plugin: 'market-pack', name: 'Market', displayName: 'Market', expertType: 'agent', marketplace: 'official', installed: false, allow: null, skillNames: [] },
  ];
  const harness = pageHarness(personas, { 4: 'market' });
  harness.render({ connect: async () => ({}) });
  assert.ok(harness.nodes.some(node => node.props?.['aria-label'] === '设置 custom 的可见技能'), 'custom 人设应可在入库前打开配置');
  assert.equal(harness.nodes.filter(node => node.props?.['aria-label'] === '设置 market 的可见技能').length, 0, '非 custom 未入库人设不应提前显示配置入口');
});

test('expert tabs use expertType, and filtered team actions include every member', async () => {
  const personas = [
    { id: 'solo', plugin: 'solo', name: 'Solo', displayName: 'Solo', teamName: 'Not a team', expertType: 'agent', installed: true, allow: null, skillNames: [] },
    ...['alpha', 'beta'].map(name => ({ id: `team/${name}`, plugin: 'team', name, displayName: name, expertType: 'team', teamName: 'Team', installed: false, skillNames: [] })),
  ];
  const expert = pageHarness(personas);
  expert.render({ connect: async () => ({}) });
  assert.equal(expert.nodes.filter(n => n.props?.className === 'wp-row').length, 1);
  const calls = [];
  const team = pageHarness(personas, { 3: 'alpha', 4: 'market', 9: 'team' });
  team.render({ connect: async () => ({ userSetInstalledMany: (...args) => { calls.push(args); return {}; }, list: () => ({ personas }) }) });
  team.nodes.find(n => n.props?.['aria-label'] === '整团入库 team（2 个待入库）').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [[['team/alpha', 'team/beta'], true]]);
});

test('团队卡：部分入库时只装剩余成员，展开列出全部成员（卡 cdad05e8）', async () => {
  const personas = ['alpha', 'beta', 'gamma'].map((name, index) => ({
    id: `team/${name}`, plugin: 'team', name, displayName: name,
    expertType: 'team', teamName: 'Team', installed: index === 0, allow: null, skillNames: [],
  }));
  const calls = [];
  const team = pageHarness(personas, { 8: new Set(['team']), 9: 'team' });
  team.render({ connect: async () => ({ userSetInstalledMany: (...args) => { calls.push(args); return {}; }, list: () => ({ personas }) }) });
  const text = JSON.stringify(team.nodes);
  assert.ok(text.includes('3 人 · 1 已入库'), 'team header counts the whole team');
  assert.ok(text.includes('入库剩余（2）'), 'partial install offers the remaining members only');
  const button = team.nodes.find(n => n.props?.['aria-label'] === '整团入库 team（2 个待入库）');
  assert.ok(button, 'team action must not claim the whole team is uninstalled');
  button.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [[['team/beta', 'team/gamma'], true]]);
  const nested = team.nodes.filter(n => n.props?.className === 'wp-row nested');
  assert.deepEqual(nested.map(n => n.props.key), ['team/alpha', 'team/beta', 'team/gamma'], 'every team member is listed once expanded');
});

for (const path of ['../src/client.js', '../lib/client.js']) {
  test(`${path} persona settings drawer renders without undefined model state`, () => {
    const harness = drawerHarness(path);
    assert.equal(harness.render()[1].props.className, 'wp-drawer');
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\.wp-checks\{[^}]*max-height:260px/, 'drawer lists must not retain the old height cap');
    const drawerCss = source.match(/\.wp-drawer\{([^}]+)\}/)?.[1];
    assert.ok(drawerCss, 'drawer styles must exist');
    for (const declaration of ['right:0', 'top:0', 'bottom:0', 'left:auto', 'width:min(980px,96vw)', 'max-width:100vw', 'border-left:', 'box-shadow:']) {
      assert.ok(drawerCss.includes(declaration), `right drawer requires ${declaration}`);
    }
    assert.doesNotMatch(drawerCss, /inset:/, 'drawer must not cover the full window');
    assert.doesNotMatch(source, /@container \(max-width:820px\)/, '560px drawer keeps two columns');
  });
}

test('drawer filters and alphabetizes skills, groups tools by declared source', () => {
  const harness = drawerHarness('../lib/client.js', {
    0: [
      { name: 'zeta', description: 'target', source: 'external' },
      { name: 'bravo', description: 'other', source: 'external' },
      { name: 'alpha', description: 'target', source: 'external' },
    ],
    1: false, 2: new Set(['zeta']), 3: 'TARGET',
    5: [{ name: 'zTool' }, { name: 'aTool' }, { name: 'bTool' }],
    6: false, 7: new Set(['zTool']), 8: 'tool',
  });
  harness.render();
  const list = key => harness.nodes.find(node => node.props?.className === 'wp-checks' && node.props.key === key).children[0].filter(node => node?.tag === 'label').map(node => node.props.key);
  assert.deepEqual(list('list'), ['external:alpha', 'external:zeta']);
  assert.ok(harness.nodes.some(node => node.props?.className === 'wp-grouphead' && node.children[0] === '来源未声明'));
  assert.deepEqual(list('tlist'), ['aTool', 'bTool', 'zTool']);
});

test('drawer fills provider options from the llm listProviders result', async () => {
  const harness = drawerHarness('../lib/client.js');
  // Remote 调用返回 {ok,value} 信封（dsh-api-gateway client/index.ts:465），不是裸数组。
  const connectLlm = async () => ({ listProviders: async () => ({ ok: true, value: [{ id: 'actual-provider', name: '实际供应商' }] }) });
  harness.render({ connectLlm });
  harness.effects[2]();
  await new Promise(resolve => setImmediate(resolve));
  harness.render({ connectLlm });
  assert.ok(harness.nodes.some(node => node.tag === 'option' && node.props?.value === 'actual-provider' && node.children[0] === '实际供应商'));
});

// 回归：失败信封不得渲染出选项，抽屉走显式降级文案而非静默假成功。
test('drawer degrades explicitly when listProviders returns a failure envelope', async () => {
  const harness = drawerHarness('../lib/client.js');
  const connectLlm = async () => ({ listProviders: async () => ({ ok: false, error: { message: 'llm offline' } }) });
  harness.render({ connectLlm });
  harness.effects[2]();
  await new Promise(resolve => setImmediate(resolve));
  harness.render({ connectLlm });
  assert.ok(!harness.nodes.some(node => node.tag === 'option' && node.props?.value === 'actual-provider'));
  assert.ok(harness.nodes.some(node => typeof node.children?.[0] === 'string' && node.children[0].includes('模型目录不可用')));
});

// 回归：装配期样式注入（修复 hero 槽菜单无 CSS 时平铺重叠压住 composer 的 bug）。
for (const path of ['../src/client.js', '../lib/client.js']) {
  test(`${path} injects plugin css during apply(), not only from PersonaPage`, () => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const applySource = source.slice(source.indexOf('function apply(ctx)'), source.indexOf('return { name:', source.indexOf('function apply(ctx)')));
    assert.ok(applySource, 'apply() body must be extractable');
    assert.match(applySource, /injectStyle\(\)/, 'apply() must call injectStyle() so hero/header slots get styles before any render');
    // 每个槽组件的数据源仍是 PersonaPage 无关的：hero 槽组件本体不得依赖页面级副作用。
    const heroSource = source.slice(source.indexOf('function PersonaHero('), source.indexOf('function PersonaBadge('));
    assert.ok(heroSource, 'PersonaHero must be extractable');
  });
}

// 回归：新建会话 hero 人设选择器必须把专家团与专家分区显示（卡 61569f7e）。
// list() 已下发 expertType（来自 persona.group.type）与 teamName，客户端据此分组，
// 不引入新的 Remote 面，也不依赖未实现的团队硬边界。
function heroHarness(personas, overrides = {}) {
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8');
  const heroSource = source.slice(source.indexOf('    function PersonaHero('), source.indexOf('    function PersonaBadge('));
  const values = { 0: false, 1: personas, 2: '', ...overrides };
  const nodes = [];
  let cursor = 0;
  const hero = new Function('useState', 'useEffect', 'useRef', 'h', 'unwrap', `${heroSource}; return PersonaHero;`)(
    initial => { const i = cursor++; return [i in values ? values[i] : typeof initial === 'function' ? initial() : initial, value => { values[i] = typeof value === 'function' ? value(values[i]) : value; }]; },
    () => {},
    () => ({ current: null }),
    (tag, props, ...children) => { const node = { tag, props, children }; nodes.push(node); return node; },
    value => {
      if (value !== null && typeof value === 'object' && 'ok' in value) {
        if (value.ok !== true) throw new Error(value.error?.message ?? 'remote call failed');
        return value.value;
      }
      return value;
    },
  );
  return {
    nodes,
    render(props = {}) {
      cursor = 0;
      nodes.length = 0;
      return hero({ sessionId: 'session-1', connect: async () => ({}), ...props });
    },
  };
}

test('hero 人设选择器把专家团与专家分区显示', () => {
  const personas = [
    { id: 'solo/expert', name: 'expert', displayName: '单干专家', expertType: 'agent', teamName: 'not-a-team', installed: true },
    { id: 'team/a', name: 'a', displayName: '团成员A', expertType: 'team', teamName: '交付专家团', installed: true },
    { id: 'team/b', name: 'b', displayName: '团成员B', expertType: 'team', teamName: '交付专家团', installed: true },
  ];
  const harness = heroHarness(personas, { 0: true });
  harness.render();
  const headers = harness.nodes.filter(n => n.props?.className === 'wp-hero-group').map(n => n.children[0]);
  assert.deepEqual(headers, ['专家团（2）', '专家（1）'], '团队段必须排在专家段之前且各自带计数');
  const order = harness.nodes
    .filter(n => typeof n.props?.className === 'string' && n.props.className.startsWith('wp-hero-item') && n.props.key !== undefined)
    .map(n => [n.props['data-persona-kind'], n.props.key]);
  assert.deepEqual(order, [['team', 'team/a'], ['team', 'team/b'], ['agent', 'solo/expert']], '分区顺序必须与段标题一致');
});

test('hero 人设选择器只有专家时不渲染空的专家团段', () => {
  const harness = heroHarness([
    { id: 'solo/expert', name: 'expert', displayName: '单干专家', expertType: 'agent', installed: true },
  ], { 0: true });
  harness.render();
  assert.deepEqual(harness.nodes.filter(n => n.props?.className === 'wp-hero-group').map(n => n.children[0]), ['专家（1）']);
});

// 卡 61569f7e 第 1 项：新建对话 hero 必须接入真实 teams.json 专家团并展示成员。
test('hero 人设选择器展示真实专家团与成员，同时保留专家团/专家分区', () => {
  const personas = [
    { id: 'team/lead', name: 'lead', displayName: '团长', expertType: 'team', teamName: 'Alpha 交付团', installed: true },
    { id: 'team/qa', name: 'qa', displayName: '验收员', expertType: 'agent', teamName: 'Alpha 交付团', installed: true },
    { id: 'solo/other', name: 'other', displayName: '路人', expertType: 'agent', teamName: '', installed: true },
  ];
  const teams = [
    { id: 'alpha', name: 'Alpha 交付团', memberPersonaIds: ['team/lead', 'team/qa'], availableMemberIds: ['team/lead', 'team/qa'], unavailableMemberIds: [], version: 1 },
    { id: 'beta', name: 'Beta 交付团', memberPersonaIds: ['team/missing'], availableMemberIds: [], unavailableMemberIds: ['team/missing'], version: 1 },
  ];
  const harness = heroHarness(personas, { 0: true, 3: teams });
  harness.render({
    useProjection: key => key === 'workbuddyTeam' ? { teamId: 'alpha' } : (key === 'workbuddyPersona' ? { personaId: 'team/lead' } : undefined),
  });
  const teamButtons = harness.nodes.filter(node => node.props?.['data-team-id'] !== undefined && node.tag === 'button');
  assert.deepEqual(teamButtons.map(node => node.props['data-team-id']), ['alpha', 'beta']);
  assert.equal(teamButtons[0].children[0].children[0], 'Alpha 交付团');
  const memberButtons = harness.nodes.filter(node => node.props?.['data-member-id'] !== undefined && node.tag === 'button');
  assert.deepEqual(memberButtons.map(node => node.props['data-member-id']), ['team/lead', 'team/qa']);
  assert.deepEqual(memberButtons.map(node => node.children[0].children[0]), ['团长', '验收员']);
  const headers = harness.nodes.filter(node => node.props?.className === 'wp-hero-group').map(node => node.children[0]);
  assert.ok(headers.includes('专家团（1）') && headers.includes('专家（2）'), `分区仍需保留：${headers}`);
  const trigger = harness.nodes.find(node => node.props?.['aria-label'] === '选择主会话人设');
  assert.ok(trigger.children[0].includes('Alpha 交付团') && trigger.children[0].includes('2'), `触发器需要展示所选团与可用成员数：${trigger.children[0]}`);
});

test('hero 选择专家团只保存 teamId，不清空已选人设', async () => {
  const calls = [];
  const harness = heroHarness([
    { id: 'team/lead', name: 'lead', displayName: '团长', expertType: 'team', installed: true },
  ], {
    0: true,
    3: [{ id: 'alpha', name: 'Alpha 交付团', memberPersonaIds: ['team/lead'], availableMemberIds: ['team/lead'], unavailableMemberIds: [], version: 1 }],
  });
  const api = {
    selectTeam: async (sessionId, teamId) => { calls.push(['selectTeam', sessionId, teamId]); return { ok: true, value: null }; },
    selectPersona: async (sessionId, personaId) => { calls.push(['selectPersona', sessionId, personaId]); return { ok: true, value: null }; },
  };
  harness.render({
    connect: async () => api,
    useProjection: key => key === 'workbuddyTeam' ? { teamId: null } : { personaId: 'team/lead' },
  });
  const team = harness.nodes.find(node => node.props?.['data-team-id'] === 'alpha');
  assert.ok(team, '必须渲染真实团队选项');
  team.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['selectTeam', 'session-1', 'alpha']]);
});

test('hero 点击团队成员使用 selectPersona 设置成员', async () => {
  const calls = [];
  const harness = heroHarness([
    { id: 'team/lead', name: 'lead', displayName: '团长', expertType: 'team', installed: true },
    { id: 'team/qa', name: 'qa', displayName: '验收员', expertType: 'agent', installed: true },
  ], {
    0: true,
    3: [{ id: 'alpha', name: 'Alpha 交付团', memberPersonaIds: ['team/lead', 'team/qa'], availableMemberIds: ['team/lead', 'team/qa'], unavailableMemberIds: [], version: 1 }],
  });
  const api = {
    selectPersona: async (sessionId, personaId) => { calls.push(['selectPersona', sessionId, personaId]); return { ok: true, value: null }; },
  };
  harness.render({
    connect: async () => api,
    useProjection: key => key === 'workbuddyTeam' ? { teamId: 'alpha' } : { personaId: 'team/lead' },
  });
  const member = harness.nodes.find(node => node.props?.['data-member-id'] === 'team/qa');
  assert.ok(member, '必须渲染团队成员选项');
  member.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['selectPersona', 'session-1', 'team/qa']]);
});

test('hero 切回全部人设调用 selectTeam(null)，保留人设记录', async () => {
  const calls = [];
  const harness = heroHarness([
    { id: 'team/lead', name: 'lead', displayName: '团长', expertType: 'team', installed: true },
  ], {
    0: true,
    3: [{ id: 'alpha', name: 'Alpha 交付团', memberPersonaIds: ['team/lead'], availableMemberIds: ['team/lead'], unavailableMemberIds: [], version: 1 }],
  });
  const api = {
    selectTeam: async (sessionId, teamId) => { calls.push(['selectTeam', sessionId, teamId]); return { ok: true, value: null }; },
    selectPersona: async (sessionId, personaId) => { calls.push(['selectPersona', sessionId, personaId]); return { ok: true, value: null }; },
  };
  harness.render({
    connect: async () => api,
    useProjection: key => key === 'workbuddyTeam' ? { teamId: 'alpha' } : { personaId: 'team/lead' },
  });
  const clear = harness.nodes.find(node => node.tag === 'button' && typeof node.children?.[0] === 'string' && node.children[0].includes('全部人设'));
  assert.ok(clear, '已选团时必须能切回全部人设');
  clear.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['selectTeam', 'session-1', null]]);
});

test('hero 无团时保持不渲染团队区与旧的选择人设行为', async () => {
  const calls = [];
  const harness = heroHarness([
    { id: 'solo/expert', name: 'expert', displayName: '单干专家', expertType: 'agent', installed: true },
  ], { 0: true, 3: [] });
  const api = {
    selectPersona: async (sessionId, personaId) => { calls.push(['selectPersona', sessionId, personaId]); return { ok: true, value: null }; },
  };
  harness.render({
    connect: async () => api,
    useProjection: key => key === 'workbuddyTeam' ? { teamId: null } : { personaId: null },
  });
  assert.equal(harness.nodes.some(node => node.props?.['data-team-id'] !== undefined), false);
  assert.equal(harness.nodes.some(node => node.props?.['data-member-id'] !== undefined), false);
  assert.deepEqual(harness.nodes.filter(node => node.props?.className === 'wp-hero-group').map(node => node.children[0]), ['专家（1）']);
  const trigger = harness.nodes.find(node => node.props?.['aria-label'] === '选择主会话人设');
  assert.equal(trigger.children[0], '人设');
  const item = harness.nodes.find(node => node.tag === 'button' && node.props?.key === 'solo/expert');
  item.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['selectPersona', 'session-1', 'solo/expert']]);
});

test('hero 打开菜单时通过 Remote 读取 teams.json 列表', async () => {
  const calls = [];
  const api = {
    list: async () => { calls.push('list'); return { ok: true, value: { personas: [] } }; },
    listTeams: async () => { calls.push('listTeams'); return { ok: true, value: [{ id: 'alpha', name: 'Alpha 交付团', memberPersonaIds: [], availableMemberIds: [], unavailableMemberIds: [], version: 1 }] }; },
  };
  const props = {
    connect: async () => api,
    useProjection: key => key === 'workbuddyTeam' ? { teamId: null } : (key === 'workbuddyPersona' ? { personaId: null } : undefined),
  };
  const harness = heroHarness(null, { 0: false });
  harness.render(props);
  const trigger = harness.nodes.find(node => node.props?.['aria-label'] === '选择主会话人设');
  trigger.props.onClick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['list', 'listTeams']);
  harness.render(props);
  assert.ok(harness.nodes.some(node => node.props?.['data-team-id'] === 'alpha'));
});

test('设置页团队编辑器通过用户管理 Remote 完成建团、改名加成员与删除', async () => {
  for (const path of ['../src/client.js', '../lib/client.js']) {
    const personas = [
      { id: 'p/installed-a', name: 'a', displayName: '已入库甲', installed: true, allow: null },
      { id: 'p/installed-b', name: 'b', displayName: '已入库乙', installed: true, allow: null },
      { id: 'p/not-installed', name: 'c', displayName: '未入库丙', installed: false, allow: null },
    ];
    const calls = [];
    let teams = [];
    const api = {
      listTeams: async () => ({ ok: true, value: teams }),
      userCreateTeam: async (...args) => {
        calls.push(['create', ...args]);
        teams = [{ id: 'alpha', name: args[0], memberPersonaIds: args[1], availableMemberIds: args[1], version: 1 }];
        return { ok: true, value: teams[0] };
      },
      userUpdateTeam: async (...args) => {
        calls.push(['update', ...args]);
        teams = [{ ...teams[0], name: args[1], memberPersonaIds: args[2], availableMemberIds: args[2], version: 2 }];
        return { ok: true, value: teams[0] };
      },
      userDeleteTeam: async (...args) => {
        calls.push(['delete', ...args]);
        teams = [];
        return { ok: true, value: null };
      },
    };
    const harness = teamEditorHarness(personas, teams, api, path);
    const findButton = label => harness.nodes.find(node => node.tag === 'button' && nodeText(node) === label);
    const descendants = node => Array.isArray(node)
      ? node.flatMap(descendants)
      : node !== null && typeof node === 'object'
        ? [node, ...(node.children ?? []).flatMap(descendants)]
        : [];
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));

    harness.render();
    findButton('新建专家团').props.onClick();
    harness.render();
    let dialog = harness.nodes.find(node => node.props?.['aria-label'] === '编辑专家团');
    let dialogNodes = descendants(dialog);
    let checkboxes = dialogNodes.filter(node => node.tag === 'input' && node.props.type === 'checkbox');
    assert.equal(checkboxes.length, 2, `${path} 只应呈现已入库成员复选框`);
    const nameInput = dialogNodes.find(node => node.tag === 'input' && node.props.type !== 'checkbox');
    nameInput.props.onChange({ target: { value: 'Alpha' } });
    harness.render();
    dialog = harness.nodes.find(node => node.props?.['aria-label'] === '编辑专家团');
    dialogNodes = descendants(dialog);
    checkboxes = dialogNodes.filter(node => node.tag === 'input' && node.props.type === 'checkbox');
    checkboxes[0].props.onChange({ target: { checked: true } });
    harness.render();
    dialog = harness.nodes.find(node => node.props?.['aria-label'] === '编辑专家团');
    dialog.props.onSubmit({ preventDefault() {} });
    await tick();
    harness.render();
    assert.deepEqual(calls[0], ['create', 'Alpha', ['p/installed-a'], null]);
    assert.ok(harness.nodes.some(node => nodeText(node) === 'Alpha'));

    findButton('编辑').props.onClick();
    harness.render();
    dialog = harness.nodes.find(node => node.props?.['aria-label'] === '编辑专家团');
    dialogNodes = descendants(dialog);
    const editInput = dialogNodes.find(node => node.tag === 'input' && node.props.type !== 'checkbox');
    checkboxes = dialogNodes.filter(node => node.tag === 'input' && node.props.type === 'checkbox');
    assert.equal(checkboxes[0].props.checked, true);
    editInput.props.onChange({ target: { value: 'Beta' } });
    harness.render();
    dialog = harness.nodes.find(node => node.props?.['aria-label'] === '编辑专家团');
    dialogNodes = descendants(dialog);
    checkboxes = dialogNodes.filter(node => node.tag === 'input' && node.props.type === 'checkbox');
    checkboxes[1].props.onChange({ target: { checked: true } });
    harness.render();
    dialog = harness.nodes.find(node => node.props?.['aria-label'] === '编辑专家团');
    dialog.props.onSubmit({ preventDefault() {} });
    await tick();
    assert.deepEqual(calls[1], ['update', 'alpha', 'Beta', ['p/installed-a', 'p/installed-b'], 1]);

    const originalWindow = globalThis.window;
    globalThis.window = { confirm: () => true };
    try {
      harness.render();
      findButton('删除').props.onClick();
      await tick();
    } finally {
      if (originalWindow === undefined) delete globalThis.window;
      else globalThis.window = originalWindow;
    }
    assert.deepEqual(calls[2], ['delete', 'alpha', 2]);
    assert.deepEqual(teams, []);
  }
});

test('Remote 描述符包含 listTeams 与 selectTeam，客户端每个 api 方法都有描述符', async () => {
  const { remote } = await import('../src/remote.js');
  const byMethod = new Map(remote.descriptors.map(item => [item.method, item]));
  for (const method of ['listTeams', 'selectTeam', 'userCreateTeam', 'userUpdateTeam', 'userDeleteTeam']) assert.ok(byMethod.has(method), `缺少 ${method} 的 Remote 描述符`);
  const createTeam = byMethod.get('userCreateTeam');
  assert.deepEqual(createTeam.parameters.map(item => item.name), ['name', 'memberPersonaIds', 'id']);
  assert.deepEqual(createTeam.parameters[1].codec.create().parse(['a']), ['a']);
  assert.throws(() => createTeam.parameters[1].codec.create().parse(['', 1]));
  assert.equal(createTeam.parameters[2].codec.create().parse(null), null);
  const updateTeam = byMethod.get('userUpdateTeam');
  assert.deepEqual(updateTeam.parameters.map(item => item.name), ['id', 'name', 'memberPersonaIds', 'expectedVersion']);
  assert.equal(updateTeam.parameters[3].codec.create().parse(2), 2);
  assert.throws(() => updateTeam.parameters[3].codec.create().parse('2'));
  const deleteTeam = byMethod.get('userDeleteTeam');
  assert.deepEqual(deleteTeam.parameters.map(item => item.name), ['id', 'expectedVersion']);
  assert.equal(deleteTeam.parameters[1].codec.create().parse(null), null);
  assert.throws(() => deleteTeam.parameters[1].codec.create().parse('stale'));
  const selectTeam = byMethod.get('selectTeam');
  assert.deepEqual(selectTeam.parameters.map(item => item.name), ['sessionId', 'teamId']);
  const teamIdCodec = selectTeam.parameters[1].codec.create();
  assert.equal(teamIdCodec.parse(null), null);
  assert.equal(teamIdCodec.parse('alpha'), 'alpha');
  assert.throws(() => teamIdCodec.parse(3));
  const listTeamsResult = byMethod.get('listTeams').result.create();
  assert.throws(() => listTeamsResult.parse({}));
  const source = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8');
  const called = [...new Set([...source.matchAll(/\bapi\.([A-Za-z0-9_]+)\s*\(/g)].map(match => match[1]))];
  assert.ok(called.length > 5);
  const foreign = new Set(['listProviders']);
  for (const method of called.filter(name => !foreign.has(name))) assert.ok(byMethod.has(method), `api.${method} 缺少 Remote 描述符`);
});

test('PersonaPage 重叠 run 只接受最新代次：先发后到的列表与错误都不覆盖', async () => {
  const pending = [];
  const api = {
    userImport: async () => ({ ok: true, value: null }),
    list: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  };
  const harness = pageRaceHarness();
  const props = { connect: async () => api, connectLlm: async () => api };
  harness.render(props);
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const scanButton = () => harness.nodes().find(node => node.tag === 'button'
    && node.children.some(child => child === '扫描中…' || child === '重新扫描（含远程市场）'));

  scanButton().props.onClick(); // 第 1 代：先发
  await tick();
  assert.equal(pending.length, 1);
  scanButton().props.onClick(); // 第 2 代：后发
  await tick();
  assert.equal(pending.length, 2);

  // 后发的先到：列表按第 2 代落地。
  pending[1].resolve({ personas: [{ id: 'fresh', installed: true }], installedCount: 1 });
  await tick();
  assert.deepEqual(harness.values[0].personas.map(persona => persona.id), ['fresh']);
  assert.equal(harness.values[1], false);

  // 先发的后到：列表保持第 2 代结果，忙态不被旧代次改动。
  pending[0].resolve({ personas: [{ id: 'stale-a', installed: true }, { id: 'stale-b', installed: true }], installedCount: 2 });
  await tick();
  assert.deepEqual(harness.values[0].personas.map(persona => persona.id), ['fresh']);
  assert.equal(harness.values[1], false);

  // 第 3、4 代：旧代次失败既不能写 error，也不能解除新代次的忙态。
  scanButton().props.onClick();
  await tick();
  scanButton().props.onClick();
  await tick();
  pending[2].reject(new Error('旧代次失败'));
  await tick();
  assert.equal(harness.values[2], '');
  assert.equal(harness.values[1], true);
  pending[3].resolve({ personas: [{ id: 'fresh-2', installed: true }], installedCount: 1 });
  await tick();
  assert.equal(harness.values[2], '');
  assert.equal(harness.values[1], false);
});

const lcg = seed => { let state = seed >>> 0; return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; }; };

// ── 设置页分类栏：当前 tab 下数量为 0 的分类不显示 ──

const RAIL_LABELS = ['技术工程', '产品设计', '未分类'];
const RAIL_PERSONAS = [
  { id: 'eng-1', plugin: 'eng', displayName: '甲', categoryLabel: '技术工程', installed: true, allow: null, skillNames: [] },
  { id: 'eng-2', plugin: 'eng', displayName: '乙', categoryLabel: '技术工程', installed: false, allow: null, skillNames: [] },
  { id: 'design-1', plugin: 'design', displayName: '丙', categoryLabel: '产品设计', installed: false, allow: null, skillNames: [] },
  { id: 'free-1', plugin: 'free', displayName: '丁', installed: true, allow: null, skillNames: [] },
  ...['alpha', 'beta'].map(name => ({ id: `team/${name}`, plugin: 'team', name, displayName: name, expertType: 'team', teamName: '团', categoryLabel: '技术工程', installed: false, allow: null, skillNames: [] })),
  { id: 'team/gamma', plugin: 'team2', displayName: '戊', expertType: 'team', teamName: '团二', categoryLabel: '产品设计', installed: true, allow: null, skillNames: [] },
];
/** 分类栏每个按钮读成 [分类名, 数量, 是否选中]。 */
const railOf = nodes => nodes.find(node => node.tag === 'aside' && node.props?.['aria-label'] === '人设分类').children
  .flat(Infinity).filter(node => node?.tag === 'button')
  .map(node => [node.children[0], node.children[1].children[0], node.props.className.endsWith(' active')]);

for (const path of ['../src/client.js', '../lib/client.js']) {
  test(`${path} 「我的人设」分类栏不显示已入库数量为 0 的分类，数量按已入库计`, () => {
    const harness = pageHarness(RAIL_PERSONAS, {}, path);
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 2, true], ['技术工程', 1, false], ['未分类', 1, false]]);
  });

  test(`${path} 「市场」分类栏数量按当前类型的全部人设计`, () => {
    const harness = pageHarness(RAIL_PERSONAS, { 4: 'market' }, path);
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 4, true], ['技术工程', 2, false], ['产品设计', 1, false], ['未分类', 1, false]]);
  });

  test(`${path} 「专家团」分类栏按成员数统计，已入库数量为 0 的分类不显示`, () => {
    const harness = pageHarness(RAIL_PERSONAS, { 9: 'team' }, path);
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 1, true], ['产品设计', 1, false]]);
  });

  test(`${path} 已选分类的数量降到 0 时回退到「全部」，列表显示全部已入库人设`, () => {
    const harness = pageHarness(RAIL_PERSONAS, { 5: '产品设计' }, path);
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes).filter(([, , active]) => active), [['全部', 2, true]]);
    assert.equal(harness.nodes.filter(node => node.props?.className === 'wp-row').length, 2);
  });

  test(`${path} 四种空列表状态使用与筛选一致的引导文案`, () => {
    const mine = pageHarness([{ id: 'mine/a', name: '甲', displayName: '甲', installed: true, allow: null }], { 4: 'mine', 3: '不存在' }, path);
    mine.render({ connect: async () => ({}) });
    assert.ok(mine.nodes.some(node => nodeText(node).includes('当前筛选下没有已入库的人设')));

    const market = pageHarness([{ id: 'market/a', name: '甲', displayName: '甲', installed: true, allow: null }], { 4: 'market', 7: true }, path);
    market.render({ connect: async () => ({}) });
    assert.ok(market.nodes.some(node => nodeText(node).includes('当前筛选下没有匹配的人设')));

    const noMine = pageHarness([], {}, path);
    noMine.render({ connect: async () => ({}) });
    assert.ok(noMine.nodes.some(node => nodeText(node).includes('还没有导入任何人设')));
    const noMarket = pageHarness([], { 4: 'market' }, path);
    noMarket.render({ connect: async () => ({}) });
    assert.ok(noMarket.nodes.some(node => nodeText(node).includes('还没有导入任何人设')));
  });


  test(`${path} 「市场」勾选「忽略已入库」后分类数量按未入库人设计，数量为 0 的分类不显示，取消勾选恢复`, () => {
    const harness = pageHarness(RAIL_PERSONAS, { 4: 'market', 7: true }, path);
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 2, true], ['技术工程', 1, false], ['产品设计', 1, false]]);
    harness.values[7] = false;
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 4, true], ['技术工程', 2, false], ['产品设计', 1, false], ['未分类', 1, false]]);
    harness.values[9] = 'team';
    harness.values[7] = true;
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 2, true], ['技术工程', 2, false]]);
  });

  test(`${path} 「市场」勾选「忽略已入库」后已选分类降到 0 时回到「全部」，列表显示全部未入库人设`, () => {
    const harness = pageHarness(RAIL_PERSONAS, { 4: 'market', 7: true, 5: '未分类' }, path);
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes).filter(([, , active]) => active), [['全部', 2, true]]);
    assert.equal(harness.nodes.filter(node => node.props?.className === 'wp-row').length, 2);
  });

  test(`${path} 搜索框不改变分类数量`, () => {
    const harness = pageHarness(RAIL_PERSONAS, { 3: 'zzz' }, path);
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 2, true], ['技术工程', 1, false], ['未分类', 1, false]]);
    harness.values[4] = 'market';
    harness.values[7] = true;
    harness.render({ connect: async () => ({}) });
    assert.deepEqual(railOf(harness.nodes), [['全部', 2, true], ['技术工程', 1, false], ['产品设计', 1, false]]);
  });
}

test('属性：任意人设集合、类型、tab、「忽略已入库」与搜索词下，分类栏显示的分类当且仅当可见集合里数量不小于 1，数量不随搜索词变，「全部」恒在首位且恰有一个选中', () => {
  const random = lcg(0xd8756);
  const harness = pageHarness([], { 3: '', 5: '', 8: new Set() });
  const labelOf = persona => persona.categoryLabel || '未分类';
  const rows = () => harness.nodes.filter(node => node.props?.className === 'wp-row').length;
  const render = () => { harness.render({ connect: async () => ({}) }); return railOf(harness.nodes); };
  for (let round = 0; round < 400; round += 1) {
    const personas = Array.from({ length: Math.floor(random() * 12) }, (_, index) => ({
      id: `p${round}-${index}`, plugin: random() < 0.5 ? 'a' : 'b', displayName: `人设${index}`, allow: null,
      expertType: random() < 0.4 ? 'team' : 'agent',
      categoryLabel: random() < 0.2 ? '' : RAIL_LABELS[Math.floor(random() * RAIL_LABELS.length)],
      installed: random() < 0.5,
    }));
    const kind = random() < 0.5 ? 'expert' : 'team';
    const tab = random() < 0.5 ? 'mine' : 'market';
    const hide = random() < 0.5;
    const selected = random() < 0.4 ? RAIL_LABELS[Math.floor(random() * RAIL_LABELS.length)] : '';
    const needle = random() < 0.5 ? '' : random() < 0.5 ? '无匹配' : `人设${Math.floor(random() * 12)}`;
    harness.values[0] = { personas, installedCount: personas.filter(persona => persona.installed).length };
    harness.values[3] = needle;
    harness.values[4] = tab;
    harness.values[5] = selected;
    harness.values[7] = hide;
    harness.values[9] = kind;
    const rail = render();
    const pool = personas.filter(persona => kind === 'team' ? persona.expertType === 'team' : persona.expertType !== 'team');
    const visible = pool.filter(persona => tab === 'mine' ? persona.installed === true : !(hide && persona.installed === true));
    const inView = name => visible.filter(persona => labelOf(persona) === name).length;
    const where = `第 ${round} 轮（${kind} / ${tab} / 忽略已入库 ${hide} / 搜索「${needle}」/ 选中「${selected}」）`;
    assert.deepEqual(rail.map(([name, count]) => [name, count]),
      [['全部', visible.length], ...[...new Set(visible.map(labelOf))].map(name => [name, inView(name)])], where);
    for (const name of new Set(pool.map(labelOf))) assert.equal(rail.some(([label]) => label === name), inView(name) >= 1, `${where}：${name}`);
    const active = rail.filter(([, , isActive]) => isActive);
    assert.equal(active.length, 1, `${where}：恰有一个选中`);
    assert.deepEqual(active[0], selected !== '' && inView(selected) >= 1 ? [selected, inView(selected), true] : ['全部', visible.length, true], where);
    harness.values[3] = '';
    assert.deepEqual(render(), rail, `${where}：搜索词不改变分类栏`);
    if (kind === 'expert') {
      // 搜索为空时，点某个分类看到的行数等于分类栏上的数量。
      for (const [name, count] of rail) {
        harness.values[5] = name === '全部' ? '' : name;
        harness.render({ connect: async () => ({}) });
        assert.equal(rows(), count, `${where}：点「${name}」`);
      }
    }
  }
});
