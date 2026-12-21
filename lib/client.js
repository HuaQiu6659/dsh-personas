window.__ModuleLoader__.load({
  id: 'dsh-personas',
  factory: (require) => {
    const { createElement: h, useState, useEffect, useRef } = require('react')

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

    const remote = {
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

    const css = `
        .wp-page{display:block;width:100%;max-width:none;padding:20px 32px 40px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary)}
@container (max-width:620px){.wp-page{padding:14px 16px 28px}}
.wp-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;padding:2px 0 14px}
.wp-title{margin:0;font-size:17px;font-weight:650;line-height:24px;color:var(--dsw-alias-label-primary)}
.wp-sub{margin:2px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.wp-panel{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:16px;overflow:hidden}
.wp-filters{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:14px 16px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.wp-search{display:flex;align-items:center;gap:6px;width:min(320px,100%);padding:0 10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;color:var(--dsw-alias-label-tertiary)}
.wp-search:focus-within{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-secondary)}
.wp-search input{flex:1;min-width:0;height:32px;border:0;outline:0;background:none;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.wp-search input::placeholder{color:var(--dsw-alias-label-tertiary)}
.wp-count{margin-left:auto;min-width:26px;padding:3px 9px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary);text-align:center}
.wp-team-editor{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.wp-team-edit{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.wp-team-edit .wp-sub{margin:0}
.wp-team-dialog{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.42)}
.wp-team-dialog-card{width:min(520px,100%);max-height:min(80vh,720px);overflow:auto;padding:20px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:16px;box-shadow:0 18px 60px rgba(0,0,0,.24)}
.wp-team-members{display:grid;gap:6px;max-height:42vh;overflow:auto;margin:12px 0}
.wp-team-members label{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2)}
.wp-note{margin:10px 16px 0;padding:10px 12px;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,transparent);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.wp-note code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-primary)}
.wp-list{margin:12px 14px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;overflow:hidden;max-height:calc(100vh - 240px);overflow-y:auto}
.wp-row{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1.2fr) auto;gap:16px;align-items:center;min-height:58px;padding:10px 14px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.wp-row:last-child{border-bottom:0}
.wp-row:hover,.wp-row:focus-within{background:var(--dsw-alias-bg-layer-2)}
.wp-name{display:flex;flex-direction:column;gap:2px;min-width:0}
.wp-name strong{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wp-name code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wp-skills{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.wp-chip{padding:2px 7px;border-radius:999px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent);color:var(--dsw-alias-brand-primary);font-size:11px;white-space:nowrap}
.wp-chip.muted{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-tertiary)}
.wp-actions{display:flex;align-items:center;gap:4px;justify-content:flex-end}
.wp-icon{display:inline-flex;align-items:center;justify-content:center;min-width:34px;min-height:34px;padding:0;border:0;border-radius:9px;background:none;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.wp-icon:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);color:var(--dsw-alias-brand-primary)}
.wp-icon.danger:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}
.wp-icon:disabled{opacity:.45;cursor:default}
.wp-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid transparent;border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-brand-primary);font:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap}
.wp-btn:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,var(--dsw-alias-bg-layer-2))}
.wp-btn.ghost{background:none;border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font-weight:500}
.wp-btn.ghost:hover:not(:disabled){color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.wp-btn:disabled{opacity:.5;cursor:default}
.wp-empty,.wp-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:132px;padding:24px;text-align:center;color:var(--dsw-alias-label-secondary)}
.wp-empty p,.wp-state p{margin:0}
.wp-empty .wp-btn,.wp-state .wp-btn{margin-top:6px}
.wp-scrim{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,.32)}
.wp-drawer{position:fixed;right:0;top:0;bottom:0;left:auto;z-index:1001;display:flex;flex-direction:column;width:min(980px,96vw);max-width:100vw;overflow:hidden;border-left:1px solid var(--dsw-alias-border-l1);box-shadow:-12px 0 36px rgba(0,0,0,.18);background:var(--dsw-alias-bg-overlay)}
.wp-dhead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 20px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.wp-dgrid{flex:1;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr) minmax(0,1fr);gap:0;overflow:hidden}
.wp-dcol{display:flex;flex-direction:column;gap:10px;min-height:0;padding:14px 20px;overflow:hidden}
.wp-dcol+.wp-dcol{border-left:1px solid var(--dsw-alias-border-l1)}
.wp-dfoot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--dsw-alias-border-l1)}
.wp-model{display:flex;gap:8px}
.wp-model .wp-select{flex:1;min-width:0}
.wp-dhead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.wp-dtitle{margin:0;font-size:15px;font-weight:650;color:var(--dsw-alias-label-primary)}
.wp-dsub{margin:2px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.wp-field{display:flex;flex-direction:column;gap:6px;min-height:0}
.wp-field.grow{flex:1;overflow:hidden}
.wp-dcol>h4{margin:0;font-size:13px}
.wp-browser{display:flex;min-height:0}
.wp-rail{width:200px;flex:none;padding:14px 10px;border-right:1px solid var(--dsw-alias-border-l1)}
.wp-cat{display:flex;justify-content:space-between;width:100%;padding:8px 10px;border:0;border-radius:8px;background:none;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer;text-align:left}
.wp-cat.active{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}
.wp-results{flex:1;min-width:0}
.wp-kinds{display:flex;gap:4px;padding-right:12px;border-right:1px solid var(--dsw-alias-border-l1)}
@container (max-width:760px){.wp-rail{width:140px}}
.wp-field>span{font-size:12px;color:var(--dsw-alias-label-secondary)}
.wp-check{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;font-size:12px;color:var(--dsw-alias-label-primary);cursor:pointer}
.wp-check:hover{background:var(--dsw-alias-bg-layer-2)}
.wp-check input{accent-color:var(--dsw-alias-brand-primary)}
.wp-checks{display:flex;flex-direction:column;flex:1;gap:2px;min-height:80px;overflow:auto;padding:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.wp-grouphead{display:flex;align-items:center;gap:6px;padding:6px 8px 2px;font-size:11px;font-weight:650;color:var(--dsw-alias-label-secondary);position:sticky;top:0;background:var(--dsw-alias-bg-layer-2);z-index:1}
.wp-grouphead .wp-count{font-weight:400;color:var(--dsw-alias-label-tertiary)}
.wp-foot{margin-top:auto;display:flex;justify-content:flex-end;gap:8px;padding-top:10px}
.wp-skillbar{display:flex;align-items:center;gap:8px}
.wp-skillbar .wp-select{flex:1;min-width:0}
.wp-btn.small{height:26px;padding:0 8px;font-size:12px;border-radius:8px}
.wp-btn.small.active{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.wp-prow{display:flex;align-items:center;justify-content:space-between}
.wp-ptools{display:flex;gap:6px}
.wp-ptext{width:100%;flex:1;min-height:180px;overflow:auto;padding:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:12px/18px ui-monospace,SFMono-Regular,Consolas,monospace;resize:none}
.wp-ptext:focus{outline:0;border-color:var(--dsw-alias-brand-primary)}
.wp-md{flex:1;min-height:180px;overflow:auto;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary);word-break:break-word}
.wp-md p{margin:0 0 6px}
.wp-md h4{margin:8px 0 4px;font-size:12px;font-weight:650}
.wp-md ul,.wp-md ol{margin:0 0 6px;padding-left:18px}
.wp-md pre{margin:0 0 6px;padding:6px 8px;overflow:auto;background:rgba(127,127,127,.14);border-radius:8px;font:11px/16px ui-monospace,Consolas,monospace;white-space:pre-wrap}
.wp-md code{font:11px/16px ui-monospace,Consolas,monospace;background:rgba(127,127,127,.14);border-radius:4px;padding:1px 4px}
.wp-md a{color:var(--dsw-alias-brand-primary)}
.wp-pactions{display:flex;gap:8px}
.wp-tab{height:30px;padding:0 12px;border:1px solid transparent;border-radius:999px;background:none;font:inherit;font-size:13px;font-weight:600;color:var(--dsw-alias-label-secondary);cursor:pointer;white-space:nowrap}
.wp-tab:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.wp-tab.active{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-brand-primary)}
.wp-select{height:32px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);font:inherit;font-size:12px;color:var(--dsw-alias-label-primary)}
.wp-team{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1.2fr) auto;gap:16px;align-items:center;padding:12px 14px;border-bottom:1px solid var(--dsw-alias-border-l1);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,transparent)}
.wp-team:last-child{border-bottom:0}
.wp-team:hover{background:var(--dsw-alias-bg-layer-2)}
.wp-twist{display:inline-flex;align-items:center;gap:6px;padding:0;border:0;background:none;font:inherit;color:var(--dsw-alias-label-secondary);cursor:pointer;text-align:left;min-width:0}
.wp-twist strong{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wp-row.nested{padding-left:34px;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 2%,transparent)}
.wp-hero{position:relative;display:inline-flex}
.wp-hero-menu{position:absolute;top:calc(100% + 6px);right:0;z-index:900;display:flex;flex-direction:column;min-width:260px;max-height:320px;overflow:auto;padding:6px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;box-shadow:var(--dsw-elevation-prominent)}
.wp-hero-item{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:0;border-radius:8px;background:none;text-align:left;font:inherit;font-size:12px;cursor:pointer;color:var(--dsw-alias-label-primary)}
.wp-hero-item:hover{background:var(--dsw-alias-bg-layer-2)}
.wp-hero-item code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--dsw-alias-label-tertiary)}
.wp-hero-item.active strong{color:var(--dsw-alias-brand-primary)}
.wp-hero-section{display:flex;flex-direction:column}
.wp-hero-group{margin:6px 0 2px;padding:0 10px;font-size:11px;font-weight:600;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.wp-badge{display:inline-flex;align-items:center;gap:4px;max-width:180px;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:16px}
.wp-badge span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@container (max-width:620px){.wp-row{grid-template-columns:minmax(0,1fr) auto;row-gap:8px}.wp-skills{grid-column:1}.wp-actions{grid-column:2;justify-self:end}}
`

    function injectStyle() {
      if (typeof document === 'undefined') return
      if (document.querySelector('style[data-plugin-css="dsh-personas"]') !== null) return
      const tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-personas'
      tag.dataset.pluginCss = 'dsh-personas'
      tag.textContent = css
      document.head.appendChild(tag)
    }

    function glyph(paths) {
      return h('svg', {
        viewBox: '0 0 24 24', width: 15, height: 15, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, ...paths.map((d, index) => h('path', { d, key: index })))
    }

    const ICONS = {
      refresh: glyph(['M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6']),
      search: glyph(['M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15ZM16.2 16.2 20.5 20.5']),
      sliders: glyph(['M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0', 'M16 4v4M10 10v4M18 16v4']),
      close: glyph(['M6 6l12 12M18 6 6 18']),
    }

    function PanelIcon({ size = 16 }) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, h('circle', { cx: 12, cy: 8, r: 3.4 }), h('path', { d: 'M5 20c0-3.4 3.1-5.6 7-5.6s7 2.2 7 5.6' }))
    }

    function unwrap(response) {
      if (response && typeof response === 'object' && 'ok' in response) {
        if (response.ok !== true) {
          const error = response.error
          const message = typeof error === 'string' ? error : error?.message
          throw new Error(message || '人设服务调用失败。')
        }
        return response.value
      }
      return response
    }

    const SKILL_SOURCES = [
      ['persona', '人设自带'],
      ['user', '用户技能 ~/.agents/skills'],
      ['workspace', '工作区技能 D:\\WorkSpaces\\skills'],
      ['extra', '其他技能根'],
    ]

    /** HTML 转义：人设提示词来自市场/远程，先转义再渲染，防注入。 */
    function escapeHtml(text) {
      return String(text)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;')
    }

    /** 极简 Markdown 渲染：标题/列表/代码块/加粗/行内码/链接，只用于提示词预览。 */
    function renderMarkdown(source) {
      const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
      const out = []
      let list = null
      let code = false
      let codeBuf = []
      let para = []
      const inline = text => text
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
      const flushPara = () => {
        if (para.length > 0) { out.push('<p>' + para.map(inline).join('<br>') + '</p>'); para = [] }
      }
      const closeList = () => {
        if (list !== null) { out.push('</' + list + '>'); list = null }
      }
      for (const raw of lines) {
        const line = escapeHtml(raw)
        if (raw.trimStart().startsWith('```')) {
          if (code) { out.push('<pre><code>' + codeBuf.join('\n') + '</code></pre>'); codeBuf = []; code = false }
          else { flushPara(); closeList(); code = true }
          continue
        }
        if (code) { codeBuf.push(line); continue }
        const heading = line.match(/^#{1,6}\s+(.*)$/)
        if (heading) { flushPara(); closeList(); out.push('<h4>' + inline(heading[1]) + '</h4>'); continue }
        const ul = line.match(/^\s*[-*]\s+(.*)$/)
        if (ul) {
          flushPara()
          if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul' }
          out.push('<li>' + inline(ul[1]) + '</li>')
          continue
        }
        const ol = line.match(/^\s*\d+[.)]\s+(.*)$/)
        if (ol) {
          flushPara()
          if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol' }
          out.push('<li>' + inline(ol[1]) + '</li>')
          continue
        }
        if (line.trim() === '') { flushPara(); closeList(); continue }
        para.push(line)
      }
      if (code) out.push('<pre><code>' + codeBuf.join('\n') + '</code></pre>')
      flushPara()
      closeList()
      return out.join('')
    }

    function SkillsDrawer({ persona, connect, connectLlm, onClose, onSave }) {
      const [catalog, setCatalog] = useState([])
      const inherited = persona.allow === null
      const [inherit, setInherit] = useState(inherited)
      const [picked, setPicked] = useState(() => new Set(persona.allow ?? persona.skillNames))
      const [skillSearch, setSkillSearch] = useState('')
      const [folder, setFolder] = useState('') // ''=全部技能根
      const [toolCatalog, setToolCatalog] = useState([])
      const [inheritTools, setInheritTools] = useState(persona.tools === null || persona.tools === undefined)
      const [pickedTools, setPickedTools] = useState(() => new Set(persona.tools ?? []))
      const [toolSearch, setToolSearch] = useState('')
      const [providers, setProviders] = useState([])
      const [modelProvider, setModelProvider] = useState(persona.model?.provider ?? '')
      const [modelName, setModelName] = useState(persona.model?.model ?? '')
      const [busy, setBusy] = useState(false)
      const [message, setMessage] = useState('')
      const [promptData, setPromptData] = useState(null)
      const [promptMode, setPromptMode] = useState('preview')
      const [promptDraft, setPromptDraft] = useState('')
      const [promptBusy, setPromptBusy] = useState(false)

      useEffect(() => {
        let alive = true
        void (async () => {
          try {
            const api = await connect()
            const result = unwrap(await api.listSkills(persona.id))
            if (alive) setCatalog(result?.skills ?? [])
          } catch (error) {
            if (alive) setMessage(error instanceof Error ? error.message : '技能列表读取失败。')
          }
        })()
        return () => { alive = false }
      }, [connect, persona.id])

      useEffect(() => {
        let alive = true
        void (async () => {
          try {
            const api = await connect()
            const result = unwrap(await api.listTools())
            if (alive) setToolCatalog(result?.tools ?? [])
          } catch {
            if (alive) setToolCatalog([])
          }
        })()
        return () => { alive = false }
      }, [connect])

      useEffect(() => {
        let alive = true
        void (async () => {
          try {
            const api = typeof connectLlm === 'function' ? await connectLlm() : null
            if (!api || typeof api.listProviders !== 'function') return
            // Remote 调用返回 {ok,value} 信封，必须 unwrap（同 getPersona/listTools）。
            const list = unwrap(await api.listProviders())
            if (!alive) return
            setProviders(Array.isArray(list) ? list : [])
            if (alive && modelName !== '' && modelProvider === '') setModelProvider(list?.[0]?.id ?? '')
          } catch { /* 失败保持 providers=[]，抽屉显式提示「模型目录不可用」 */ }
        })()
        return () => { alive = false }
      }, [connectLlm])

      useEffect(() => {
        let alive = true
        void (async () => {
          try {
            const api = await connect()
            const result = unwrap(await api.getPersona(persona.id))
            if (alive && result !== null) {
              setPromptData(result)
              setPromptDraft(result.effective ?? '')
            } else if (alive) {
              setPromptData({ id: persona.id, prompt: '', promptOverride: null, effective: '' })
            }
          } catch {
            if (alive) setPromptData({ id: persona.id, prompt: '', promptOverride: null, effective: '' })
          }
        })()
        return () => { alive = false }
      }, [connect, persona.id])

      useEffect(() => {
        function onKeydown(event) {
          if (event.key === 'Escape') onClose()
        }
        document.addEventListener('keydown', onKeydown)
        return () => document.removeEventListener('keydown', onKeydown)
      }, [onClose])

      const byName = (a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN', { sensitivity: 'base' })
      const all = catalog.map(skill => skill.name)
      const needle = skillSearch.trim().toLowerCase()
      const hit = (name, description) => needle === ''
        || name.toLowerCase().includes(needle)
        || String(description ?? '').toLowerCase().includes(needle)
      const folders = SKILL_SOURCES
        .map(([source, label]) => [source, label, catalog.filter(skill => skill.source === source)])
        .filter(([, , group]) => group.length > 0)
      const visible = catalog.filter(skill => (folder === '' || skill.source === folder) && hit(skill.name, skill.description))
      const sorted = visible.slice().sort(byName)
      const shown = sorted
      const toolNeedle = toolSearch.trim().toLowerCase()
      const toolSource = tool => tool.source || tool.provider || (tool.name.startsWith('mcp__') ? `MCP · ${tool.name.split('__')[1]}` : '来源未声明')
      const shownTools = toolCatalog
        .filter(tool => toolNeedle === '' || tool.name.toLowerCase().includes(toolNeedle)
          || String(tool.description ?? '').toLowerCase().includes(toolNeedle))
        .slice().sort((a, b) => toolSource(a).localeCompare(toolSource(b)) || byName(a, b))
      const allTools = toolCatalog.map(tool => tool.name)
      function selectAll() {
        setPicked(current => new Set([...current, ...visible.map(skill => skill.name)]))
      }

      function selectNone() {
        setPicked(current => {
          const next = new Set(current)
          for (const skill of visible) next.delete(skill.name)
          return next
        })
      }

      function selectAllTools() {
        setPickedTools(current => new Set([...current, ...shownTools.map(tool => tool.name)]))
      }

      function selectNoTools() {
        setPickedTools(current => {
          const next = new Set(current)
          for (const tool of shownTools) next.delete(tool.name)
          return next
        })
      }

      async function savePrompt() {
        setPromptBusy(true)
        setMessage('')
        try {
          const api = await connect()
          unwrap(await api.userSetPrompt(persona.id, promptDraft))
          const override = promptDraft.trim() === '' ? null : promptDraft
          setPromptData(current => ({ ...current, promptOverride: override, effective: override ?? current.prompt }))
          setPromptMode('preview')
        } catch (error) {
          setMessage(error instanceof Error ? error.message : '提示词保存失败。')
        } finally {
          setPromptBusy(false)
        }
      }

      async function resetPrompt() {
        setPromptBusy(true)
        setMessage('')
        try {
          const api = await connect()
          unwrap(await api.userSetPrompt(persona.id, ''))
          setPromptData(current => ({ ...current, promptOverride: null, effective: current.prompt }))
          setPromptDraft(current.prompt ?? '')
          setPromptMode('preview')
        } catch (error) {
          setMessage(error instanceof Error ? error.message : '提示词恢复失败。')
        } finally {
          setPromptBusy(false)
        }
      }

      function toggle(name) {
        setPicked((current) => {
          const next = new Set(current)
          if (next.has(name)) next.delete(name)
          else next.add(name)
          return next
        })
      }

      function toggleTool(name) {
        setPickedTools((current) => {
          const next = new Set(current)
          if (next.has(name)) next.delete(name)
          else next.add(name)
          return next
        })
      }

      async function submit(event) {
        event.preventDefault()
        setBusy(true)
        setMessage('')
        try {
          await onSave(persona.id, {
            allow: inherit ? null : [...picked],
            tools: inheritTools ? [] : [...pickedTools],
            model: modelProvider !== '' && modelName !== '' ? { provider: modelProvider, model: modelName } : null,
          })
          onClose()
        } catch (error) {
          setMessage(error instanceof Error ? error.message : '保存失败。')
        } finally {
          setBusy(false)
        }
      }

      const skillPane = h('section', { className: 'wp-dcol', key: 'skills' },
        h('h4', null, '技能'),
        h('label', { className: 'wp-check' },
          h('input', { type: 'checkbox', checked: inherit, onChange: event => setInherit(event.target.checked) }),
          '继承父会话的完整技能目录',
        ),
        h('div', { className: 'wp-field grow' },
          h('span', null, inherit ? '继承模式下不限制技能。' : `勾选这个子智能体可见的技能（${picked.size}/${all.length}）。`),
          !inherit && all.length === 0
            ? h('p', { className: 'wp-sub' }, '未找到可用技能。')
            : !inherit
              ? [
                  h('div', { className: 'wp-skillbar', key: 'bar' },
                    h('label', { className: 'wp-search' }, ICONS.search,
                      h('input', {
                        type: 'search', value: skillSearch, placeholder: '搜索技能名或说明',
                        onChange: event => setSkillSearch(event.target.value),
                      })),
                  ),
                  h('div', { className: 'wp-skillbar', key: 'bar2' },
                    h('select', { className: 'wp-select', value: folder, onChange: event => setFolder(event.target.value) },
                      h('option', { value: '' }, `全部技能（${catalog.length}）`),
                      folders.map(([source, label, group]) => h('option', { value: source, key: source }, `${label}（${group.length}）`)),
                    ),
                    h('button', { className: 'wp-btn ghost small', type: 'button', disabled: shown.length === 0, onClick: selectAll }, '全选'),
                    h('button', { className: 'wp-btn ghost small', type: 'button', disabled: shown.length === 0, onClick: selectNone }, '全不选'),
                  ),
                  shown.length === 0
                    ? h('p', { className: 'wp-sub', key: 'none' }, '没有匹配的技能。')
                    : h('div', { className: 'wp-checks', key: 'list' }, shown.map(skill => h('label', { className: 'wp-check', key: `${skill.source}:${skill.name}` },
                        h('input', { type: 'checkbox', checked: picked.has(skill.name), onChange: () => toggle(skill.name) }),
                        skill.description
                          ? h('span', null, skill.name, h('small', { className: 'wp-sub' }, ` — ${skill.description.slice(0, 60)}`))
                          : skill.name,
                      ))),
                ]
              : null,
        ),
      )

      const toolPane = h('section', { className: 'wp-dcol', key: 'tools' },
        h('h4', null, '工具'),
        h('label', { className: 'wp-check' },
          h('input', { type: 'checkbox', checked: inheritTools, onChange: event => setInheritTools(event.target.checked) }),
          '继承父会话的完整工具集',
        ),
        inheritTools
          ? h('p', { className: 'wp-sub' }, '继承模式下不限制工具。')
          : [
              h('div', { className: 'wp-skillbar', key: 'tbar' },
                h('label', { className: 'wp-search' }, ICONS.search,
                  h('input', {
                    type: 'search', value: toolSearch, placeholder: '搜索工具名或说明',
                    onChange: event => setToolSearch(event.target.value),
                  })),
              ),
              h('div', { className: 'wp-skillbar', key: 'tbar2' },
                h('span', { className: 'wp-sub' }, `已选 ${pickedTools.size}/${allTools.length}`),
                h('button', { className: 'wp-btn ghost small', type: 'button', disabled: shownTools.length === 0, onClick: selectAllTools }, '全选'),
                h('button', { className: 'wp-btn ghost small', type: 'button', disabled: shownTools.length === 0, onClick: selectNoTools }, '全不选'),
              ),
              shownTools.length === 0
                ? h('p', { className: 'wp-sub', key: 'tnone' }, '没有匹配的工具。')
                : h('div', { className: 'wp-checks', key: 'tlist' }, shownTools.flatMap((tool, index) => [
                    index === 0 || toolSource(tool) !== toolSource(shownTools[index - 1])
                      ? h('div', { className: 'wp-grouphead', key: `source:${toolSource(tool)}` }, toolSource(tool)) : null,
                    h('label', { className: 'wp-check', key: tool.name },
                    h('input', { type: 'checkbox', checked: pickedTools.has(tool.name), onChange: () => toggleTool(tool.name) }),
                    tool.description
                      ? h('span', null, tool.name, h('small', { className: 'wp-sub' }, ` — ${tool.description.slice(0, 50)}`))
                      : tool.name,
                  )])),
            ],
      )

      const modelPane = h('div', { className: 'wp-field', key: 'model' },
        h('span', null, '默认模型（不选则沿用当前模型）'),
        providers.length === 0
          ? h('p', { className: 'wp-sub' }, '模型目录不可用，保持原设置。')
          : h('div', { className: 'wp-model' },
              h('select', {
                className: 'wp-select',
                value: modelProvider,
                onChange: (event) => {
                  setModelProvider(event.target.value)
                  setModelName('')
                },
              },
                h('option', { value: '' }, '不指定（沿用当前模型）'),
                providers.map(provider => h('option', { value: provider.id, key: provider.id }, provider.name ?? provider.id)),
              ),
              modelProvider === ''
                ? null
                : h('input', {
                    className: 'wp-select',
                    value: modelName,
                    placeholder: '模型 id，如 deepseek-chat',
                    onChange: event => setModelName(event.target.value),
                  }),
            ),
      )

      const promptPane = h('section', { className: 'wp-field grow', key: 'prompt' },
        h('div', { className: 'wp-prow' },
          h('span', null, '人设提示词'),
          h('div', { className: 'wp-ptools' },
            h('button', { className: 'wp-btn ghost small' + (promptMode === 'preview' ? ' active' : ''), type: 'button', onClick: () => setPromptMode('preview') }, '预览'),
            h('button', {
              className: 'wp-btn ghost small' + (promptMode === 'edit' ? ' active' : ''), type: 'button',
              onClick: () => { setPromptDraft(promptData?.effective ?? ''); setPromptMode('edit') },
            }, '编辑'),
          ),
        ),
        promptData === null
          ? h('p', { className: 'wp-sub' }, '提示词读取中…')
          : promptMode === 'preview'
            ? h('div', { className: 'wp-md', dangerouslySetInnerHTML: { __html: renderMarkdown(promptData.effective ?? '') } })
            : h('textarea', { className: 'wp-ptext', value: promptDraft, rows: 12, spellCheck: false, onChange: event => setPromptDraft(event.target.value) }),
        promptMode === 'edit' && promptData !== null
          ? h('div', { className: 'wp-pactions' },
              h('button', { className: 'wp-btn', type: 'button', disabled: promptBusy || promptDraft === promptData.effective, onClick: () => void savePrompt() }, promptBusy ? '保存中…' : '保存'),
              h('button', { className: 'wp-btn ghost', type: 'button', disabled: promptBusy || promptData.promptOverride === null, onClick: () => void resetPrompt() }, '恢复原文'),
            )
          : null,
      )

      const canSave = busy || (!inheritTools && pickedTools.size === 0)
      return [
        h('div', { className: 'wp-scrim', key: 'scrim', onClick: onClose }),
        h('form', { className: 'wp-drawer', key: 'drawer', onSubmit: submit },
          h('div', { className: 'wp-dhead' },
            h('div', null,
              h('h3', { className: 'wp-dtitle' }, '人设设置'),
              h('p', { className: 'wp-dsub' }, persona.displayName || persona.name),
            ),
            h('button', { className: 'wp-icon', type: 'button', 'aria-label': '关闭', onClick: onClose }, ICONS.close),
          ),
          h('div', { className: 'wp-dgrid' },
            h('section', { className: 'wp-dcol', key: 'persona' },
              h('h4', null, '人设'),
              modelPane,
              promptPane,
            ),
            skillPane,
            toolPane,
          ),
          message !== '' ? h('p', { className: 'wp-msg', role: 'alert' }, message) : null,
          h('div', { className: 'wp-dfoot' },
            h('span', { className: 'wp-sub' }, '只对之后创建的该人设子智能体生效；主会话的当前选择立即生效。'),
            h('button', { className: 'wp-btn ghost', type: 'button', disabled: busy, onClick: onClose }, '取消'),
            h('button', { className: 'wp-btn', type: 'submit', disabled: canSave || busy }, busy ? '保存中…' : '保存'),
          ),
        ),
      ]
    }

    function PersonaPage({ connect, connectLlm }) {
      const [state, setState] = useState(null)
      const [busy, setBusy] = useState(true)
      const [error, setError] = useState('')
      const [filter, setFilter] = useState('')
      const [tab, setTab] = useState('mine') // mine=我的人设 | market=市场
      const [category, setCategory] = useState('') // ''=全部分类
      const [editing, setEditing] = useState(null)
      const [hideInstalled, setHideInstalled] = useState(false)
      const [expanded, setExpanded] = useState(() => new Set())
      const [kind, setKind] = useState('expert')
      const [teams, setTeams] = useState([])
      const [teamDraft, setTeamDraft] = useState(null)
      const [teamOpen, setTeamOpen] = useState(false)
      const [teamBusy, setTeamBusy] = useState(false)
      const [teamError, setTeamError] = useState('')

      useEffect(() => { injectStyle() }, []) // 幂等；装配期已注入，仅防御样式被外部移除的情况。

      const seqRef = useRef(0)

      async function run(change) {
        // 代次守卫：只接受最新一次 run 的响应，先发后到的结果不得覆盖列表或忙态。
        const seq = seqRef.current + 1
        seqRef.current = seq
        setBusy(true)
        setError('')
        try {
          const api = await connect()
          if (change) await change(api)
          const next = unwrap(await api.list())
          if (seq !== seqRef.current) return
          setState(next)
        } catch (failure) {
          if (seq !== seqRef.current) return
          setError(failure instanceof Error ? failure.message : '人设读取失败。')
        } finally {
          if (seq === seqRef.current) setBusy(false)
        }
      }

      useEffect(() => { void run() }, [connect])

      async function loadTeams(api = null) {
        const client = api ?? await connect()
        const next = unwrap(await client.listTeams())
        setTeams(Array.isArray(next) ? next : [])
        return next
      }

      function beginTeam(team = null) {
        setTeamError('')
        setTeamDraft({ id: team?.id ?? '', name: team?.name ?? '', memberPersonaIds: [...(team?.memberPersonaIds ?? [])], version: team?.version ?? null })
        setTeamOpen(true)
      }

      function changeTeamMember(personaId, checked) {
        setTeamDraft(current => {
          if (current === null) return current
          const memberPersonaIds = checked
            ? current.memberPersonaIds.includes(personaId) ? current.memberPersonaIds : [...current.memberPersonaIds, personaId]
            : current.memberPersonaIds.filter(id => id !== personaId)
          return { ...current, memberPersonaIds }
        })
      }

      async function saveTeam(event) {
        event.preventDefault()
        if (teamDraft === null) return
        setTeamBusy(true)
        setTeamError('')
        try {
          const api = await connect()
          if (teamDraft.id === '') {
            await unwrap(await api.userCreateTeam(teamDraft.name, teamDraft.memberPersonaIds, null))
          } else {
            await unwrap(await api.userUpdateTeam(teamDraft.id, teamDraft.name, teamDraft.memberPersonaIds, teamDraft.version))
          }
          setTeamOpen(false)
          setTeamDraft(null)
          await loadTeams(api)
        } catch (failure) {
          setTeamError(failure instanceof Error ? failure.message : '专家团保存失败。')
        } finally {
          setTeamBusy(false)
        }
      }

      async function removeTeam(team) {
        if (!team || !window.confirm(`确定删除专家团“${team.name}”吗？`)) return
        setTeamBusy(true)
        setTeamError('')
        try {
          const api = await connect()
          await unwrap(await api.userDeleteTeam(team.id, team.version))
          await loadTeams(api)
        } catch (failure) {
          setTeamError(failure instanceof Error ? failure.message : '专家团删除失败。')
        } finally {
          setTeamBusy(false)
        }
      }

      useEffect(() => {
        void loadTeams().catch(failure => setTeamError(failure instanceof Error ? failure.message : '专家团读取失败。'))
      }, [connect])

      const personas = state?.personas ?? []
      const installedCount = state?.installedCount ?? 0
      const kindPool = personas.filter(persona => kind === 'team' ? persona.expertType === 'team' : persona.expertType !== 'team')
      const minePool = kindPool.filter(persona => persona.installed === true)
      // 分类栏与列表取同一个可见集合，数量才与点进去看到的行数一致。
      const visible = tab === 'mine' ? minePool : kindPool.filter(persona => !(hideInstalled && persona.installed === true))
      const rail = categoryRail(visible)
      // 已选分类的数量降到 0 后不再显示，选中态回到「全部」。
      const selected = rail.some(([name]) => name === category) ? category : ''
      const needle = filter.trim().toLowerCase()
      const scoped = visible
        .filter(persona => selected === '' || labelOf(persona) === selected)
        .filter(persona => needle === '' || [persona.id, persona.displayName, persona.profession, persona.description]
          .some(field => typeof field === 'string' && field.toLowerCase().includes(needle)))

      /** 行渲染：两个 tab 与团队成员共用。 */
      const renderRow = (persona, nested = false) => {
        const canConfigure = persona.installed === true || persona.marketplace === 'custom'
        return h('div', { className: 'wp-row' + (nested ? ' nested' : ''), key: persona.id },
          h('div', { className: 'wp-name' },
            h('strong', { title: persona.displayName || persona.name }, persona.displayName || persona.name),
            h('code', { title: persona.id }, persona.id),
          ),
          h('div', { className: 'wp-skills' },
            persona.marketplace ? h('span', { className: 'wp-chip muted', title: `来源市场：${persona.marketplace}` }, persona.marketplace) : null,
            persona.installed !== true ? h('span', { className: 'wp-chip muted' }, '未入库') : null,
            h('span', { className: 'wp-chip muted' }, labelOf(persona)),
            persona.allow === null
              ? h('span', { className: 'wp-chip muted' }, '继承全部技能')
              : persona.allow.length === 0
                ? h('span', { className: 'wp-chip muted' }, '无可见技能')
                : persona.allow.slice(0, 3).map(name => h('span', { className: 'wp-chip', key: name }, name)),
            persona.allow !== null && persona.allow.length > 3
              ? h('span', { className: 'wp-chip muted' }, `+${persona.allow.length - 3}`)
              : null,
          ),
          h('div', { className: 'wp-actions' },
            h('button', {
              className: 'wp-btn ghost', type: 'button', disabled: busy,
              'aria-label': persona.installed === true ? `把 ${persona.id} 出库` : `入库 ${persona.id}`,
              onClick: () => void run(async api => { unwrap(await api.userSetInstalled(persona.id, persona.installed !== true)) }),
            }, persona.installed === true ? '出库' : '入库'),
            canConfigure ? h('button', {
              className: 'wp-icon', type: 'button', disabled: busy, 'aria-label': `设置 ${persona.id} 的可见技能`,
              onClick: () => setEditing(persona),
            }, ICONS.sliders) : null,
          ),
        )
      }

      /** 专家团卡：树形展开成员，整团出入库，成员可单独操作。 */
      const renderTeam = members => {
        const head = members[0]
        const key = head.plugin
        const fullTeam = kindPool.filter(persona => persona.plugin === key)
        const ids = fullTeam.map(persona => persona.id)
        // 部分入库时整团按钮只装剩下的：卡 cdad05e8「已经在库内了但显示整团入库」。
        const pending = fullTeam.filter(persona => persona.installed !== true).map(persona => persona.id)
        const done = fullTeam.length - pending.length
        const open = expanded.has(key)
        const toggle = () => setExpanded(current => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
        return [
          h('div', { className: 'wp-team', key: `team-${key}` },
            h('div', { className: 'wp-name' },
              h('button', {
                className: 'wp-twist', type: 'button', 'aria-expanded': open,
                'aria-label': `${open ? '收起' : '展开'} ${head.teamName || key} 的成员`, onClick: toggle,
              }, open ? '▾' : '▸', h('strong', { title: head.teamName || key }, head.teamName || key)),
              h('code', { title: key }, key),
            ),
            h('div', { className: 'wp-skills' },
              h('span', { className: 'wp-chip' }, '专家团'),
              h('span', { className: 'wp-chip muted' }, `${fullTeam.length} 人 · ${done} 已入库`),
              h('span', { className: 'wp-chip muted' }, labelOf(head)),
            ),
            h('div', { className: 'wp-actions' },
              done === fullTeam.length
                ? h('button', {
                    className: 'wp-btn ghost', type: 'button', disabled: busy,
                    'aria-label': `整团出库 ${key}`,
                    onClick: () => void run(async api => { unwrap(await api.userSetInstalledMany(ids, false)) }),
                  }, '整团出库')
                : h('button', {
                    className: 'wp-btn', type: 'button', disabled: busy,
                    'aria-label': `整团入库 ${key}（${pending.length} 个待入库）`,
                    onClick: () => void run(async api => { unwrap(await api.userSetInstalledMany(pending, true)) }),
                  }, done === 0 ? `整团入库（${pending.length}）` : `入库剩余（${pending.length}）`),
            ),
          ),
          // 展开列全部成员（未入库的照常列出，行内自带「未入库」与入库按钮）：卡 cdad05e8「9 位专家只显示 1 位」。
          open ? fullTeam.map(persona => renderRow(persona, true)) : null,
        ]
      }

      // 专家平铺；专家团按 plugin 分组，整团动作使用完整成员。
      const groups = new Map()
      for (const persona of scoped) {
        const bucket = groups.get(persona.plugin) ?? []
        bucket.push(persona)
        groups.set(persona.plugin, bucket)
      }

      let body
      if (state === null && busy) {
        body = h('div', { className: 'wp-state', role: 'status' }, h('p', null, '正在读取人设…'))
      } else if (state === null) {
        body = h('div', { className: 'wp-state', role: 'alert' },
          h('p', null, error || '人设读取失败。'),
          h('button', { className: 'wp-btn ghost', type: 'button', disabled: busy, onClick: () => void run() }, '重新读取'),
        )
      } else if (personas.length === 0) {
        body = h('div', { className: 'wp-empty' },
          h('p', null, '还没有导入任何人设。'),
          h('p', { className: 'wp-sub' }, '从人设市场的专家目录读取 agents/*.md 与 skills/*/SKILL.md。'),
          h('button', {
            className: 'wp-btn', type: 'button', disabled: busy,
            onClick: () => void run(async api => { unwrap(await api.userImport()) }),
          }, ICONS.refresh, '从市场导入'),
        )
      } else if (scoped.length === 0) {
        body = h('div', { className: 'wp-empty' }, h('p', null,
          tab === 'mine'
            ? '当前筛选下没有已入库的人设。请清除搜索或分类筛选，或去「市场」tab 挑选入库。'
            : '当前筛选下没有匹配的人设。请清除搜索、分类或「忽略已入库」筛选。'))
      } else {
        body = h('div', { className: 'wp-list' }, [...groups.entries()].map(([key, bucket]) => h('div', { key },
          kind === 'team' ? renderTeam(bucket) : bucket.map(persona => renderRow(persona)),
        )))
      }

      return h('section', { className: 'wp-page', 'aria-label': '智能体人设', 'aria-busy': busy },
        h('header', { className: 'wp-head' },
          h('div', null,
            h('h2', { className: 'wp-title' }, '智能体人设'),
            h('p', { className: 'wp-sub' }, state === null
              ? '导入专家人设，入库后供子智能体选用。'
              : `缓存 ${personas.length} 条 · 已入库 ${installedCount} 条（只有已入库的人设对子智能体可见）`),
          ),
          h('div', { className: 'wp-actions' },
            h('button', {
              className: 'wp-btn ghost', type: 'button', disabled: busy || teamBusy,
              onClick: () => void loadTeams(),
            }, '刷新团队'),
            h('button', {
              className: 'wp-btn', type: 'button', disabled: busy || teamBusy,
              onClick: () => beginTeam(),
            }, '新建专家团'),
            h('button', {
              className: 'wp-btn', type: 'button', disabled: busy,
              onClick: () => void run(async api => { unwrap(await api.userImport()) }),
            }, ICONS.refresh, busy ? '扫描中…' : '重新扫描（含远程市场）'),
          ),
        ),
        h('div', { className: 'wp-team-editor', 'aria-label': '专家团管理' },
          teamError !== '' ? h('p', { className: 'wp-msg', role: 'alert' }, teamError) : null,
          teams.map(team => h('div', { className: 'wp-team-edit', key: team.id },
            h('strong', null, team.name),
            h('span', { className: 'wp-sub' }, `${team.availableMemberIds?.length ?? team.memberPersonaIds.length}/${team.memberPersonaIds.length} 人已入库`),
            h('button', { className: 'wp-btn ghost', type: 'button', disabled: teamBusy, onClick: () => beginTeam(team) }, '编辑'),
            h('button', { className: 'wp-btn ghost', type: 'button', disabled: teamBusy, onClick: () => void removeTeam(team) }, '删除'),
          )),
        ),
        h('div', { className: 'wp-panel wp-browser' },
          h('aside', { className: 'wp-rail', 'aria-label': '人设分类' },

            h('p', { className: 'wp-sub' }, '分类'),
            rail.map(([name, count]) => h('button', { className: 'wp-cat' + ((selected || '全部') === name ? ' active' : ''), key: name, type: 'button', onClick: () => setCategory(name === '全部' ? '' : name) },
              name, h('span', null, count))),
          ),
          h('div', { className: 'wp-results' },
          h('div', { className: 'wp-filters' },
            h('div', { className: 'wp-kinds', role: 'tablist', 'aria-label': '人设类型' },
              [['expert', '专家'], ['team', '专家团']].map(([value, label]) => h('button', { className: 'wp-tab' + (kind === value ? ' active' : ''), role: 'tab', 'aria-selected': kind === value, key: value, type: 'button', onClick: () => { setKind(value); setCategory(''); setExpanded(new Set()) } }, label)),
            ),
            h('button', {
              className: 'wp-tab' + (tab === 'mine' ? ' active' : ''), type: 'button',
              onClick: () => { setTab('mine'); setCategory('') },
            }, `我的人设 ${minePool.length}`),
            h('button', {
              className: 'wp-tab' + (tab === 'market' ? ' active' : ''), type: 'button',
              onClick: () => { setTab('market'); setCategory('') },
            }, `市场 ${kindPool.length}`),
            h('div', { className: 'wp-search' },
              ICONS.search,
              h('input', {
                value: filter, placeholder: '搜索人设、专业或插件', 'aria-label': '搜索人设',
                spellCheck: false, autoComplete: 'off', onChange: event => setFilter(event.target.value),
              }),
            ),
            tab === 'market' ? h('label', { className: 'wp-check' },
              h('input', { type: 'checkbox', checked: hideInstalled, onChange: event => setHideInstalled(event.target.checked) }),
              '忽略已入库',
            ) : null,
            scoped.length > 0 ? h('span', { className: 'wp-count' }, scoped.length) : null,
          ),
          state !== null && error !== '' ? h('p', { className: 'wp-msg', role: 'alert' }, error) : null,
          body,
          ),
        ),
        teamOpen && teamDraft ? h('form', { className: 'wp-team-dialog', 'aria-label': '编辑专家团', onSubmit: saveTeam },
          h('div', { className: 'wp-team-dialog-card' },
            h('h3', { className: 'wp-dtitle' }, teamDraft.id === '' ? '新建专家团' : '编辑专家团'),
            h('label', { className: 'wp-field' }, '名称', h('input', { value: teamDraft.name, required: true, maxLength: 80, onChange: event => setTeamDraft(current => current === null ? current : { ...current, name: event.target.value }) })),
            h('div', { className: 'wp-team-members', 'aria-label': '已入库人设' }, personas.filter(persona => persona.installed === true).map(persona => h('label', { key: persona.id },
              h('input', { type: 'checkbox', checked: teamDraft.memberPersonaIds.includes(persona.id), onChange: event => changeTeamMember(persona.id, event.target.checked) }),
              persona.displayName || persona.name || persona.id,
            ))),
            teamError !== '' ? h('p', { className: 'wp-msg', role: 'alert' }, teamError) : null,
            h('div', { className: 'wp-dfoot' },
              h('button', { className: 'wp-btn ghost', type: 'button', disabled: teamBusy, onClick: () => { setTeamOpen(false); setTeamDraft(null) } }, '取消'),
              h('button', { className: 'wp-btn', type: 'submit', disabled: teamBusy || teamDraft.name.trim() === '' }, teamBusy ? '保存中…' : '保存'),
            ),
          ),
        ) : null,
        editing ? h(SkillsDrawer, {
          persona: editing,
          connect,
          onClose: () => setEditing(null),
          connectLlm,
          onSave: async (id, next) => {
            const api = await connect()
            unwrap(await api.userSetVisibleSkills(id, next.allow))
            unwrap(await api.userSetTools(id, next.tools))
            unwrap(await api.userSetDefaultModel(id, next.model))
            setState(unwrap(await api.list()))
          },
        }) : null,
      )
    }

    const labelOf = persona => persona.categoryLabel || '未分类'

    /** 分类栏：首位恒为「全部」，其余只列 pool 里出现过的分类，保持首次出现顺序。 */
    function categoryRail(pool) {
      const rail = new Map()
      for (const persona of pool) rail.set(labelOf(persona), (rail.get(labelOf(persona)) ?? 0) + 1)
      return [['全部', pool.length], ...rail]
    }

    /** hero 槽人设选择器：读人设投影，调 selectPersona 保存。 */
    function PersonaHero(props) {
      const { sessionId, connect } = props
      const projection = typeof props.useProjection === 'function' ? props.useProjection('workbuddyPersona') : undefined
      const selected = typeof projection === 'object' && projection !== null ? projection.personaId ?? null : null
      const teamProjection = typeof props.useProjection === 'function' ? props.useProjection('workbuddyTeam') : undefined
      const selectedTeamId = typeof teamProjection === 'object' && teamProjection !== null ? teamProjection.teamId ?? null : null
      const [open, setOpen] = useState(false)
      const [installed, setInstalled] = useState(null)
      const [error, setError] = useState('')
      const [teams, setTeams] = useState(null)
      const rootRef = useRef(null)

      useEffect(() => {
        function onDocClick(event) {
          if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
        }
        document.addEventListener('mousedown', onDocClick)
        return () => document.removeEventListener('mousedown', onDocClick)
      }, [])

      async function toggleMenu() {
        setOpen(current => {
          const next = !current
          if (next && (installed === null || teams === null)) {
            void (async () => {
              try {
                const api = await connect()
                if (installed === null) {
                  try {
                    const state = unwrap(await api.list())
                    setInstalled(state.personas.filter(persona => persona.installed === true))
                  } catch (failure) {
                    setError(failure instanceof Error ? failure.message : '人设读取失败。')
                  }
                }
                if (teams === null) {
                  try {
                    const list = unwrap(await api.listTeams())
                    setTeams(Array.isArray(list) ? list : [])
                  } catch (failure) {
                    setError(failure instanceof Error ? failure.message : '专家团读取失败。')
                  }
                }
              } catch (failure) {
                setError(failure instanceof Error ? failure.message : '人设读取失败。')
              }
            })()
          }
          return next
        })
      }

      if (!sessionId) return null
      const table = installed ?? []
      const teamRows = Array.isArray(teams) ? teams : []
      const selectedTeam = selectedTeamId !== null ? teamRows.find(team => team.id === selectedTeamId) : undefined
      const memberIds = selectedTeam !== undefined && Array.isArray(selectedTeam.memberPersonaIds) ? selectedTeam.memberPersonaIds : []
      const availableIds = selectedTeam !== undefined && Array.isArray(selectedTeam.availableMemberIds) ? selectedTeam.availableMemberIds : []
      const members = memberIds.map(id => {
        const persona = table.find(item => item.id === id)
        return {
          id,
          name: persona !== undefined ? (persona.displayName || persona.name) : id,
          available: availableIds.includes(id) || (persona !== undefined && persona.installed === true),
        }
      })
      const current = selected !== null && installed !== null
        ? table.find(persona => persona.id === selected)
        : undefined
      const personaLabel = selected === null
        ? '人设'
        : installed === null
          ? '人设（读取中…）'
          : current !== undefined
            ? (current.displayName || current.name)
            : '人设（未知）'
      const label = selectedTeamId === null
        ? personaLabel
        : selectedTeam !== undefined
          ? `团队：${selectedTeam.name}（${availableIds.length} 人）`
          : '团队（不可用）'

      // 专家团与专家分区显示（卡 61569f7e）：list() 已下发 expertType 与 teamName，
      // 客户端按 expertType 分组；专家团选择走 teams.json 的独立投影，不混入人设分区。
      const groups = [
        { kind: 'team', label: '专家团', rows: table.filter(persona => persona.expertType === 'team') },
        { kind: 'agent', label: '专家', rows: table.filter(persona => persona.expertType !== 'team') },
      ].filter(group => group.rows.length > 0)

      const selectTeam = teamId => {
        void (async () => {
          try { const api = await connect(); unwrap(await api.selectTeam(sessionId, teamId)) }
          catch (failure) { setError(failure instanceof Error ? failure.message : '选择专家团失败。') }
        })()
      }

      return h('div', { className: 'wp-hero', ref: rootRef },
        h('button', { className: 'wp-btn ghost', type: 'button', 'aria-label': '选择主会话人设', onClick: toggleMenu }, label),
        open ? h('div', { className: 'wp-hero-menu', role: 'menu' },
          table.length === 0 && error === ''
            ? h('p', { className: 'wp-sub', style: { padding: '8px 10px' } }, '还没有已入库人设。去设置页「智能体人设」入库。')
            : null,
          error !== '' ? h('p', { className: 'wp-msg', style: { padding: '8px 10px' } }, error) : null,
          teamRows.length > 0 || selectedTeamId !== null ? h('div', { className: 'wp-hero-section', key: 'section-teams' },
            h('p', { className: 'wp-hero-group' }, `我的专家团（${teamRows.length}）`),
            h('button', {
              className: 'wp-hero-item' + (selectedTeamId === null ? ' active' : ''), type: 'button', role: 'menuitem',
              onClick: () => selectTeam(null),
            }, '全部人设（旧行为）'),
            teamRows.map(team => h('button', {
              className: 'wp-hero-item' + (team.id === selectedTeamId ? ' active' : ''), type: 'button', role: 'menuitem',
              key: team.id, 'data-team-id': team.id,
              onClick: () => selectTeam(team.id),
            },
              h('strong', null, team.name),
              h('code', null, `${Array.isArray(team.availableMemberIds) ? team.availableMemberIds.length : 0} 人`),
            )),
          ) : null,
          selectedTeam !== undefined ? h('div', { className: 'wp-hero-section', key: 'section-team-members' },
            h('p', { className: 'wp-hero-group' }, `团队成员（${members.length}）`),
            members.length === 0
              ? h('p', { className: 'wp-sub', style: { padding: '4px 10px' } }, '这个专家团还没有成员。')
              : members.map(member => h('button', {
                className: 'wp-hero-item' + (member.id === selected ? ' active' : ''), type: 'button', role: 'menuitem',
                key: member.id, 'data-member-id': member.id, disabled: !member.available,
                onClick: () => {
                  if (!member.available) return
                  setOpen(false)
                  void (async () => {
                    try { const api = await connect(); unwrap(await api.selectPersona(sessionId, member.id)) }
                    catch (failure) { setError(failure instanceof Error ? failure.message : '选择失败。') }
                  })()
                },
              },
                h('strong', null, member.name + (member.available ? '' : '（不可用）')),
                h('code', null, member.id),
              )),
          ) : null,
          selected !== null ? h('button', {
            className: 'wp-hero-item', type: 'button', role: 'menuitem', onClick: () => {
              setOpen(false)
              void (async () => {
                try { const api = await connect(); unwrap(await api.selectPersona(sessionId, null)) }
                catch (failure) { setError(failure instanceof Error ? failure.message : '取消失败。') }
              })()
            },
          }, h('strong', null, '不使用人设')) : null,
          groups.map(group => h('div', { className: 'wp-hero-section', key: `section-${group.kind}` },
            h('p', { className: 'wp-hero-group' }, `${group.label}（${group.rows.length}）`),
            group.rows.map(persona => h('button', {
              className: 'wp-hero-item' + (persona.id === selected ? ' active' : ''), type: 'button', role: 'menuitem', key: persona.id,
              'data-persona-kind': group.kind,
              onClick: () => {
                setOpen(false)
                void (async () => {
                  try { const api = await connect(); unwrap(await api.selectPersona(sessionId, persona.id)) }
                  catch (failure) { setError(failure instanceof Error ? failure.message : '选择失败。') }
                })()
              },
            },
              h('strong', null, persona.displayName || persona.name),
              h('code', null, persona.id),
            )),
          )),
        ) : null,
      )
    }

    /**
     * 顶栏只读人设标记：主会话读投影，子智能体由宿主分配表兜底。
     * order 30 < rea 开关的 40，因此显示在其左侧；不可点击修改。
     */
    function PersonaBadge(props) {
      const sessionId = props.sessionId
      const projection = typeof props.useProjection === 'function' ? props.useProjection('workbuddyPersona') : undefined
      const projected = projection && typeof projection === 'object' ? projection.personaId : null
      const [label, setLabel] = useState(null)

      useEffect(() => {
        if (!sessionId || !props.connect) return undefined
        let alive = true
        ;(async () => {
          try {
            const api = await props.connect()
            const info = unwrap(await api.sessionPersona(sessionId, projected ?? null))
            if (alive) setLabel(info?.personaId ? (info.label || info.personaId) : null)
          } catch {
            if (alive) setLabel(null)
          }
        })()
        return () => { alive = false }
      }, [sessionId, projected, props.connect])

      if (!label) return null
      return h('span', {
        className: 'wp-badge', title: `当前人设：${label}`, 'data-wp-persona': label,
      }, h(PanelIcon, { size: 12 }), h('span', null, label))
    }

    function apply(ctx) {
      // hero/header 槽组件先于设置页渲染：样式必须在装配期注入一次，否则 .wp-hero-menu 无定位规则。
      injectStyle()
      let mounted
      function connect() {
        mounted ??= (async () => {
          await ctx.remote.$mount(remote)
          const api = ctx.get('remote.workbuddyPersonas')
          if (!api) throw new Error('人设服务不可用。')
          return api
        })().catch((error) => {
          mounted = undefined
          throw new Error(`人设服务不可用：${error?.message ?? error}`, { cause: error })
        })
        return mounted
      }
      /** 客户端侧的模型目录服务；远端未挂载时返回 null，抽屉自动隐藏模型选择。 */
      function connectLlm() {
        try {
          return ctx.get('remote.llm') ?? null
        } catch {
          return null
        }
      }
      const renderPage = () => h(PersonaPage, { connect, connectLlm })
      ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main', key: 'personas',
      }, renderPage)), 'personas: main panel')
      ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: 'personas', order: 30, label: () => '智能体人设',
      }, (owner = {}) => h(PanelIcon, { size: owner.size ?? 16 }))), 'personas: sidebar entry')
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: 'personas', order: 120, label: () => '智能体人设',
      }, renderPage)), 'personas: settings section')
      ctx.effect(() => ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
        name: 'conversation.hero.options', id: 'personas-hero', order: 20,
        inject: props => ({ sessionId: typeof props === 'object' && props ? props.sessionId : props }),
      }, props => h(PersonaHero, { ...props, connect }))), 'personas: hero persona picker')
      ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities', id: 'personas-badge', order: 30,
        inject: sessionId => ({ sessionId }),
      }, props => h(PersonaBadge, { ...props, connect }))), 'personas: header persona badge')
    }

    return { name: 'personas', inject: ['slots', 'remote', 'remote.llm', 'sessions'], apply }
  },
})
