/**
 * 专家团准入：创建期拒绝 + 工具前置硬拒绝。
 *
 * 运行：cd D:\WorkSpaces\dsh-plugins\dsh-personas
 *   node --test --test-isolation=none --test-timeout=60000 test/team-admission.test.mjs
 *
 * 不依赖宿主：假 ctx 直接调用插件注册的 `agent/created` 与 `tools/pre-execute`
 * 监听器；`tools/pre-execute` 按宿主 waterfall 语义串起来（默认决策 allow）。
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { apply } from '../src/host/index.js';
import { TEAM_ERROR_CODES, TeamAdmissionError, admitTeamMember, createTeam, teamsPath } from '../src/host/teams.js';
import { assignPersona, assignedPersona, invalidateCache, saveCache, scanWorkBuddy, setInstalledMany } from '../src/host/workbuddy.js';

/** 造一个最小 WorkBuddy 插件目录（两个人设：demo-team/lead、demo-team/member）。 */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'wbp-admission-'));
  const plugin = join(root, 'plugins', 'marketplaces', 'my-experts', 'plugins', 'demo-team');
  mkdirSync(join(plugin, '.codebuddy-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'agents'), { recursive: true });
  writeFileSync(join(plugin, '.codebuddy-plugin', 'plugin.json'), JSON.stringify({
    name: 'demo-team',
    expertType: 'team',
    displayName: { en: 'Demo Team', zh: '演示专家团' },
    description: 'demo',
    agents: ['./agents/lead.md', './agents/member.md'],
  }));
  writeFileSync(join(plugin, 'agents', 'lead.md'), '---\nname: lead\ndescription: "Lead"\n---\n\n# 队长\n');
  writeFileSync(join(plugin, 'agents', 'member.md'), '---\nname: member\ndescription: "Member"\n---\n\n# 成员\n');
  return { root, plugin };
}

/** 隔离环境：临时 DSH_HOME + 已入库的两个人设 + 可选 teams.json。 */
function environment(options = {}) {
  const { root } = fixture();
  const saved = process.env.DSH_HOME;
  process.env.DSH_HOME = join(root, 'dsh-home');
  saveCache(scanWorkBuddy({ home: root, custom: join(root, 'custom-root') }));
  setInstalledMany(['demo-team/lead', 'demo-team/member'], true);
  if (options.team !== undefined) createTeam(options.team);
  if (options.corruptTeams === true) {
    const path = teamsPath();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{ "version": 1, "teams": [');
  }
  return {
    restore() {
      invalidateCache();
      rmSync(root, { recursive: true, force: true });
      if (saved === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = saved;
    },
  };
}

/** 会话：root 为树根（origin 'user'），child-a 是 root 的直接子会话。 */
const rootSession = { header: { id: 'root-1', origin: 'user', source: 'startup' } };
const childSession = { header: { id: 'child-a', origin: 'subagent', parentSession: 'root-1', source: 'startup' } };

/**
 * 最小宿主：捕获 apply 注册的 agent/created 与 tools/pre-execute。
 * @param {object} [options]
 * @param {(id: string) => string | null} [options.teamOf] - 会话 id → 团队 id（null=无团）。
 * @param {(id: string) => string | null} [options.selectionOf] - 会话 id → 人设 id。
 * @param {object[]} [options.sessions] - 内存会话。
 * @param {boolean} [options.projection] - false 时不提供 sessionProjections。
 * @param {object} [options.subagents] - subagents 服务替身。
 * @param {object} [options.persistence] - sessionPersistence 服务替身。
 */
function harness(options = {}) {
  const handlers = new Map();
  const live = new Map((options.sessions ?? [rootSession, childSession]).map(session => [session.header.id, session]));
  const sections = [];
  const warnings = [];
  const reads = { team: 0 };
  let service;
  let tool;
  const teamOf = options.teamOf ?? (() => null);
  const selectionOf = options.selectionOf ?? (() => null);
  const registry = {
    register: def => ({
      then(cb) {
        cb({
          stateOf: session => {
            const id = session?.header?.id;
            if (def?.key === 'workbuddyTeam') {
              reads.team += 1;
              return { teamId: teamOf(id) };
            }
            return { personaId: selectionOf(id) };
          },
        });
        return this;
      },
      catch() { return this; },
    }),
    onChanged: () => () => {},
  };
  const ctx = {
    on: (event, handler) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {};
    },
    provide: (key, value) => { if (key === 'workbuddyPersonas') service = value; },
    get: key => {
      if (key === 'sessions') return { get: id => live.get(id) };
      if (key === 'sessionPersistence') return options.persistence;
      if (key === 'subagents') return options.subagents;
      return undefined;
    },
    inject: options.projection === false
      ? () => {}
      : (names, fn) => fn({ sessionProjections: registry, get: () => undefined }),
    effect: () => {},
    tools: { register: value => { tool = value; } },
    logger: { warn: message => warnings.push(message) },
  };
  const savedStub = globalThis.__DSH_TOOLS_STUB__;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  try {
    apply(ctx);
  } finally {
    globalThis.__DSH_TOOLS_STUB__ = savedStub;
  }
  return {
    service,
    tool,
    warnings,
    reads,
    /** 触发一次 agent/created；抛错原样上抛（宿主 agent/created 是 serial await）。 */
    async fire(id, parentId, extra = {}) {
      const agent = {
        session: {
          header: { id, origin: 'subagent', parentSession: parentId, source: 'startup', ...extra.header },
        },
        ctx: {
          get: key => key === 'systemPrompt'
            ? { section: section => sections.push(section), getSectionOrder: () => 0 }
            : key === 'skills' || key === 'tools' ? { register: () => () => {} } : undefined,
        },
      };
      for (const handler of handlers.get('agent/created') ?? []) {
        await handler({ agent, source: 'startup', signal: extra.signal });
      }
      return sections;
    },
    /** 跑一次工具前置 waterfall（顺序同宿主：先注册先执行，默认 allow）。 */
    async callTool(name, args, extra = {}) {
      const session = live.get(extra.callerId ?? 'root-1');
      assert.ok(session !== undefined, `缺少调用者会话 ${extra.callerId ?? 'root-1'}`);
      const exec = {
        name,
        arguments: args,
        agent: { session },
        signal: extra.signal ?? new AbortController().signal,
        definition: extra.definition ?? { name },
      };
      const chain = handlers.get('tools/pre-execute') ?? [];
      const run = index => index >= chain.length
        ? Promise.resolve({ kind: 'allow' })
        : Promise.resolve(chain[index](exec, () => run(index + 1)));
      return run(0);
    },
  };
}

// —— teams.js 契约 ——

test('teamAdmission 契约：错误码、TeamAdmissionError、无团放行', () => {
  assert.equal(TEAM_ERROR_CODES.MEMBER_REQUIRED, 'TEAM_MEMBER_REQUIRED');
  assert.equal(TEAM_ERROR_CODES.TARGET_OUTSIDE, 'TEAM_TARGET_OUTSIDE');
  assert.equal(TEAM_ERROR_CODES.STATE_UNAVAILABLE, 'TEAM_STATE_UNAVAILABLE');

  const error = new TeamAdmissionError(TEAM_ERROR_CODES.MEMBER_REQUIRED, '不是成员');
  assert.ok(error instanceof Error);
  assert.equal(error.name, 'TeamAdmissionError');
  assert.equal(error.code, 'TEAM_MEMBER_REQUIRED');
  assert.equal(error.message, '不是成员');

  // 无团：零影响放行，即使团队快照缺失。
  assert.equal(admitTeamMember({ rootId: 'r', childId: 'c', teamId: null, personaId: null, teamState: null }), true);
  // 有团 + 成员：放行。
  assert.equal(admitTeamMember({
    rootId: 'r', childId: 'c', teamId: 'alpha', personaId: 'demo-team/lead',
    teamState: { teamId: 'alpha', memberPersonaIds: ['demo-team/lead'] },
  }), true);
  // 有团 + 团外成员：拒绝。
  assert.throws(
    () => admitTeamMember({
      rootId: 'r', childId: 'c', teamId: 'alpha', personaId: 'demo-team/member',
      teamState: { teamId: 'alpha', memberPersonaIds: ['demo-team/lead'] },
    }),
    error => error instanceof TeamAdmissionError && error.code === TEAM_ERROR_CODES.MEMBER_REQUIRED,
  );
  // 有团 + 无人设：拒绝。
  assert.throws(
    () => admitTeamMember({
      rootId: 'r', childId: 'c', teamId: 'alpha', personaId: null,
      teamState: { teamId: 'alpha', memberPersonaIds: ['demo-team/lead'] },
    }),
    error => error.code === TEAM_ERROR_CODES.MEMBER_REQUIRED
      && /请先用 personas\(action:"use"\) 排入团内已入库人设/.test(error.message),
  );
  // 快照缺失或不属于当前团：fail-closed。
  assert.throws(
    () => admitTeamMember({ rootId: 'r', childId: 'c', teamId: 'alpha', personaId: 'demo-team/lead', teamState: null }),
    error => error.code === TEAM_ERROR_CODES.STATE_UNAVAILABLE,
  );
  assert.throws(
    () => admitTeamMember({
      rootId: 'r', childId: 'c', teamId: 'alpha', personaId: 'demo-team/lead',
      teamState: { teamId: 'beta', memberPersonaIds: ['demo-team/lead'] },
    }),
    error => error.code === TEAM_ERROR_CODES.STATE_UNAVAILABLE,
  );
});

// —— 创建期准入 ——

test('创建期：团外成员人设拒绝，队首不消费、不写分配表、不注入人设', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const host = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null) });
    host.service.pins.set('root-1', ['demo-team/member']);
    await assert.rejects(
      () => host.fire('child-1', 'root-1'),
      error => error instanceof TeamAdmissionError && error.code === TEAM_ERROR_CODES.MEMBER_REQUIRED,
    );
    assert.deepEqual(host.service.pins.get('root-1'), ['demo-team/member'], '拒绝不得消费队首');
    assert.equal(assignedPersona('child-1'), undefined, '拒绝不得写分配表');
  } finally {
    env.restore();
  }
});

