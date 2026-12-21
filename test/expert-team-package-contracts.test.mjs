import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';

const testDir = dirname(fileURLToPath(import.meta.url));
const personasDir = join(testDir, '..', 'personas');
const generatorPath = join(testDir, '..', 'scripts', 'generate-persona-teams.ps1');

const gameSourceRoles = `
  accessibility-specialist ai-programmer analytics-engineer art-director audio-director
  community-manager creative-director devops-engineer economy-designer engine-programmer
  game-designer gameplay-programmer godot-csharp-specialist godot-gdextension-specialist
  godot-gdscript-specialist godot-shader-specialist godot-specialist lead-programmer
  level-designer live-ops-designer localization-lead narrative-director network-programmer
  performance-analyst producer prototyper qa-lead qa-tester release-manager security-engineer
  sound-designer systems-designer technical-artist technical-director tools-programmer
  ue-blueprint-specialist ue-gas-specialist ue-replication-specialist ue-umg-specialist
  ui-programmer unity-addressables-specialist unity-dots-specialist unity-shader-specialist
  unity-specialist unity-ui-specialist unreal-specialist ux-designer world-builder writer
`.trim().split(/\s+/);

const expectedGameNames = gameSourceRoles
  .filter(name => name !== 'game-designer' && name !== 'systems-designer')
  .map(name => `game-dev-${name}`)
  .concat('game-dev-game-system-designer')
  .sort();

const packageNames = ['game-dev-studio', 'software-dev-core'];
const mergedGameRoles = ['game-designer', 'systems-designer'];
const mergedGameName = 'game-dev-game-system-designer';

const expectedSoftwareNames = [
  'software-dev-frontend',
  'software-dev-backend',
  'software-dev-test',
  'software-dev-product-manager',
  'software-dev-project-manager',
  'software-dev-software-architect',
  'software-dev-devops',
  'software-dev-ui-ux',
].sort();

