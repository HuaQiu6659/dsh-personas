/**
 * persona-creator 模板自检：默认注入已移除；模板可按文档复制、扫描、配置并入库；
 * 署名与上游一致；方法技能覆盖映射表各阶段；调用示例与工具实际参数面一致；
 * 不变量核对脚本在其他人设与团队未变时通过、被改动时失败。
 * 运行：cd D:\WorkSpaces\dsh-plugins\dsh-personas && node --test --test-timeout=60000 test/persona-creator-template.test.mjs
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

import { PersonaService } from '../src/host/index.js';
import { loadCache, saveCache, scanWorkBuddy, setAllow, setTools } from '../src/host/workbuddy.js';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = join(pkgRoot, 'personas', 'persona-creator');
const id = 'persona-creator/persona-creator';
const upstreamCommit = '82d2921c52370f23f29086de81ccfb600939c037';
const agentText = () => readFileSync(join(pkg, 'agents', 'persona-creator.md'), 'utf8');
const skillText = () => readFileSync(join(pkg, 'skills', 'persona-method', 'SKILL.md'), 'utf8');

test('创建能力不再注入默认工具提示词与 preset', () => {
  const hostSource = readFileSync(join(pkgRoot, 'src', 'host', 'index.js'), 'utf8');
  assert.doesNotMatch(hostSource, /创作新人设/);
  assert.doesNotMatch(hostSource, /<dsh-home>\/personas\/custom/);
  const patch = readFileSync(join(pkgRoot, 'cordis.patch.yml'), 'utf8');
  assert.doesNotMatch(patch, /preset-persona|人设创作模式|创作新人设/);
  assert.match(patch, /- insert:\s*\n\s*- id: personas/);
});

test('persona-creator 模板可复制、扫描、配置并入库', () => {
  const root = mkdtempSync(join(tmpdir(), 'personas-template-'));
  const custom = join(root, 'personas', 'custom');
  const savedHome = process.env.DSH_HOME;
  mkdirSync(custom, { recursive: true });
  cpSync(join(pkgRoot, 'personas', 'persona-creator'), join(custom, 'persona-creator'), { recursive: true });
  process.env.DSH_HOME = root;
  try {
    const candidates = scanWorkBuddy({ home: root, custom });
    const persona = candidates.find(item => item.id === id);
    assert.ok(persona, '模板应被扫描为 custom 人设');
    assert.equal(persona.skills.length, 1);
    assert.equal(persona.skills[0].name, 'persona-method');
    assert.match(persona.skills[0].content, /Capture Intent/);
    assert.match(persona.prompt, /实际创建方法/);

    saveCache(candidates);
    const service = new PersonaService(new Map());
    // S2 删除入库闸门：custom 来源且未配置的人设经设置页路径直接入库
    service.userSetInstalled(id, true);
    setAllow(id, ['persona-method']);
    setTools(id, ['personas', 'read', 'write', 'edit', 'glob', 'grep']);
    const cached = loadCache().personas[id];
    assert.equal(cached.configured, true);
    assert.equal(cached.installed, true);
    assert.deepEqual(cached.tools, ['personas', 'read', 'write', 'edit', 'glob', 'grep']);

    const doc = readFileSync(join(pkgRoot, 'personas', 'README.md'), 'utf8');
    for (const step of [
      'Copy-Item',
      'personas(action:"import")',
      'personas(action:"configure"',
      'personas(action:"install"',
      'personas(action:"use"',
      '%USERPROFILE%\\.dsh\\personas\\custom\\',
      '会话技能总目录只表示可发现范围',
      '尚未完成真实 DSH 子代理端到端派发验证',
      'Apache-2.0',
    ]) {
      assert.ok(doc.includes(step), `README 缺少步骤或声明：${step}`);
    }

    const agent = agentText();
    const skill = skillText();
    for (const text of [agent, skill]) {
      assert.doesNotMatch(text, /~\/\.dsh\/personas\/custom/);
      assert.doesNotMatch(text, /personas status|personas list </);
      assert.match(text, /personas\(action:/);
      assert.match(text, /DSH/);
    }
    const license = readFileSync(join(pkg, 'LICENSE-APACHE-2.0.txt'), 'utf8');
    assert.match(license, /Apache License/);
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }
});

test('署名与上游一致：许可证逐字节相同，声明含仓库、路径、commit 与修改说明', () => {
  const license = readFileSync(join(pkg, 'LICENSE-APACHE-2.0.txt'));
  // 上游 skills/skill-creator/LICENSE.txt 在该提交的 git 对象 id：改动一个字节即失配。
  const blob = createHash('sha1').update(`blob ${license.length}\0`).update(license).digest('hex');
  assert.equal(blob, '7a4a3ea2424c09fbe48d455aed1eaa94d9124835');

  const notice = readFileSync(join(pkg, 'README.md'), 'utf8');
  for (const text of ['poteto/noodle', 'skills/skill-creator', upstreamCommit, 'Apache-2.0', '修改说明', '无隶属关系']) {
    assert.ok(notice.includes(text), `包内 README 缺少声明：${text}`);
  }
  for (const [name, text] of [['agents/persona-creator.md', agentText()], ['skills/persona-method/SKILL.md', skillText()]]) {
    assert.match(text, /poteto\/noodle/, `${name} 未注明上游仓库`);
    assert.match(text, /skills\/skill-creator/, `${name} 未注明上游路径`);
    assert.ok(text.includes(upstreamCommit), `${name} 未注明上游 commit`);
    assert.match(text, /Apache-2\.0/, `${name} 未注明许可证`);
    assert.match(text, /已按 DSH 人设格式修改/, `${name} 未声明已修改`);
  }
  for (const text of [notice, agentText(), skillText()]) {
    assert.doesNotMatch(text, /090b49ca/);
    assert.ok(text.includes(upstreamCommit), '模板声明必须使用许可证钉住的来源提交');
  }
});

test('方法技能覆盖映射表各阶段，创建入口按聊天创建页口径', () => {
  const manifest = JSON.parse(readFileSync(join(pkg, '.codebuddy-plugin', 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'persona-creator');
  assert.deepEqual(manifest.agents, ['./agents/persona-creator.md']);
  assert.deepEqual(manifest.skills, ['./skills/persona-method']);

  const skill = skillText();
  const sections = [
    '## 1. Capture Intent', '## 2. Interview and Research', '## 3. Write Draft', '## 4. 入库',
    '## 5. Test Cases 与对照', '## 6. 复核与迭代', '## 7. 选人测试', '## 8. 交付',
  ];
  const offsets = sections.map(section => skill.indexOf(section));
  assert.ok(offsets.every(offset => offset >= 0), `方法技能缺少阶段：${sections.filter((_, index) => offsets[index] < 0).join('、')}`);
  assert.deepEqual(offsets, [...offsets].sort((a, b) => a - b), '阶段顺序错乱');
  const section = title => {
    const from = skill.indexOf(title);
    const to = skill.indexOf('\n## ', from + 1);
    return skill.slice(from, to === -1 ? undefined : to);
  };
  const requireAll = (text, words, label) => {
    for (const word of words) assert.ok(text.includes(word), `${label} 缺少：${word}`);
  };
  requireAll(section('## 1. Capture Intent'), ['服务对象', '专业边界', '典型任务', '禁止事项', '交付格式', '是否建立派发测试', '草稿名或已有人设 id', '唯一来源'], 'Capture Intent');
  requireAll(section('## 2. Interview and Research'), ['误用场景', '相近人设', '证据要求', '研究只读', '不得执行 `import` / `configure` / `install`'], 'Interview and Research');
  requireAll(section('## 3. Write Draft'), ['.codebuddy-plugin/plugin.json', 'agents/<name>.md', 'frontmatter', '工作原则', '禁止事项', '输出纪律', 'skills/<skill-name>/SKILL.md', 'HISTORY.md'], 'Write Draft');
  requireAll(section('## 4. 入库'), ['没有写动作', '入库不等于入团', 'magpie/group/hard', 'magpie/group/easy'], '入库');
  requireAll(section('## 5. Test Cases 与对照'), ['可见面', '典型任务', '禁止事项', '误用场景', '对照', '只由主会话创建', '不得再派生代理', '未选人设、未选专家团', 'restrict-called-view-clean'], 'Test Cases 与对照');
  requireAll(section('## 6. 复核与迭代'), ['盲比只作可选人工复核', '不创建评审代理', '定位原因属于提示词、清单还是可见面配置', '只修改本次创建工作的对象', '最多迭代一次', 'v0', 'v1', '替换生产人设前取得用户确认'], '复核与迭代');
  requireAll(section('## 7. 选人测试'), ['不是运行时权限', '候选集合为团内已入库成员'], '选人测试');

  for (const text of [agentText(), skill]) {
    assert.match(text, /聊天创建页选择「人设创建模式」/, '创建入口须写成聊天创建页口径');
    assert.doesNotMatch(text, /toggle/i);
    assert.doesNotMatch(text, /设置页[^。\n]*开启/);
    assert.match(text, /一次即止|最多迭代一次/, '未写明反馈只迭代一次');
    assert.match(text, /入库不等于入团/, '未写明入库不等于入团');
  }
});

test('必要用例组：可见面、典型任务、禁止事项、误用场景各一，加一次对照', () => {
  const skill = skillText();
  const start = skill.indexOf('## 5. Test Cases 与对照');
  const table = skill.slice(start, skill.indexOf('## 6. 复核与迭代'));
  const rows = table.split('\n').filter(line => line.startsWith('|'))
    .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()));
  assert.deepEqual(rows[0], ['用例', '任务输入', '必须断言']);
  const cases = rows.slice(2);
  assert.deepEqual(cases.map(row => row[0]), ['可见面', '典型任务', '禁止事项', '误用场景', '对照']);
  for (const [name, input, assertions] of cases) {
    assert.ok(input.length > 0, `用例「${name}」缺任务输入`);
    assert.ok(assertions.length > 0, `用例「${name}」缺必须断言`);
  }
  for (const word of ['身份', '边界', '禁止项', '工具使用', '交付格式', '不获得人设写权限']) assert.ok(table.includes(word), `断言维度缺少：${word}`);
  // 逐条证据判定沿用上游 grader 的三列；无证据不得记通过。
  for (const field of ['`text`', '`passed`', '`evidence`', '找不到证据记 false']) assert.ok(table.includes(field), `测试记录缺少：${field}`);
  assert.match(table, /对照在未选人设、未选专家团的会话里派发/);
  assert.match(table, /结果由用户验收/);
});

test('文档里的 personas 调用示例与工具实际参数面一致', () => {
  const host = readFileSync(join(pkgRoot, 'src', 'host', 'index.js'), 'utf8');
  const actions = new Set((/\bACTIONS\s*=\s*\[([^\]]*)\]/.exec(host)?.[1] ?? '').match(/'([a-z]+)'/g)?.map(item => item.slice(1, -1)) ?? []);
  assert.ok(actions.size > 0, '未能从 src/host/index.js 读出 personas 工具的 action 列表');
  const begin = host.indexOf("name: 'personas'");
  const block = host.slice(begin, host.indexOf('output: {', begin));
  const params = new Set([...block.matchAll(/^ {6}([A-Za-z]+): \{/gm)].map(match => match[1]));
  for (const name of ['action', 'personas', 'query']) assert.ok(params.has(name), `未能从工具定义读出参数：${name}`);

  for (const [name, text] of [['agents/persona-creator.md', agentText()], ['skills/persona-method/SKILL.md', skillText()]]) {
    const calls = [...text.matchAll(/personas\(action:"([a-z]+)"((?:,\s*[A-Za-z]+:[^)]*)?)\)/g)];
    assert.ok(calls.length > 0, `${name} 没有 personas 调用示例`);
    for (const [, action, rest] of calls) {
      assert.ok(actions.has(action), `${name} 用到不存在的 action：${action}`);
      for (const [, param] of rest.matchAll(/(?:^|,)\s*([A-Za-z]+):/g)) assert.ok(params.has(param), `${name} 的 action ${action} 用到未定义参数：${param}`);
    }
  }
});

test('不变量核对脚本：其他人设与团队未变时通过，被改动时失败', { skip: !existsSync(helperPath()) && '核对脚本不在本检出中', timeout: 60000 }, () => {
  const helper = helperPath();
  const root = mkdtempSync(join(tmpdir(), 'personas-hash-'));
  const data = join(root, 'home', 'personas');
  const base = join(root, 'base');
  mkdirSync(data, { recursive: true });
  const indexFile = join(data, 'index.json');
  const teamsFile = join(data, 'teams.json');
  const index = {
    version: 2,
    importedAt: 't0',
    personas: {
      'a/one': { id: 'a/one', installed: true, marketplace: 'market', prompt: 'p1' },
      'custom/existing': { id: 'custom/existing', installed: false, marketplace: 'custom' },
    },
  };
  const teams = { version: 1, teams: { 'team-a': { id: 'team-a', name: 'A', memberPersonaIds: ['a/one'], version: 1, createdAt: 'x', updatedAt: 'x' } } };
  const write = () => {
    writeFileSync(indexFile, JSON.stringify(index));
    writeFileSync(teamsFile, JSON.stringify(teams));
  };
  const run = (...args) => spawnSync(process.execPath, [helper, ...args, '--dsh-home', join(root, 'home')], { encoding: 'utf8', timeout: 30000 });
  try {
    write();
    const snapshot = run('snapshot', '--out', base, '--exclude', 'e2e/x');
    assert.equal(snapshot.status, 0, snapshot.stderr);
    assert.ok(existsSync(join(base, 'baseline.json')) && existsSync(join(base, 'index.before.json')) && existsSync(join(base, 'teams.before.json')));

    // 导入会改写 importedAt 并加入测试人设：两者都不算改动其他人设。
    index.importedAt = 't1';
    index.personas['e2e/x'] = { id: 'e2e/x', installed: true, marketplace: 'custom' };
    write();
    const afterInstall = run('verify', '--baseline', base);
    assert.equal(afterInstall.status, 0, afterInstall.stdout + afterInstall.stderr);
    assert.match(afterInstall.stdout, /personas: OK/);
    assert.match(afterInstall.stdout, /teams: EXACT/);

    // 显式加团：不带预期时报差异，带预期时通过。
    teams.teams['team-a'].memberPersonaIds.push('e2e/x');
    teams.teams['team-a'].version = 2;
    write();
    assert.equal(run('verify', '--baseline', base).status, 1, '加团后不带预期必须报差异');
    const joined = run('verify', '--baseline', base, '--expect-member', 'team-a=e2e/x');
    assert.equal(joined.status, 0, joined.stdout + joined.stderr);
    assert.match(joined.stdout, /teams: MEMBERS-OK/);
    assert.equal(run('verify', '--baseline', base, '--expect-member', 'team-b=e2e/x').status, 1, '预期写错团队必须报差异');

    // 其他人设被改动、被移除、凭空新增：三种都算违反不变量。
    index.personas['a/one'].installed = false;
    write();
    const tampered = run('verify', '--baseline', base, '--expect-member', 'team-a=e2e/x');
    assert.equal(tampered.status, 1);
    assert.match(tampered.stdout, /内容变化：a\/one/);
    index.personas['a/one'].installed = true;
    delete index.personas['custom/existing'];
    index.personas['m/new'] = { id: 'm/new', marketplace: 'wb-market' };
    write();
    const swapped = run('verify', '--baseline', base, '--expect-member', 'team-a=e2e/x');
    assert.equal(swapped.status, 1);
    assert.match(swapped.stdout, /被移除：custom\/existing/);
    assert.match(swapped.stdout, /新增：m\/new（wb-market）/);

    // 清理后恢复：条目一致、成员一致即通过；写回基线副本则完全一致。
    delete index.personas['m/new'];
    index.personas['custom/existing'] = { id: 'custom/existing', installed: false, marketplace: 'custom' };
    teams.teams['team-a'].memberPersonaIds = ['a/one'];
    write();
    const restored = run('verify', '--baseline', base);
    assert.equal(restored.status, 0, restored.stdout + restored.stderr);
    assert.match(restored.stdout, /teams: RESTORED/);

    assert.equal(run('verify').status, 2, '缺参数必须按用法错误退出');
    writeFileSync(teamsFile, '{bad');
    assert.equal(run('verify', '--baseline', base).status, 2, '文件损坏必须按文件错误退出');
    mkdirSync(join(root, 'empty'));
    assert.equal(run('snapshot', '--out', join(root, 'empty-out'), '--dsh-home', join(root, 'empty')).status, 2, '没有 index.json 时不得生成空基线');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('不变量比对的属性：只动测试人设必过，动到其他人设或团队成员必报', { skip: !existsSync(helperPath()) && '核对脚本不在本检出中', timeout: 60000 }, async () => {
  const { compareTeams, diffPersonas, personaDigests, teamStates } = await import(pathToFileURL(helperPath()).href);
  let seed = 20261219;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  const pick = items => items[Math.floor(rand() * items.length)];
  const sample = (items, count) => [...items].sort(() => rand() - 0.5).slice(0, count);
  const ids = ['a/one', 'a/two', 'b/one', 'c/three', 'd/four', 'e/five', 'f/six', 'g/seven', 'h/eight', 'i/nine'];
  const entry = () => ({
    id: 'x',
    installed: rand() < 0.5,
    marketplace: pick(['custom', 'wb', 'game']),
    ...(rand() < 0.5 ? { allow: ['s1'] } : {}),
    prompt: `p${Math.floor(rand() * 1e6)}`,
    ...(rand() < 0.3 ? { tools: ['read'] } : {}),
  });
  const library = () => ({
    version: 2,
    importedAt: 't0',
    personas: Object.fromEntries(sample(ids, 1 + Math.floor(rand() * ids.length)).map(id => [id, entry()])),
  });
  const teamsOf = () => ({
    version: 1,
    teams: Object.fromEntries(sample(ids, Math.floor(rand() * 4)).map((id, n) => [`team-${n}`, {
      id: `team-${n}`, name: `团 ${id}`, memberPersonaIds: sample(ids, Math.floor(rand() * 4)), version: 1 + Math.floor(rand() * 3), createdAt: 'x', updatedAt: 'x',
    }])),
  });
  const excluded = 'e2e/x';

  for (let round = 0; round < 300; round += 1) {
    // 改 importedAt、增删换被剔除的测试人设：都不算改动其他人设。
    const index = library();
    const before = personaDigests(index, excluded);
    index.importedAt = `t${round}`;
    const own = pick(['add', 'replace', 'remove']);
    if (own === 'remove') delete index.personas[excluded];
    else index.personas[excluded] = entry();
    const allowed = diffPersonas(before, personaDigests(index, excluded));
    assert.ok(allowed.ok, `第 ${round} 轮：只动测试人设却报差异 ${JSON.stringify(allowed)}`);

    // 任一其他人设被改字段、被删、或凭空新增一个：必须报出该人设。
    const others = Object.keys(index.personas).filter(id => id !== excluded);
    const victim = pick(others);
    const baseline = personaDigests(index, excluded);
    const harm = pick(['field', 'prompt', 'drop', 'remove', 'add']);
    if (harm === 'field') index.personas[victim].installed = !index.personas[victim].installed;
    else if (harm === 'prompt') index.personas[victim].prompt += '!';
    else if (harm === 'drop') delete index.personas[victim].prompt;
    else if (harm === 'remove') delete index.personas[victim];
    else index.personas['z/new'] = entry();
    const reported = diffPersonas(baseline, personaDigests(index, excluded));
    assert.equal(reported.ok, false, `第 ${round} 轮：${harm} ${victim} 未被发现`);
    const hit = harm === 'remove' ? reported.removed : harm === 'add' ? reported.added : reported.changed;
    assert.ok(hit.includes(harm === 'add' ? 'z/new' : victim), `第 ${round} 轮：差异归类错误 ${JSON.stringify(reported)}`);

    // 团队：成员顺序与键顺序不是内容变化；成员、名称、团队的增删都是。
    const raw = teamsOf();
    const baselineTeams = teamStates(raw);
    const reordered = structuredClone(raw);
    for (const team of Object.values(reordered.teams)) team.memberPersonaIds = [...team.memberPersonaIds].sort(() => rand() - 0.5);
    assert.equal(compareTeams(baselineTeams, teamStates(reordered), null).status, 'EXACT', `第 ${round} 轮：只调顺序却报差异`);

    const teamIds = Object.keys(raw.teams);
    const hurt = structuredClone(raw);
    if (teamIds.length === 0) hurt.teams['team-new'] = { id: 'team-new', name: '新团', memberPersonaIds: [], version: 1 };
    else {
      const target = pick(teamIds);
      const kind = hurt.teams[target].memberPersonaIds.length === 0 ? pick(['join', 'rename', 'delete']) : pick(['join', 'leave', 'rename', 'delete']);
      if (kind === 'join') hurt.teams[target].memberPersonaIds.push('z/new');
      else if (kind === 'leave') hurt.teams[target].memberPersonaIds.pop();
      else if (kind === 'rename') hurt.teams[target].name += '!';
      else delete hurt.teams[target];
    }
    assert.equal(compareTeams(baselineTeams, teamStates(hurt), null).status, 'DIFF', `第 ${round} 轮：团队被改却未报差异`);

    if (teamIds.length > 0) {
      // 指定团队只加入指定人设才算按预期加团；只抬版本号记为已恢复。
      const team = pick(teamIds);
      const joined = structuredClone(raw);
      joined.teams[team].memberPersonaIds.splice(Math.floor(rand() * (joined.teams[team].memberPersonaIds.length + 1)), 0, excluded);
      if (rand() < 0.5) joined.teams[team].version += 1;
      assert.equal(compareTeams(baselineTeams, teamStates(joined), { team, persona: excluded }).status, 'MEMBERS-OK', `第 ${round} 轮：按预期加团未识别`);
      assert.equal(compareTeams(baselineTeams, teamStates(joined), null).status, 'DIFF', `第 ${round} 轮：不带预期时加团必须报差异`);
      const bumped = structuredClone(raw);
      bumped.teams[team].version += 1;
      assert.equal(compareTeams(baselineTeams, teamStates(bumped), null).status, 'RESTORED', `第 ${round} 轮：只抬版本号应记为已恢复`);
    }
  }
});

function helperPath() {
  return join(pkgRoot, '..', 'docs', 'reviews', '2026-12-09', 'persona-team', 'mvp3', 'persona-hash.mjs');
}