test('创建期：团内会话但无人设拒绝', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const host = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null) });
    await assert.rejects(
      () => host.fire('child-2', 'root-1'),
      error => error.code === TEAM_ERROR_CODES.MEMBER_REQUIRED,
    );
    assert.equal(assignedPersona('child-2'), undefined);
  } finally {
    env.restore();
  }
});

test('创建期：teams.json 损坏 fail-closed，拒绝派发', async () => {
  const env = environment({ corruptTeams: true });
  try {
    const host = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null) });
    host.service.pins.set('root-1', ['demo-team/lead']);
    await assert.rejects(
      () => host.fire('child-3', 'root-1'),
      error => error instanceof TeamAdmissionError && error.code === TEAM_ERROR_CODES.STATE_UNAVAILABLE,
    );
    assert.deepEqual(host.service.pins.get('root-1'), ['demo-team/lead']);
  } finally {
    env.restore();
  }
});

test('创建期：团队投影不可用 fail-closed；根会话不在内存 fail-closed', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const noProjection = harness({ projection: false, teamOf: () => 'alpha' });
    noProjection.service.pins.set('root-1', ['demo-team/lead']);
    await assert.rejects(
      () => noProjection.fire('child-4', 'root-1'),
      error => error.code === TEAM_ERROR_CODES.STATE_UNAVAILABLE,
    );

    // 祖先链只能从持久化读回（根不在内存）：团队投影只能折叠内存会话。
    const persistence = { stat: async id => (id === 'cold-root' ? { header: { id: 'cold-root', origin: 'user' } } : undefined) };
    const cold = harness({ persistence, sessions: [], teamOf: id => (id === 'cold-root' ? 'alpha' : null) });
    cold.service.pins.set('cold-root', ['demo-team/lead']);
    await assert.rejects(
      () => cold.fire('child-5', 'cold-root'),
      error => error.code === TEAM_ERROR_CODES.STATE_UNAVAILABLE,
    );
  } finally {
    env.restore();
  }
});

