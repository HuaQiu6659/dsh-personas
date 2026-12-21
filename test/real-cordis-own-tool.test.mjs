/**
 * 真实 Cordis fixture：复现 "scope own 后注册绕过 tools.restrict(allow)"。
 *
 * 完整命令（无 DSH_ELECTRON 覆盖时）：
 *   ELECTRON_RUN_AS_NODE=1 "/c/Users/31633/AppData/Local/Programs/DeepSeek Harness/DeepSeek Harness.exe" \
 *     "C:/Users/31633/AppData/Local/Temp/<fixture>.cjs" \
 *     "C:/Users/31633/AppData/Local/Programs/DeepSeek Harness/resources/app.asar/dsh/node_modules/@deepseek-ai"
 *
 * npm test 会自动运行本文件；宿主不在默认路径时用 DSH_ELECTRON 指向可执行文件。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const electron = process.env.DSH_ELECTRON
  ?? join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DeepSeek Harness', 'DeepSeek Harness.exe');
const moduleBase = join(dirname(electron), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai');

// 0.3.0-rc.2 moved service exposure behind the loader/app boot: a bare Context plus
// plugin(SystemPrompt)/plugin(ToolsService) no longer registers 'tools' (the fibers settle, but
// ctx.get('tools') and ctx.reflect.store stay empty), so these three fixtures cannot assemble a
// ToolsService graph. Probe that capability once and annotate it by name instead of letting each
// fixture die with a raw TypeError from inside the child process.
const hostServiceGraph = (() => {
  if (!existsSync(electron)) return { ok: false, reason: '宿主可执行文件不存在' };
  const dir = mkdtempSync(join(tmpdir(), 'personas-cordis-probe-'));
  try {
    const probe = join(dir, 'probe.cjs');
    writeFileSync(probe, String.raw`
'use strict';
const path = require('node:path');
const base = process.argv[2];
const { Context } = require(path.join(base, 'cordis/lib/index.js'));
const { ToolsService } = require(path.join(base, 'dsh-tools/lib/index.js'));
const { SystemPrompt } = require(path.join(base, 'dsh-system-prompt/lib/index.js'));
(async () => {
  const root = new Context();
  await root.plugin(SystemPrompt);
  await root.plugin(ToolsService);
  process.stdout.write(JSON.stringify({ tools: typeof root.get('tools') }));
})().catch((error) => { console.error(error); process.exitCode = 1; });
`, 'utf8');
    const out = execFileSync(electron, [probe, moduleBase], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: 30000,
    });
    const { tools } = JSON.parse(out);
    return tools === 'object' || tools === 'function'
      ? { ok: true }
      : { ok: false, reason: "宿主 0.3.0-rc.2：裸 Context + plugin(ToolsService) 不再暴露 'tools' 服务（store 为空），真实 Cordis 夹具需 loader/app-boot 公开装配入口，待上游提供" };
  } catch (error) {
    return { ok: false, reason: `宿主服务探针失败：${error.message}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

const fixture = String.raw`
'use strict';
const path = require('node:path');
const base = process.argv[2];
const { Context } = require(path.join(base, 'cordis/lib/index.js'));
const { SystemPrompt } = require(path.join(base, 'dsh-system-prompt/lib/index.js'));
const { ToolsService } = require(path.join(base, 'dsh-tools/lib/index.js'));
const { createScope, scopeOf } = require(path.join(base, 'dsh-scope/lib/index.js'));

const tool = (name) => ({
  name, description: name,
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object', properties: {} }, render: () => ({}) },
  execute: async () => ({ output: {} }),
});

(async () => {
  const root = new Context();
  await root.plugin(SystemPrompt);
  await root.plugin(ToolsService);
  const rootTools = root.get('tools');
  const global1 = rootTools.register(tool('allowed-global'));
  const global2 = rootTools.register(tool('denied-global'));

  const scope = createScope(root, { agent: 'fixture' });
  const scopedTools = scope.ctx.get('tools');
  const restriction = scopedTools.restrict({ allow: ['allowed-global'] });
  const later = scopedTools.register(tool('same-scope-later'));

  let ownNameRejected = false;
  try { scopedTools.restrict({ allow: ['same-scope-later'] }); }
  catch { ownNameRejected = true; }

  const view = rootTools.view(scopeOf(scope.ctx));
  process.stdout.write(JSON.stringify({
    visible: [...view.visible.keys()],
    restrictable: [...view.restrictableNames],
    ownNameRejected,
  }));

  restriction();
  later();
  global1();
  global2();
  scope.dispose();
})().catch((error) => { console.error(error); process.exitCode = 1; });
`;

const personaRootUrl = new URL('../src/host/index.js', import.meta.url).href;

const personaFixture = String.raw`
'use strict';
const path = require('node:path');
const base = process.argv[2];
const sourceUrl = process.argv[3];
const mode = process.argv[4];
const { Context } = require(path.join(base, 'cordis/lib/index.js'));
const { SystemPrompt } = require(path.join(base, 'dsh-system-prompt/lib/index.js'));
const { ToolsService } = require(path.join(base, 'dsh-tools/lib/index.js'));
const { createScope, scopeOf } = require(path.join(base, 'dsh-scope/lib/index.js'));

const tool = (name) => ({
  name, description: name,
  parameters: { type: 'object', properties: {} },
  output: { schema: { type: 'object', properties: {} }, render: () => ({}) },
  execute: async () => ({ output: {} }),
});

(async () => {
  globalThis.__DSH_SCOPE_OF__ = scopeOf;
  const { applyPersonaRules } = await import(sourceUrl);
  const root = new Context();
  await root.plugin(SystemPrompt);
  await root.plugin(ToolsService);
  const rootTools = root.get('tools');
  const global1 = rootTools.register(tool('allowed-global'));
  const global2 = rootTools.register(tool('denied-global'));
  const scope = createScope(root, { agent: 'mixed' });
  const scopedTools = scope.ctx.get('tools');
  const own = scopedTools.register(tool('same-scope-later'));
  const personaTools = mode === 'own-only' ? ['same-scope-later'] : ['allowed-global', 'same-scope-later'];
  const persona = { id: 'fixture/mixed', tools: personaTools };
  const agent = { session: { header: { id: 'mixed', origin: 'subagent' } } };
  const disposers = applyPersonaRules(scope.ctx, persona, agent, { record: () => {} });
  const view = rootTools.view(scopeOf(scope.ctx));
  const visible = [...view.visible.keys()];
  for (const dispose of disposers.reverse()) dispose();
  const afterDisposeVisible = [...rootTools.view(scopeOf(scope.ctx)).visible.keys()];
  process.stdout.write(JSON.stringify({ visible, afterDisposeVisible, personaTools: persona.tools, disposers: disposers.length }));
  own(); global2(); global1(); scope.dispose();
})().catch((error) => { console.error(error); process.exitCode = 1; });
`;

test('真实 Cordis：混合 allow 不得让全局工具整单漏过', { skip: !hostServiceGraph.ok && hostServiceGraph.reason }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'personas-cordis-persona-'));
  try {
    const script = join(dir, 'fixture.cjs');
    writeFileSync(script, personaFixture, 'utf8');
    const stdout = execFileSync(electron, [script, moduleBase, personaRootUrl, 'mixed'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: 30000,
    });
    const result = JSON.parse(stdout);
    assert.ok(result.visible.includes('allowed-global'));
    assert.ok(!result.visible.includes('denied-global'), 'own 名导致整单 restrict 失败会漏掉 denied-global');
    assert.ok(result.visible.includes('same-scope-later'), 'own 工具不在可限制集合，仍可见');
    assert.deepEqual(result.personaTools, ['allowed-global', 'same-scope-later'], '原 allow 名单不能被改写');
    assert.ok(result.afterDisposeVisible.includes('denied-global'), 'disposer 必须恢复原可见面');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('真实 Cordis：allow 只含 own 时全局全隐藏且名单不变', { skip: !hostServiceGraph.ok && hostServiceGraph.reason }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'personas-cordis-ownonly-'));
  try {
    const script = join(dir, 'fixture.cjs');
    writeFileSync(script, personaFixture, 'utf8');
    const stdout = execFileSync(electron, [script, moduleBase, personaRootUrl, 'own-only'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: 30000,
    });
    const result = JSON.parse(stdout);
    assert.deepEqual(result.visible, ['same-scope-later'], '空交集必须 restrict({allow:[]}) 隐藏全部全局');
    assert.deepEqual(result.personaTools, ['same-scope-later'], '原 allow 名单不能被改写');
    assert.ok(result.afterDisposeVisible.includes('allowed-global'));
    assert.ok(result.afterDisposeVisible.includes('denied-global'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('真实 Cordis：同 scope 后注册工具绕过 persona allow', { skip: !hostServiceGraph.ok && hostServiceGraph.reason }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'personas-cordis-fixture-'));
  try {
    const script = join(dir, 'fixture.cjs');
    writeFileSync(script, fixture, 'utf8');
    const stdout = execFileSync(electron, [script, moduleBase], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: 30000,
    });
    const result = JSON.parse(stdout);
    assert.ok(result.visible.includes('allowed-global'));
    assert.ok(!result.visible.includes('denied-global'));
    assert.ok(result.visible.includes('same-scope-later'), 'own 后注册必须绕过 allow');
    assert.deepEqual(result.restrictable, ['allowed-global', 'denied-global']);
    assert.equal(result.ownNameRejected, true, 'restrict 不能命名 own 工具');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
