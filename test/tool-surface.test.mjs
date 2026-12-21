import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../src/host/index.js';
import { invalidateCache, saveCache, setInstalled } from '../src/host/workbuddy.js';

// 设计稿 §7：personas 工具面只讲怎么选人设派子代理，不讲人设怎么做。
// 描述、参数与四个动作的返回文案里，不得出现任何做法词、文件格式或目录路径。
const FORBIDDEN = ['import', 'install', 'configure', '.codebuddy-plugin', 'plugin.json', 'personas/custom', 'teams.json', 'PERSONA_WRITE', '人设创建'];

function assertClean(label, text) {
  for (const word of FORBIDDEN) assert.ok(!text.includes(word), `${label} 含做法词「${word}」`);
}

/** 最小宿主：只要能注册并执行 personas 工具，不挂投影、不发 agent/created。 */
function toolHarness(root) {
  const savedHome = process.env.DSH_HOME;
  const savedStub = globalThis.__DSH_TOOLS_STUB__;
  process.env.DSH_HOME = root;
  globalThis.__DSH_TOOLS_STUB__ = definition => definition;
  invalidateCache();
  let personasTool;
  const session = { header: { id: 's1' }, readEvents: async () => [] };
  apply({
    on: () => {},
    provide: () => {},
    get: name => name === 'sessions' ? { get: id => id === session.header.id ? session : undefined } : undefined,
    effect: fn => fn(),
    inject: (_names, fn) => fn({ sessionProjections: new Map(), get: () => undefined }),
    tools: { register: tool => { personasTool = tool; return () => {}; } },
    logger: { warn: () => {} },
  });
  const exec = { agent: { session } };
  const run = args => Promise.resolve(personasTool.execute(args, exec)).then(String);
  return {
    tool: personasTool,
    run,
    dispose() {
      invalidateCache();
      globalThis.__DSH_TOOLS_STUB__ = savedStub;
      if (savedHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedHome;
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test('工具描述与参数只剩派发面，不含任何做法词', () => {
  const h = toolHarness(mkdtempSync(join(tmpdir(), 'wbp-surface-')));
  try {
    assertClean('description', h.tool.description);
    assert.deepEqual(Object.keys(h.tool.parameters).sort(), ['action', 'personas', 'query']);
    assert.deepEqual(h.tool.parameters.action.enum, ['list', 'use', 'clear', 'status']);
    for (const [name, parameter] of Object.entries(h.tool.parameters)) assertClean(`parameters.${name}`, parameter.description ?? '');
  } finally {
    h.dispose();
  }
});

test('四个动作在空库与已入库两种状态下的返回文案都不含做法词', async () => {
  const h = toolHarness(mkdtempSync(join(tmpdir(), 'wbp-surface-')));
  try {
    // 空库：list/use 的空结果引导用户去设置页，不教做法
    assertClean('list(空库)', await h.run({ action: 'list' }));
    assert.match(await h.run({ action: 'list' }), /请用户在设置页入库/);
    assertClean('use(空库)', await h.run({ action: 'use', personas: ['demo/x'] }));
    assertClean('status(空队列)', await h.run({ action: 'status' }));
    assertClean('clear', await h.run({ action: 'clear' }));

    // 已入库一条：匹配文案、入队文案、队列状态同样干净
    saveCache([{ id: 'demo/x', name: 'X', prompt: 'p'.repeat(200), skills: [], allow: null }]);
    setInstalled('demo/x', true);
    assertClean('list(query)', await h.run({ action: 'list', query: 'x' }));
    assertClean('list(计数)', await h.run({ action: 'list' }));
    assertClean('use(入队)', await h.run({ action: 'use', personas: ['demo/x'] }));
    assertClean('status(队列)', await h.run({ action: 'status' }));
  } finally {
    h.dispose();
  }
});