test('创建期：根会话明确无团零影响（消费队首、写分配表、注入人设）', async () => {
  const env = environment();
  try {
    const host = harness({ teamOf: () => null });
    host.service.pins.set('root-1', ['demo-team/lead']);
    const sections = await host.fire('child-6', 'root-1');
    assert.equal(assignedPersona('child-6'), 'demo-team/lead');
    assert.equal(host.service.pins.get('root-1'), undefined, '成功后队列耗尽应删除');
    assert.ok(sections.some(section => section.name === 'personas:persona'), '无团会话照旧注入人设');
  } finally {
    env.restore();
  }
});

test('创建期：嵌套子代理按树根团队判定（直接父会话无团不构成绕过）', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const host = harness({
      // 只有树根有团；直接父会话 child-a 的投影是空的。
      teamOf: id => (id === 'root-1' ? 'alpha' : null),
      sessions: [rootSession, childSession],
    });
    host.service.pins.set('child-a', ['demo-team/lead']);
    await host.fire('grand-1', 'child-a');
    assert.equal(assignedPersona('grand-1'), 'demo-team/lead', '根团队成员应放行');

    host.service.pins.set('child-a', ['demo-team/member']);
    await assert.rejects(
      () => host.fire('grand-2', 'child-a'),
      error => error.code === TEAM_ERROR_CODES.MEMBER_REQUIRED,
      '根团队非成员必须拒绝',
    );
    assert.deepEqual(host.service.pins.get('child-a'), ['demo-team/member']);
  } finally {
    env.restore();
  }
});

