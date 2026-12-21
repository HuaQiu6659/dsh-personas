/**
 * 专家团配置：`~/.dsh/personas/teams.json` 的读写、成员校验与会话作用域解析。
 *
 * 成员只接受 `index.json` 中 installed=true 的人设；成员出库后保留引用，
 * 运行时只使用 installed 交集。文件损坏或团队不存在一律返回失败，调用方
 * 必须 fail-closed，不得退化为「全部人设」。
 *
 * @module dsh-personas/teams
 */
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, loadCache, readOptionalJson, writeJson } from './workbuddy.js';

/** teams.json 结构版本。 */
export const TEAMS_VERSION = 1;

/** 团队配置文件路径。 */
export function teamsPath(env = process.env) {
  return join(dataDir(env), 'teams.json');
}

/** 团队成员 ID 去重并保持顺序；非法输入抛错。 */
function memberIds(value) {
  if (!Array.isArray(value)) throw new Error('memberPersonaIds must be an array');
  const seen = new Set();
  for (const id of value) {
    if (typeof id !== 'string' || id === '') throw new Error('memberPersonaIds must contain non-empty strings');
    if (seen.has(id)) throw new Error(`duplicate team member "${id}"`);
    seen.add(id);
  }
  return [...seen];
}

/** 校验并规范化一个团队对象；table 提供已入库人设。 */
function normalizeTeam(value, table, previousMemberIds = [], checkMembers = true) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('team must be an object');
  if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(value.id)) {
    throw new Error('team id must match ^[a-z0-9][a-z0-9._-]{0,63}$');
  }
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (name === '' || name.length > 80) throw new Error('team name must be 1-80 characters');
  const ids = memberIds(value.memberPersonaIds ?? []);
  if (checkMembers) {
    for (const id of ids) {
      const persona = table?.[id];
      if (persona === undefined && !previousMemberIds.includes(id)) throw new Error(`unknown team member "${id}"`);
      if (persona !== undefined && persona.installed !== true && !previousMemberIds.includes(id)) {
        throw new Error(`team member "${id}" is not installed`);
      }
    }
  }
  return { id: value.id, name, memberPersonaIds: ids };
}

/** 读团队配置。文件缺失视为空表；损坏或版本不符返回 { ok:false }。 */
export function loadTeams(env = process.env) {
  const path = teamsPath(env);
  if (!existsSync(path)) return { ok: true, path, teams: {} };
  const raw = readOptionalJson(path);
  if (raw === undefined || raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, path, reason: '专家团配置无法解析，已停止团队过滤。' };
  }
  if (raw.version !== TEAMS_VERSION || raw.teams === null || typeof raw.teams !== 'object' || Array.isArray(raw.teams)) {
    return { ok: false, path, reason: '专家团配置版本无效，已停止团队过滤。' };
  }
  const teams = {};
  for (const [id, value] of Object.entries(raw.teams)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value) || value.id !== id) {
      return { ok: false, path, reason: `专家团配置损坏：${id}。` };
    }
    if (!Number.isInteger(value.version) || value.version < 1) {
      return { ok: false, path, reason: `专家团配置版本损坏：${id}。` };
    }
    let normalized;
    try {
      normalized = normalizeTeam(value, undefined, [], false);
    } catch (error) {
      return { ok: false, path, reason: `专家团配置损坏：${id}（${error.message}）。` };
    }
    teams[id] = {
      ...normalized,
      version: value.version,
      createdAt: typeof value.createdAt === 'string' ? value.createdAt : undefined,
      updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : undefined,
    };
  }
  return { ok: true, path, teams };
}

/** 写团队配置；调用方负责先 load 并校验。 */
export function saveTeams(teams, env = process.env) {
  writeJson(teamsPath(env), { version: TEAMS_VERSION, teams });
  return teamsPath(env);
}

/** 创建团队；id 可显式给出，否则生成稳定前缀 + 随机后缀。 */
export function createTeam(input, options = {}) {
  const { env = process.env, table = loadCache().personas, now = Date.now() } = options;
  const loaded = loadTeams(env);
  if (!loaded.ok) throw new Error(loaded.reason);
  let id = input?.id;
  if (id === undefined) {
    id = `team-${randomUUID().slice(0, 8)}`;
    while (loaded.teams[id] !== undefined) id = `team-${randomUUID().slice(0, 8)}`;
  }
  if (loaded.teams[id] !== undefined) throw new Error(`team "${id}" already exists`);
  const normalized = normalizeTeam({ ...input, id, memberPersonaIds: input?.memberPersonaIds ?? [] }, table);
  const stamp = new Date(now).toISOString();
  const team = { ...normalized, version: 1, createdAt: stamp, updatedAt: stamp };
  saveTeams({ ...loaded.teams, [id]: team }, env);
  return { ...team };
}

/** 更新团队；expectedVersion 不匹配时拒绝覆盖并发修改。 */
export function updateTeam(id, patch, options = {}) {
  const { env = process.env, table = loadCache().personas, now = Date.now(), expectedVersion } = options;
  const loaded = loadTeams(env);
  if (!loaded.ok) throw new Error(loaded.reason);
  const current = loaded.teams[id];
  if (current === undefined) throw new Error(`team "${id}" does not exist`);
  if (expectedVersion !== undefined && expectedVersion !== current.version) {
    throw new Error(`team "${id}" version conflict: expected ${expectedVersion}, actual ${current.version}`);
  }
  const normalized = normalizeTeam({
    id,
    name: patch?.name ?? current.name,
    memberPersonaIds: patch?.memberPersonaIds ?? current.memberPersonaIds,
  }, table, current.memberPersonaIds);
  const team = {
    ...current,
    ...normalized,
    version: current.version + 1,
    updatedAt: new Date(now).toISOString(),
  };
  saveTeams({ ...loaded.teams, [id]: team }, env);
  return { ...team };
}

