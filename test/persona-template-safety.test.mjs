import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyPersona, personaText } from '../src/host/index.js';
import { sanitizePromptTemplate } from '../src/host/template-safety.js';

/**
 * 宿主提示词 parser 语义复刻（DSH 安装目录 resources/app.asar 只读取证，
 * offset 150307019 词法定义 + 150312425 interpolate 循环）：
 * `{{组}}` 名必须匹配 /^[a-z][a-z0-9_]*$/ 且在当轮注册变量表内，
 * 否则整轮系统提示词组装抛错（"malformed/unknown prompt variable reference"）。
 */
const VARIABLE_NAME = /^[a-z][a-z0-9_]*$/;
const GROUP_AT = /^\{\{([^{}]*)\}\}/;
function hostInterpolate(section, variables = {}) {
  const text = section.text;
  let result = '';
  let last = 0;
  for (let open = text.indexOf('{{'); open >= 0; open = text.indexOf('{{', last)) {
    const group = GROUP_AT.exec(text.slice(open));
    if (group === null) {
      if (text.indexOf('}}', open + 2) >= 0) {
        throw new Error(`malformed prompt variable reference at "${text.slice(open, open + 16)}…" in section "${section.name}"`);
      }
      result += text.slice(last, open + 2);
      last = open + 2;
      continue;
    }
    const name = group[0].slice(2, -2);
    if (!VARIABLE_NAME.test(name)) {
      throw new Error(`malformed prompt variable reference "{{${name}}}" in section "${section.name}"`);
    }
    if (!Object.hasOwn(variables, name)) {
      throw new Error(`unknown prompt variable "{{${name}}}" in section "${section.name}"`);
    }
    result += text.slice(last, open) + String(variables[name]);
    last = open + group[0].length;
  }
  return result + text.slice(last);
}

function localDate() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

test('市场人设的 Go 模板变量 {{.CurrentDate}} 注入后不再整轮失败', () => {
  const persona = { id: 'market/deep-research', prompt: '今天是 {{.CurrentDate}}。请开始研究。' };
  const text = personaText(persona);
  assert.doesNotThrow(() => hostInterpolate({ name: 'personas:persona', text }, { provider: 'p', model: 'm' }));
  assert.equal(text, `今天是 ${localDate()}。请开始研究。`);
});

test('其余 Go 点变量与未知简单变量被中和，宿主内置变量保留', () => {
  const persona = {
    id: 'x/y',
    prompt: '预算 {{.Budget}} 任务 {{.Task}} 目录 {{cwd}} 供应商 {{provider}} 模型 {{model}}',
  };
  const text = personaText(persona);
  const rendered = hostInterpolate({ name: 'personas:persona', text }, { provider: 'p', model: 'm' });
  assert.equal(rendered, '预算 {.Budget} 任务 {.Task} 目录 {cwd} 供应商 p 模型 m');
  assert.equal(text.match(/\{\{[^{}]*\}\}/g)?.join('|') ?? '', '{{provider}}|{{model}}');
});

test('技能目录里的模板变量同样被中和', () => {
  const persona = {
    id: 'x/z',
    prompt: '本体。',
    allow: ['s'],
    skills: [{ name: 's', description: '{{.Budget}} 预算' }],
  };
  const text = personaText(persona);
  assert.doesNotThrow(() => hostInterpolate({ name: 'personas:persona', text }, {}));
  assert.ok(!text.includes('{{'));
  assert.match(text, /\{\.Budget\}/);
});

test('applyPersona 注入的 section 文本可直接过宿主 parser', () => {
  const sections = [];
  const ctx = {
    get: key => key === 'systemPrompt'
      ? { section: s => sections.push(s), getSectionOrder: () => 10200 }
      : undefined,
  };
  const persona = { id: 'market/deep-research', prompt: '今天是 {{.CurrentDate}}。' };
  applyPersona({ ctx }, persona, d => d);
  assert.equal(sections.length, 1);
  assert.doesNotThrow(() => hostInterpolate(sections[0], { provider: 'p', model: 'm' }));
  assert.match(sections[0].text, /今天是 \d{4}-\d{2}-\d{2}。/);
});

test('无模板的人设文本逐字保留（无副作用）', () => {
  const persona = { id: 'plain/x', prompt: '你好世界。' };
  assert.equal(personaText(persona), '你好世界。');
});

test('三连花括号不再拼出宿主会执行的 {{name}} 组', () => {
  for (const raw of ['{{{foo}}}', '{{{.CurrentDate}}}', '{{{}}}']) {
    const text = sanitizePromptTemplate(raw);
    assert.ok(!text.includes('{{'), `${raw} 输出仍含 {{：${JSON.stringify(text)}`);
    assert.doesNotThrow(() => hostInterpolate({ name: 'personas:persona', text }, { provider: 'p', model: 'm' }), raw);
  }
});

test('孤立 {{ 后面没有 }} 时逐字保留（保真）', () => {
  const raw = '模板片段：{{ 未闭合';
  assert.equal(sanitizePromptTemplate(raw), raw);
  assert.doesNotThrow(() => hostInterpolate({ name: 'personas:persona', text: raw }, { provider: 'p', model: 'm' }));
});

test('孤立 {{ 后面还有 }} 时拆开，避免宿主 malformed', () => {
  const raw = '片段 {{ a } b }} 尾巴';
  const text = sanitizePromptTemplate(raw);
  assert.ok(!text.includes('{{'), JSON.stringify(text));
  assert.doesNotThrow(() => hostInterpolate({ name: 'personas:persona', text }, { provider: 'p', model: 'm' }));
});

test('合法 {{provider}}/{{model}} 仍原样交给宿主替换', () => {
  const text = sanitizePromptTemplate('A {{provider}} B {{model}} C');
  assert.equal(text, 'A {{provider}} B {{model}} C');
  assert.equal(hostInterpolate({ name: 'personas:persona', text }, { provider: 'p', model: 'm' }), 'A p B m C');
});

test('花括号组合语料：输出只允许宿主可执行的合法内置组', () => {
  const corpus = [
    '{{{foo}}}', '{{{.CurrentDate}}}', '{{{}}}', '{{{{x}}}}', '{{{{', '}}}}', '{{', '{{ x',
    '{{ a } b }}', 'x{{{provider}}', '{{provider}}{{model}}', '{{}}', '{{ }}', '{{.}}', '{{a}}{{b}}{{c}}',
  ];
  for (const raw of corpus) {
    const text = sanitizePromptTemplate(raw);
    assert.doesNotThrow(() => hostInterpolate({ name: 'personas:persona', text }, { provider: 'p', model: 'm' }), `${raw} -> ${text}`);
    for (const group of text.match(/\{\{[^{}]*\}\}/g) ?? []) {
      assert.ok(group === '{{provider}}' || group === '{{model}}', `${raw} -> ${text} 含非法组 ${group}`);
    }
  }
});