test('创建期：嵌套调用者无选择投影、仅有分配表成员人设时继承（F1）', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead', 'demo-team/member'] } });
  try {
    // child-a 是嵌套调用者：applyPersona 不写选择投影，只有 assignments.json 记录。
    const host = harness({
      teamOf: id => (id === 'root-1' ? 'alpha' : null),
      selectionOf: () => undefined,
      sessions: [rootSession, childSession],
    });
    assignPersona('child-a', 'demo-team/member');
    assert.equal(assignedPersona('grand-3'), undefined, '目标孙会话必须尚未创建、无预写分配');
    const sections = await host.fire('grand-3', 'child-a');
    assert.equal(assignedPersona('grand-3'), 'demo-team/member', '应继承调用者已分配的成员人设');
    assert.ok(sections.some(section => section.name === 'personas:persona'), '继承后仍注入人设');

    // 同一调用路径的工具前置预测必须一致放行（队首空 + 投影空 + 分配表有成员）。
    const gate = await host.callTool('subagent', { task: 'x' }, { callerId: 'child-a' });
    assert.deepEqual(gate, { kind: 'allow' }, '嵌套调用者派生不应被团队准入误拒');
  } finally {
    env.restore();
  }
});

test('工具 gate：嵌套调用者分配表成员人设但无队列、无投影时放行（F1）', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead', 'demo-team/member'] } });
  try {
    const host = harness({
      teamOf: id => (id === 'root-1' ? 'alpha' : null),
      selectionOf: () => undefined,
      sessions: [rootSession, childSession],
    });
    assignPersona('child-a', 'demo-team/member');
    assert.deepEqual(
      await host.callTool('subagent', { task: 'x' }, { callerId: 'child-a' }),
      { kind: 'allow' },
    );
    // 调用者分配的是非成员人设时仍然拒绝（继承不放宽团队成员校验）。
    assignPersona('child-a', 'not-commissioned');
    const denied = await host.callTool('subagent', { task: 'x' }, { callerId: 'child-a' });
    assert.equal(denied.kind, 'deny');
    assert.equal(denied.info.code, TEAM_ERROR_CODES.MEMBER_REQUIRED);
  } finally {
    env.restore();
  }
});