/** 删除团队；不存在返回 false。 */
export function deleteTeam(id, options = {}) {
  const { env = process.env, expectedVersion } = options;
  const loaded = loadTeams(env);
  if (!loaded.ok) throw new Error(loaded.reason);
  const current = loaded.teams[id];
  if (current === undefined) return false;
  if (expectedVersion !== undefined && expectedVersion !== current.version) {
    throw new Error(`team "${id}" version conflict: expected ${expectedVersion}, actual ${current.version}`);
  }
  delete loaded.teams[id];
  saveTeams(loaded.teams, env);
  return true;
}

/** 列出团队，并标出当前可用/不可用成员；配置损坏时抛错。 */
export function listTeams(options = {}) {
  const { env = process.env, table = loadCache().personas } = options;
  const loaded = loadTeams(env);
  if (!loaded.ok) throw new Error(loaded.reason);
  return Object.values(loaded.teams).map(team => {
    const availableMemberIds = team.memberPersonaIds.filter(id => table[id]?.installed === true);
    return {
      ...team,
      availableMemberIds,
      unavailableMemberIds: team.memberPersonaIds.filter(id => !availableMemberIds.includes(id)),
    };
  });
}

/**
 * 解析会话团队作用域。
 * @param {string|null|undefined} teamId - null/空表示未选团，返回 team:null。
 * @returns {{ok:true, team:null, memberIds:null, unavailableMemberIds:[]}
 *   | {ok:true, team:object, memberIds:string[], unavailableMemberIds:string[]}
 *   | {ok:false, reason:string}}
 */
export function resolveTeamScope(teamId, options = {}) {
  const { env = process.env, table = loadCache().personas } = options;
  if (teamId === null || teamId === undefined || teamId === '') {
    return { ok: true, team: null, memberIds: null, unavailableMemberIds: [] };
  }
  if (typeof teamId !== 'string') return { ok: false, reason: '专家团 id 无效。' };
  const loaded = loadTeams(env);
  if (!loaded.ok) return { ok: false, reason: loaded.reason };
  const team = loaded.teams[teamId];
  if (team === undefined) {
    return { ok: false, reason: `当前专家团“${teamId}”不存在或已删除，已停止派发。` };
  }
  const memberIds = team.memberPersonaIds.filter(id => table[id]?.installed === true);
  return {
    ok: true,
    team,
    memberIds,
    unavailableMemberIds: team.memberPersonaIds.filter(id => !memberIds.includes(id)),
  };
}

/** 只保留团内已入库成员；scope 为 null 时原样返回。 */
export function filterTeamPersonas(personas, scope) {
  if (scope === null || scope === undefined || scope.team === null) return personas;
  const allowed = new Set(scope.memberIds ?? []);
  return personas.filter(persona => allowed.has(persona.id));
}

/**
 * 准入错误码，与 design-v2 §2 的宿主扩展接口一致。
 * @type {Readonly<{MEMBER_REQUIRED: string, TARGET_OUTSIDE: string, STATE_UNAVAILABLE: string}>}
 */
export const TEAM_ERROR_CODES = Object.freeze({
  /** 目标（创建或消息）不在根会话当前团队的已安装成员名单内。 */
  MEMBER_REQUIRED: 'TEAM_MEMBER_REQUIRED',
  /** 目标 Session 存在但归属另一个子代理树/无团状态，拒绝接收。 */
  TARGET_OUTSIDE: 'TEAM_TARGET_OUTSIDE',
  /** 团队状态（teams.json/投影）不可读：fail-closed，拒绝派发与消息。 */
  STATE_UNAVAILABLE: 'TEAM_STATE_UNAVAILABLE',
});

/** 团队准入错误：`name` + `code` 供宿主与模型区分拒绝原因。 */
export class TeamAdmissionError extends Error {
  /**
   * @param {string} code - {@link TEAM_ERROR_CODES} 之一。
   * @param {string} message - 面向模型/日志的拒绝原因。
   */
  constructor(code, message) {
    super(message);
    this.name = 'TeamAdmissionError';
    this.code = code;
  }
}

/**
 * 团队准入谓词：无团放行；有团时人设必须是已安装成员；团队快照不可用一律拒绝。
 * @param {object} input
 * @param {string|null} input.rootId - 子代理树根会话 id。
 * @param {string|null} input.childId - 目标子代理会话 id（创建期的新会话或消息接收者）。
 * @param {string|null} input.teamId - 根会话当前团队；null 表示明确无团。
 * @param {string|null} input.personaId - 目标子代理的人设 id。
 * @param {{teamId: string, memberPersonaIds: string[]}|null} input.teamState - 团队快照。
 * @returns {true}
 * @throws {TeamAdmissionError} MEMBER_REQUIRED | STATE_UNAVAILABLE
 */
export function admitTeamMember(input) {
  const { teamId, personaId, teamState } = input ?? {};
  if (teamId === null) return true;
  if (teamState === null || teamState === undefined || teamState.teamId !== teamId) {
    throw new TeamAdmissionError(TEAM_ERROR_CODES.STATE_UNAVAILABLE, '团队状态不可用，拒绝派发与消息。');
  }
  if (typeof personaId !== 'string' || !Array.isArray(teamState.memberPersonaIds) || !teamState.memberPersonaIds.includes(personaId)) {
    throw new TeamAdmissionError(
      TEAM_ERROR_CODES.MEMBER_REQUIRED,
      `人设 "${personaId ?? '(缺失)'}" 不是团队 "${teamId}" 的已授权成员。请先用 personas(action:"use") 排入团内已入库人设。`,
    );
  }
  return true;
}
