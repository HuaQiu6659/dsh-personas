const packageName = 'dsh-personas'
const serviceKey = 'workbuddyPersonas'

function codec(type, parse) {
  return { mode: 'strict', typeSymbol: `${packageName}#${type}`, create: () => ({ parse }) }
}

function parameter(name, type, matches) {
  return {
    name,
    wire: name,
    source: 'json',
    codec: codec(type, (value) => {
      if (!matches(value)) throw new Error('人设操作参数无效。')
      return value
    }),
  }
}

const idParameter = parameter('id', 'Id', value => typeof value === 'string')
const teamCreateIdParameter = parameter('id', 'TeamId', value => value === null || typeof value === 'string')
const teamIdParameter = parameter('teamId', 'TeamId', value => value === null || typeof value === 'string')
const nameParameter = parameter('name', 'Name', value => typeof value === 'string')
const expectedVersionParameter = parameter('expectedVersion', 'ExpectedVersion', value => value === null || Number.isInteger(value))
const memberPersonaIdsParameter = parameter('memberPersonaIds', 'Ids', value => Array.isArray(value) && value.every(item => typeof item === 'string'))
const allowParameter = parameter('allow', 'Allow', value => value === null || (Array.isArray(value) && value.every(item => typeof item === 'string')))
const installedParameter = parameter('installed', 'Installed', value => typeof value === 'boolean')
const sessionIdParameter = parameter('sessionId', 'SessionId', value => typeof value === 'string')
const promptParameter = parameter('prompt', 'Prompt', value => typeof value === 'string')
const personaIdParameter = parameter('personaId', 'PersonaId', value => value === null || typeof value === 'string')
const idsParameter = parameter('ids', 'Ids', value => Array.isArray(value) && value.every(item => typeof item === 'string'))
const toolsParameter = parameter('tools', 'Tools', value => Array.isArray(value) && value.every(item => typeof item === 'string'))
const modelParameter = parameter('model', 'Model', value => value === null
  || (typeof value === 'object' && typeof value.provider === 'string' && typeof value.model === 'string'))
const installManyResult = codec('InstallMany', (value) => {
  if (value === null || typeof value !== 'object') throw new Error('批量入库响应无效。')
  return value
})

const success = codec('Success', () => null)
const listResult = codec('List', (value) => {
  if (value === null || typeof value !== 'object') throw new Error('人设列表响应无效。')
  return value
})
const listTeamsResult = codec('ListTeams', (value) => {
  if (!Array.isArray(value)) throw new Error('专家团列表响应无效。')
  return value
})
const teamResult = codec('Team', (value) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('专家团响应无效。')
  return value
})
const listSkillsResult = codec('ListSkills', (value) => {
  if (value === null || typeof value !== 'object' || !Array.isArray(value.skills)) throw new Error('技能列表响应无效。')
  return value
})
const listToolsResult = codec('ListTools', (value) => {
  if (value === null || typeof value !== 'object' || !Array.isArray(value.tools)) throw new Error('工具列表响应无效。')
  return value
})
const importResult = codec('Import', (value) => {
  if (value === null || typeof value !== 'object') throw new Error('导入结果无效。')
  return value
})
const personaResult = codec('Persona', (value) => {
  if (value === null || typeof value !== 'object') throw new Error('人设响应无效。')
  return value
})
const sessionPersonaResult = codec('SessionPersona', (value) => {
  if (value === null || typeof value !== 'object') throw new Error('会话人设响应无效。')
  return value
})

function descriptor(method, parameters, result) {
  return {
    id: `${packageName}/${serviceKey}/${method}`,
    service: serviceKey,
    namespace: serviceKey,
    method,
    invocation: { kind: 'direct' },
    parameters,
    result,
  }
}

export const remote = {
  package: packageName,
  descriptors: [
    descriptor('list', [], listResult),
    descriptor('getPersona', [idParameter], personaResult),
    descriptor('listSkills', [personaIdParameter], listSkillsResult),
    descriptor('listTools', [], listToolsResult),
    descriptor('selectPersona', [sessionIdParameter, personaIdParameter], success),
    descriptor('sessionPersona', [sessionIdParameter, personaIdParameter], sessionPersonaResult),
    descriptor('listTeams', [], listTeamsResult),
    descriptor('selectTeam', [sessionIdParameter, teamIdParameter], success),
    descriptor('userCreateTeam', [nameParameter, memberPersonaIdsParameter, teamCreateIdParameter], teamResult),
    descriptor('userUpdateTeam', [idParameter, nameParameter, memberPersonaIdsParameter, expectedVersionParameter], teamResult),
    descriptor('userDeleteTeam', [idParameter, expectedVersionParameter], success),
    // 用户管理来源写面：设置页专用。
    descriptor('userImport', [], importResult),
    descriptor('userSetInstalled', [idParameter, installedParameter], success),
    descriptor('userSetInstalledMany', [idsParameter, installedParameter], installManyResult),
    descriptor('userSetVisibleSkills', [idParameter, allowParameter], success),
    descriptor('userSetPrompt', [idParameter, promptParameter], success),
    descriptor('userSetTools', [idParameter, toolsParameter], success),
    descriptor('userSetDefaultModel', [idParameter, modelParameter], success),
  ],
}
