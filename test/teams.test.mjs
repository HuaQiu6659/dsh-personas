/**
 * 专家团配置存储与作用域测试（不依赖宿主、不改真实 DSH_HOME）。
 * 运行：cd D:\WorkSpaces\dsh-plugins\dsh-personas && node --test --test-isolation=none test/*.test.mjs
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  createTeam, deleteTeam, filterTeamPersonas, listTeams, loadTeams, resolveTeamScope, teamsPath, updateTeam,
} from '../src/host/teams.js';

function env() {
  const root = mkdtempSync(join(tmpdir(), 'personas-teams-'));
  return { root, env: { DSH_HOME: root } };
}

function table() {
  return {
    'p/lead': { id: 'p/lead', name: 'Lead', installed: true },
    'p/member': { id: 'p/member', name: 'Member', installed: true },
    'p/off': { id: 'p/off', name: 'Off', installed: false },
  };
}

test('teams.json：缺失为空表，创建后可读，成员只收已入库人设', () => {
  const { root, env: e } = env();
  try {
    assert.deepEqual(loadTeams(e).teams, {});
    const team = createTeam({ id: 'team-a', name: 'Alpha', memberPersonaIds: ['p/lead'] }, { env: e, table: table() });
    assert.equal(team.version, 1);
    assert.deepEqual(loadTeams(e).teams['team-a'].memberPersonaIds, ['p/lead']);
    assert.throws(
      () => createTeam({ id: 'team-b', name: 'B', memberPersonaIds: ['p/off'] }, { env: e, table: table() }),
      /not installed/,
    );
    assert.throws(
      () => createTeam({ id: 'team-b', name: 'B', memberPersonaIds: ['ghost'] }, { env: e, table: table() }),
      /unknown team member/,
    );
    assert.throws(
      () => createTeam({ id: 'team-b', name: 'B', memberPersonaIds: ['p/lead', 'p/lead'] }, { env: e, table: table() }),
      /duplicate/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('团队作用域：出库成员保引用、只取可用交集，未选团返回 null', () => {
  const { root, env: e } = env();
  try {
    createTeam({ id: 'team-a', name: 'Alpha', memberPersonaIds: ['p/lead', 'p/member'] }, { env: e, table: table() });
    const cached = { ...table(), 'p/lead': { ...table()['p/lead'], installed: false } };
    const scope = resolveTeamScope('team-a', { env: e, table: cached });
    assert.equal(scope.ok, true);
    assert.deepEqual(scope.memberIds, ['p/member']);
    assert.deepEqual(scope.unavailableMemberIds, ['p/lead']);
    assert.deepEqual(filterTeamPersonas(Object.values(cached), scope).map(p => p.id), ['p/member']);
    assert.equal(resolveTeamScope(null, { env: e, table: cached }).team, null);
    assert.deepEqual(filterTeamPersonas(Object.values(cached), resolveTeamScope(null, { env: e, table: cached })), Object.values(cached));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('团队更新：保留已出库旧成员，拒绝新增未入库成员，版本冲突不覆盖', () => {
  const { root, env: e } = env();
  try {
    createTeam({ id: 'team-a', name: 'Alpha', memberPersonaIds: ['p/lead', 'p/member'] }, { env: e, table: table() });
    const cached = { ...table(), 'p/member': { ...table()['p/member'], installed: false } };
    const updated = updateTeam('team-a', { name: 'Alpha 2' }, { env: e, table: cached, expectedVersion: 1 });
    assert.equal(updated.version, 2);
    assert.deepEqual(updated.memberPersonaIds, ['p/lead', 'p/member']);
    assert.throws(
      () => updateTeam('team-a', { memberPersonaIds: ['p/lead', 'p/off'] }, { env: e, table: table(), expectedVersion: 2 }),
      /not installed/,
    );
    assert.throws(
      () => updateTeam('team-a', { name: 'stale' }, { env: e, table: cached, expectedVersion: 1 }),
      /version conflict/,
    );
    assert.equal(loadTeams(e).teams['team-a'].version, 2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('团队删除与不存在：删除后作用域 fail-closed', () => {
  const { root, env: e } = env();
  try {
    createTeam({ id: 'team-a', name: 'Alpha', memberPersonaIds: ['p/lead'] }, { env: e, table: table() });
    assert.equal(deleteTeam('team-a', { env: e }), true);
    assert.equal(deleteTeam('team-a', { env: e }), false);
    const scope = resolveTeamScope('team-a', { env: e, table: table() });
    assert.equal(scope.ok, false);
    assert.match(scope.reason, /不存在或已删除/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('teams.json 损坏：load 与 scope 都 fail-closed，不退化全量', () => {
  const { root, env: e } = env();
  try {
    mkdirSync(join(root, 'personas'), { recursive: true });
    writeFileSync(teamsPath(e), '{ broken', 'utf8');
    const loaded = loadTeams(e);
    assert.equal(loaded.ok, false);
    assert.match(loaded.reason, /无法解析/);
    const scope = resolveTeamScope('team-a', { env: e, table: table() });
    assert.equal(scope.ok, false);
    assert.match(scope.reason, /无法解析/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('listTeams 汇总可用与不可用成员', () => {
  const { root, env: e } = env();
  try {
    createTeam({ id: 'team-a', name: 'Alpha', memberPersonaIds: ['p/lead', 'p/member'] }, { env: e, table: table() });
    const cached = { ...table(), 'p/member': { ...table()['p/member'], installed: false } };
    const [team] = listTeams({ env: e, table: cached });
    assert.deepEqual(team.availableMemberIds, ['p/lead']);
    assert.deepEqual(team.unavailableMemberIds, ['p/member']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