test('创建期：拒绝后 dispatchTails 释放，重试仍领得到队首', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const host = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null) });
    host.service.pins.set('root-1', ['demo-team/member', 'demo-team/lead']);
    await assert.rejects(() => host.fire('child-7', 'root-1'), /TEAM_MEMBER_REQUIRED|不是团队/);
    assert.deepEqual(host.service.pins.get('root-1'), ['demo-team/member', 'demo-team/lead']);
    // 同一父会话再派一次：队首仍在（未被消费），且不会卡在上一次拒绝上。
    await assert.rejects(() => host.fire('child-8', 'root-1'), error => error.code === TEAM_ERROR_CODES.MEMBER_REQUIRED);
    host.service.pins.set('root-1', ['demo-team/lead']);
    await host.fire('child-9', 'root-1');
    assert.equal(assignedPersona('child-9'), 'demo-team/lead');
  } finally {
    env.restore();
  }
});

test('创建期：祖先链经持久化 header 上溯成功，但冷根无法读团队投影故 fail-closed', async () => {
  const env = environment();
  try {
    const persistence = { stat: async id => (id === 'cold-root' ? { header: { id: 'cold-root', origin: 'user' } } : undefined) };
    const host = harness({ persistence, sessions: [], teamOf: () => null });
    host.service.pins.set('cold-root', ['demo-team/lead']);
    // 上溯走到了 cold-root（错误文案里点名根会话），失败点是投影只能折叠内存会话。
    await assert.rejects(
      () => host.fire('child-10', 'cold-root'),
      error => error.code === TEAM_ERROR_CODES.STATE_UNAVAILABLE && /cold-root/.test(error.message),
    );
    assert.equal(assignedPersona('child-10'), undefined, '拒绝不得写分配表');
  } finally {
    env.restore();
  }
});

// —— 工具前置硬拒绝 ——

test('工具 gate：无团队会话与非目标工具零影响', async () => {
  const env = environment();
  try {
    const host = harness({ teamOf: () => null, selectionOf: () => 'demo-team/member' });
    const spawn = await host.callTool('subagent', { task: 'x' });
    assert.deepEqual(spawn, { kind: 'allow' }, '无团会话派生工具照旧放行');

    const before = host.reads.team;
    const message = await host.callTool('send_message', { agent: 'nowhere', message: 'hi' });
    assert.deepEqual(message, { kind: 'allow' }, '无团会话消息照旧放行');

    host.reads.team = before;
    const unrelated = await host.callTool('read', { path: 'x' });
    assert.deepEqual(unrelated, { kind: 'allow' });
    assert.equal(host.reads.team, before, '非目标工具不读团队状态');
  } finally {
    env.restore();
  }
});

test('工具 gate：团外成员人设拒绝派生，团内放行', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const outsider = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null), selectionOf: () => 'demo-team/member' });
    const denied = await outsider.callTool('subagent', { task: 'x' });
    assert.equal(denied.kind, 'deny');
    assert.equal(denied.info?.name, 'TeamAdmissionError');
    assert.equal(denied.info?.code, TEAM_ERROR_CODES.MEMBER_REQUIRED);
    assert.ok(denied.reason.length > 0);

    const insider = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null), selectionOf: () => 'demo-team/lead' });
    assert.deepEqual(await insider.callTool('subagent', { task: 'x' }), { kind: 'allow' });

    // 队列优先于投影：队首是团外成员时拒绝。
    insider.service.pins.set('root-1', ['demo-team/member']);
    const queued = await insider.callTool('subagent', { task: 'x' });
    assert.equal(queued.kind, 'deny');
    assert.equal(queued.info.code, TEAM_ERROR_CODES.MEMBER_REQUIRED);
  } finally {
    env.restore();
  }
});