function readPackage(packageName) {
  const root = join(personasDir, packageName);
  const manifest = JSON.parse(readFileSync(join(root, '.codebuddy-plugin', 'plugin.json'), 'utf8'));
  const declaredFiles = manifest.agents.map(relative => join(root, relative.replace(/^\.\//, '')));
  const directoryFiles = readdirSync(join(root, 'agents'))
    .filter(file => file.endsWith('.md'))
    .map(file => join(root, 'agents', file));
  const names = declaredFiles.map(file => {
    const text = readFileSync(file, 'utf8');
    const frontmatter = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(frontmatter, `${file}: frontmatter must be delimited`);
    const name = frontmatter[1].match(/^name:\s*([^\r\n]+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
    const description = frontmatter[1].match(/^description:\s*(.+)$/m)?.[1]?.trim();
    assert.ok(name, `${file}: frontmatter name is required`);
    assert.ok(description, `${file}: frontmatter description is required`);
    return name;
  });
  return { root, manifest, declaredFiles, directoryFiles, names };
}

test('双专家团包 manifest 与 namespaced roster 满足数量、类型和唯一性契约', () => {
  const game = readPackage('game-dev-studio');
  const software = readPackage('software-dev-core');

  assert.equal(game.manifest.expertType, 'team');
  assert.equal(software.manifest.expertType, 'team');
  assert.equal(game.declaredFiles.length, 48);
  assert.equal(game.directoryFiles.length, 48);
  assert.equal(software.declaredFiles.length, 8);
  assert.equal(software.directoryFiles.length, 8);
  assert.deepEqual([...game.names].sort(), expectedGameNames);
  assert.deepEqual([...software.names].sort(), expectedSoftwareNames);

  const ids = [
    ...game.names.map(name => `${game.manifest.name}/${name}`),
    ...software.names.map(name => `${software.manifest.name}/${name}`),
  ];
  assert.equal(new Set(ids).size, ids.length, 'namespaced persona IDs must be globally unique');
  assert.equal(new Set([...game.names, ...software.names]).size, game.names.length + software.names.length,
    'the two team rosters must not share persona names');
  assert.ok(!ids.some(id => id.includes('persona-creator')));
});

test('游戏 roster 只将 game-designer 与 systems-designer 合并', () => {
  assert.equal(gameSourceRoles.length, 49);
  assert.equal(gameSourceRoles.filter(name => ['game-designer', 'systems-designer'].includes(name)).length, 2);

  const root = join(personasDir, 'game-dev-studio');
  const mergedPrompt = readFileSync(join(root, 'agents', 'game-dev-game-system-designer.md'), 'utf8');
  const economyPrompt = readFileSync(join(root, 'agents', 'game-dev-economy-designer.md'), 'utf8');
  const manifest = JSON.parse(readFileSync(join(root, '.codebuddy-plugin', 'plugin.json'), 'utf8'));
  assert.match(manifest.description, /game-designer.*systems-designer/s);
  assert.match(mergedPrompt, /## 游戏设计师职责/);
  assert.match(mergedPrompt, /## 系统设计师职责/);
  assert.ok(readFileSync(join(root, 'agents', 'game-dev-economy-designer.md'), 'utf8').length > 0);
  assert.match(economyPrompt, /Economy Designer/);
  assert.ok(!manifest.agents.some(file => /persona-creator/.test(file)));
});

test('软件产品经理与项目经理标记为原创，改编提示词带上游 MIT 许可', () => {
  const root = join(personasDir, 'software-dev-core');
  for (const filename of ['software-dev-product-manager.md', 'software-dev-project-manager.md']) {
    const prompt = readFileSync(join(root, 'agents', filename), 'utf8');
    assert.match(prompt, /本项目原创补足，不来自 wshobson\/agents/);
  }

  const licensePath = join(root, 'LICENSES-wshobson-agents-MIT.txt');
  const license = readFileSync(licensePath, 'utf8');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  assert.match(license, /^MIT License\r?\n\r?\nCopyright \(c\) 2024 Seth Hobson/);
  assert.match(license, /Permission is hereby granted/);
  assert.match(readme, /LICENSES-wshobson-agents-MIT\.txt/);
});

test('游戏来源说明指向可核验 v1.3.0 快照并随包包含 MIT 许可', () => {
  const root = join(personasDir, 'game-dev-studio');
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const license = readFileSync(join(root, 'LICENSE'), 'utf8');
  assert.match(readme, /https:\/\/github\.com\/Donchitos\/Claude-Code-Game-Studios\/tree\/v1\.3\.0\/\.claude\/agents/);
  assert.match(readme, /abc0de79d6ceb0b5d7aa693945849b3937afbe6a/);
  assert.doesNotMatch(readme, /github\.com\/Claude-Code-Game-Studios\/Claude-Code-Game-Studios/);
  assert.ok(readme.includes(String.raw`D:\WorkSpaces\Claude-Code-Game-Studios\.claude\agents`));
  assert.match(license, /^MIT License\r?\n/);
  assert.match(license, /Copyright \(c\) 2026 Donchitos/);
});

// 脚本由 powershell.exe 执行（Windows PowerShell 5.1，即写出这两个包的解释器）。输入是临时目录里的合成上游快照，
// 输出写临时目录：不读本机源目录，不动现包，也不为补源目录下载或安装。
describe('生成脚本与现包一致', { skip: process.platform !== 'win32' && 'needs powershell.exe (Windows PowerShell 5.1)' }, () => {
  // 现包内 plugin.json 为 CRLF、其余文件为 LF，脚本写出的 plugin.json 又以 LF 结尾；比较前归一化。
  const normalize = text => text.replace(/\r\n/g, '\n');
  const readText = file => normalize(readFileSync(file, 'utf8'));
  const listFiles = (root, prefix = '') => readdirSync(join(root, prefix), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? listFiles(root, `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])
    .sort();

  function spawnGenerator(sourceRoot, outputRoot) {
    return spawnSync('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', generatorPath,
        '-SourceRoot', sourceRoot, '-OutputRoot', outputRoot],
      { encoding: 'utf8', timeout: 45_000, windowsHide: true });
  }

  function runGenerator(sourceRoot, outputRoot) {
    const result = spawnGenerator(sourceRoot, outputRoot);
    assert.equal(result.status, 0, `generator exited ${result.status}: ${result.error ?? ''} ${result.stderr}`);
    return outputRoot;
  }

  function mulberry32(seed) {
    return () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const arbitraryUnits = Array.from('ab XY 01 \\"\'<>{}[],:&#!|?=/ 中文游戏团队→😀');
  const arbitraryText = (random, maxUnits) => Array.from({ length: 1 + Math.floor(random() * maxUnits) },
    () => arbitraryUnits[Math.floor(random() * arbitraryUnits.length)]).join('');

  // 合成上游快照：文件名与数量沿用真实契约，正文与描述取任意文本。描述保持单行、非空白起止、不被成对引号包住，
  // 这是脚本读取 description 的前提。
  function writeSourceFixture(root, seed) {
    const random = mulberry32(seed);
    const agents = join(root, '.claude', 'agents');
    mkdirSync(agents, { recursive: true });
    const roles = Object.fromEntries(gameSourceRoles.map(role => [role, {
      description: `${role}: ${arbitraryText(random, 24).trim()}.`,
      body: `## ${arbitraryText(random, 12)}\n\n${arbitraryText(random, 40)}\n\n- ${arbitraryText(random, 12)}`,
    }]));
    for (const [role, { description, body }] of Object.entries(roles)) {
      writeFileSync(join(agents, `${role}.md`), `---\nname: ${role}\ntools: none\ndescription: ${description}\n---\n\n${body}\n\n`);
    }
    writeFileSync(join(root, 'LICENSE'), 'MIT License\n\nCopyright (c) fixture-source\n');
    return roles;
  }

  function parseFrontmatter(text) {
    const block = normalize(text).match(/^---\n([\s\S]*?)\n---\n/)?.[1];
    assert.ok(block, 'frontmatter must be delimited');
    const fields = {};
    let group = '';
    for (const line of block.split('\n')) {
      const nested = line.match(/^ {2}(\w+): (.+)$/);
      if (nested) { fields[`${group}.${nested[1]}`] = nested[2]; continue; }
      const match = line.match(/^(\w+):(.*)$/);
      assert.ok(match, `unexpected frontmatter line: ${JSON.stringify(line)}`);
      group = match[1];
      if (match[2].trim()) fields[group] = match[2].trim();
    }
    return fields;
  }

  // 上游 description 与正文随快照变化；模板只覆盖 frontmatter 其余字段、标题与 scope 段。
  function promptTemplate(text) {
    const normalized = normalize(text);
    const frontmatter = normalized.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(frontmatter, 'frontmatter must be delimited');
    const lead = normalized.slice(frontmatter[0].length).match(/^\n# .+\n\n.+\n/);
    assert.ok(lead, 'title and scope paragraph must follow the frontmatter');
    return `${frontmatter[1].split('\n').filter(line => !line.startsWith('description:')).join('\n')}\n${lead[0]}`;
  }

  let workRoot;
  let runs;

  before(() => {
    workRoot = mkdtempSync(join(tmpdir(), 'dsh-persona-teams-'));
    try {
      runs = [7, 20261219].map(seed => {
        const sourceRoot = join(workRoot, `source-${seed}`);
        const roles = writeSourceFixture(sourceRoot, seed);
        return { sourceRoot, roles, outputRoot: runGenerator(sourceRoot, join(workRoot, `out-${seed}`)) };
      });
      runs.push({ ...runs[0], outputRoot: runGenerator(runs[0].sourceRoot, join(workRoot, 'out-repeat')) });
    } catch (error) {
      rmSync(workRoot, { recursive: true, force: true });
      throw error;
    }
  });

  after(() => rmSync(workRoot, { recursive: true, force: true }));

  test('脚本重跑产出的 manifest 与现包语义一致，expertType 不回退', () => {
    const { outputRoot } = runs[0];
    for (const packageName of packageNames) {
      const manifestFile = join(packageName, '.codebuddy-plugin', 'plugin.json');
      const manifest = JSON.parse(readText(join(outputRoot, manifestFile)));
      assert.equal(manifest.expertType, 'team', `${packageName}: expertType must stay team`);
      assert.deepEqual(manifest, JSON.parse(readText(join(personasDir, manifestFile))));
      for (const agent of manifest.agents) {
        assert.ok(existsSync(join(outputRoot, packageName, agent)), `${packageName}: ${agent} must be generated`);
      }
      assert.deepEqual(listFiles(join(outputRoot, packageName)), listFiles(join(personasDir, packageName)),
        `${packageName}: generated file set must match the current package`);
    }
  });

  test('脚本重跑产出的 README 与许可证文件与现包逐字一致', () => {
    const { outputRoot } = runs[0];
    for (const file of [
      'game-dev-studio/README.md',
      'software-dev-core/README.md',
      'software-dev-core/LICENSES-wshobson-agents-MIT.txt',
    ]) {
      assert.equal(readText(join(outputRoot, file)), readText(join(personasDir, file)), file);
    }
  });

  test('脚本重跑产出的提示词模板与现包一致', () => {
    const { outputRoot } = runs[0];
    for (const packageName of packageNames) {
      const current = join(personasDir, packageName, 'agents');
      const generated = join(outputRoot, packageName, 'agents');
      assert.deepEqual(listFiles(generated), listFiles(current), `${packageName}: agent file set`);
      for (const file of listFiles(current)) {
        const [fromScript, fromPackage] = [generated, current].map(dir => readText(join(dir, file)));
        assert.equal(packageName === 'game-dev-studio' ? promptTemplate(fromScript) : fromScript,
          packageName === 'game-dev-studio' ? promptTemplate(fromPackage) : fromPackage, `${packageName}/agents/${file}`);
      }
    }
  });

  test('提示词模板对任意上游正文无损：description 可还原，正文与合并结构逐字保留', () => {
    for (const { sourceRoot, roles, outputRoot } of runs.slice(0, 2)) {
      const agents = join(outputRoot, 'game-dev-studio', 'agents');
      for (const role of gameSourceRoles.filter(name => !mergedGameRoles.includes(name))) {
        const fields = parseFrontmatter(readText(join(agents, `game-dev-${role}.md`)));
        assert.equal(fields.name, `game-dev-${role}`);
        assert.equal(JSON.parse(fields.description), roles[role].description, `${role}: description`);
        assert.ok(readText(join(agents, `game-dev-${role}.md`)).endsWith(`\n${roles[role].body.trim()}\n`),
          `${role}: body must pass through verbatim`);
      }
      const merged = readText(join(agents, `${mergedGameName}.md`));
      const [gameDesign, systemDesign] = mergedGameRoles.map(role => roles[role].body.trim());
      // 合并时两段正文原样拼接，标题与分隔线附近的空行数不属于契约。
      const collapseBlankLines = text => text.replace(/\n{2,}/g, '\n\n');
      assert.ok(collapseBlankLines(merged).endsWith(`## 游戏设计师职责\n\n${gameDesign}\n\n---\n\n## 系统设计师职责\n\n${systemDesign}\n`),
        'merged role must keep both bodies in order');
      assert.equal(readText(join(outputRoot, 'game-dev-studio', 'LICENSE')), readText(join(sourceRoot, 'LICENSE')));
    }
  });

  test('同一输入重复运行，产出逐文件相同', () => {
    const { outputRoot: first, sourceRoot } = runs[0];
    const { outputRoot: repeat } = runs[2];
    assert.equal(runs[2].sourceRoot, sourceRoot);
    for (const packageName of packageNames) {
      const files = listFiles(join(first, packageName));
      assert.deepEqual(listFiles(join(repeat, packageName)), files);
      for (const file of files) {
        assert.equal(readText(join(repeat, packageName, file)), readText(join(first, packageName, file)), file);
      }
    }
  });

  test('源目录缺失时脚本直接失败，不下载也不产出', () => {
    const outputRoot = join(workRoot, 'out-missing-source');
    const result = spawnGenerator(join(workRoot, 'no-such-source'), outputRoot);
    assert.notEqual(result.status, 0, 'generator must fail on a missing source directory');
    assert.ok(result.stderr.trim(), 'failure must state the cause');
    assert.ok(!existsSync(outputRoot));
  });
});