test('工具 gate：自定义 toolName 的派生工具按 guidance.section 识别', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const host = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null), selectionOf: () => 'demo-team/member' });
    const denied = await host.callTool('dispatch_agent', { task: 'x' }, {
      definition: { name: 'dispatch_agent', guidance: { section: 'tool:subagent' } },
    });
    assert.equal(denied.kind, 'deny');
    assert.equal(denied.info.code, TEAM_ERROR_CODES.MEMBER_REQUIRED);

    const other = await host.callTool('dispatch_agent', { task: 'x' }, {
      definition: { name: 'dispatch_agent', guidance: { section: 'tool:other' } },
    });
    assert.deepEqual(other, { kind: 'allow' }, '同名的其他工具不受影响');
  } finally {
    env.restore();
  }
});

test('工具 gate：团队状态损坏或不可读 fail-closed', async () => {
  const corrupt = environment({ corruptTeams: true });
  try {
    const host = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null), selectionOf: () => 'demo-team/lead' });
    const denied = await host.callTool('subagent', { task: 'x' });
    assert.equal(denied.kind, 'deny');
    assert.equal(denied.info.code, TEAM_ERROR_CODES.STATE_UNAVAILABLE);

    const cold = harness({ projection: false, teamOf: () => 'alpha', selectionOf: () => 'demo-team/lead' });
    const unreadable = await cold.callTool('subagent', { task: 'x' });
    assert.equal(unreadable.kind, 'deny');
    assert.equal(unreadable.info.code, TEAM_ERROR_CODES.STATE_UNAVAILABLE);
  } finally {
    corrupt.restore();
  }
});

test('工具 gate：调用已取消返回 cancel', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const host = harness({ teamOf: id => (id === 'root-1' ? 'alpha' : null), selectionOf: () => 'demo-team/member' });
    const controller = new AbortController();
    controller.abort();
    assert.deepEqual(await host.callTool('subagent', { task: 'x' }, { signal: controller.signal }), { kind: 'cancel' });
  } finally {
    env.restore();
  }
});

test('工具 gate：send_message 按树与团队成员判定', async () => {
  const env = environment({ team: { id: 'alpha', name: 'Alpha', memberPersonaIds: ['demo-team/lead'] } });
  try {
    const foreign = { header: { id: 'foreign-root', origin: 'user', source: 'startup' } };
    const subagents = {
      resolveName: async (agent, name) => {
        if (name === 'lead') return 'root-1';
        if (name === 'member-child') return 'child-x';
        if (name === 'foreign') return 'foreign-root';
        return name;
      },
    };
    const target = { header: { id: 'child-x', origin: 'subagent', parentSession: 'root-1' } };
    const host = harness({
      teamOf: id => (id === 'root-1' ? 'alpha' : null),
      subagents,
      sessions: [rootSession, childSession, target, foreign],
    });

    // 发给树根：放行。
    assert.deepEqual(await host.callTool('send_message', { agent: 'lead', message: 'hi' }), { kind: 'allow' });

    // 同树、团队成员：放行。
    assignPersona('child-x', 'demo-team/lead');
    assert.deepEqual(await host.callTool('send_message', { agent: 'member-child', message: 'hi' }), { kind: 'allow' });

    // 同树、团外成员：拒绝。
    assignPersona('child-x', 'demo-team/member');
    const outsider = await host.callTool('send_message', { agent: 'member-child', message: 'hi' });
    assert.equal(outsider.kind, 'deny');
    assert.equal(outsider.info.code, TEAM_ERROR_CODES.MEMBER_REQUIRED);

    // 跨树：拒绝。
    const across = await host.callTool('send_message', { agent: 'foreign', message: 'hi' });
    assert.equal(across.kind, 'deny');
    assert.equal(across.info.code, TEAM_ERROR_CODES.TARGET_OUTSIDE);

    // 名字解析失败（不在本树）：拒绝。
    const missing = await host.callTool('send_message', { agent: 'nobody/here', message: 'hi' });
    assert.equal(missing.kind, 'deny');
    assert.equal(missing.info.code, TEAM_ERROR_CODES.TARGET_OUTSIDE);
  } finally {
    env.restore();
  }
});
