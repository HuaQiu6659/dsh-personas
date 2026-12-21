/**
 * 人设层的持久化：缓存索引 + 子会话分配表。
 *
 * 两个文件都在 `~/.dsh/personas/`：
 * - `index.json`：导入的人设，运行时唯一读取入口。
 * - `assignments.json`：子会话 id → 人设 id。子智能体冷恢复时不重建队列，
 *   靠这张表把人设接回去。
 *
 * @module dsh-personas/workbuddy
 */
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { applyDefaultRoute } from './model-routing.js';

/** 缓存格式版本；结构变化时递增，旧缓存按 version 丢弃重建。 */
export const CACHE_VERSION = 2;

/**
 * 覆盖值只在绝对路径时生效：相对值会被 join 成 cwd 相对路径，
 * 把缓存写进当前工作目录（`process.env.X = undefined` 会变成字面量 "undefined"）。
 */
function homeOverride(value) {
  return typeof value === 'string' && isAbsolute(value) ? value : null;
}

/** WorkBuddy 用户目录。 */
export function workbuddyHome(env = process.env) {
  return homeOverride(env.WORKBUDDY_HOME) ?? join(homedir(), '.workbuddy');
}

/** DSH 用户目录。 */
export function dshHome(env = process.env) {
  return homeOverride(env.DSH_HOME) ?? join(homedir(), '.dsh');
}

/** 插件数据目录。 */
export function dataDir(env = process.env) {
  return join(dshHome(env), 'personas');
}

/** 缓存文件绝对路径。 */
export function cachePath(env = process.env) {
  return join(dataDir(env), 'index.json');
}

/** 分配表绝对路径。 */
export function assignmentsPath(env = process.env) {
  return join(dataDir(env), 'assignments.json');
}

/** 自建人设根目录；agent 按同一插件格式写入即可被扫描。 */
export function customRoot(env = process.env) {
  return join(dataDir(env), 'custom');
}

/**
 * 解析 Markdown 前置 frontmatter。
 * 只支持 WorkBuddy 实际用到的子集：`key: value`、`key:` + 一层缩进映射、
 * 块标量（`>-` / `|` / `>-` 多行折叠）、引号字符串。
 * 解析失败不抛错，返回空 data，正文回落为整段文本。
 * @param {string} text - 文件原文。
 * @returns {{ data: Record<string, unknown>, body: string }}
 */
export function parseFrontmatter(text) {
  const source = text.replace(/\r\n/g, '\n');
  if (!source.startsWith('---\n')) return { data: {}, body: source.trim() };
  const end = source.indexOf('\n---', 4);
  if (end === -1) return { data: {}, body: source.trim() };
  const rawLines = source.slice(4, end).split('\n');
  const bodyStart = source.indexOf('\n', end + 1);
  const body = bodyStart === -1 ? '' : source.slice(bodyStart + 1).trim();
  /** @type {Record<string, unknown>} */
  const data = {};
  let index = 0;
  while (index < rawLines.length) {
    const line = rawLines[index];
    index += 1;
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (/^\s/.test(line)) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim();
    const rest = line.slice(colon + 1).trim();
    if (rest === '>' || rest === '>-' || rest === '|' || rest === '|-') {
      const folded = rest.startsWith('>');
      const chunks = [];
      while (index < rawLines.length && (/^\s/.test(rawLines[index]) || rawLines[index].trim() === '')) {
        chunks.push(rawLines[index].replace(/^\s+/, ''));
        index += 1;
      }
      const text = folded ? chunks.join(' ').replace(/\s+/g, ' ').trim() : chunks.join('\n').trim();
      data[key] = text;
      continue;
    }
    if (rest === '') {
      /** @type {Record<string, string>} */
      const map = {};
      while (index < rawLines.length && /^\s+\S/.test(rawLines[index])) {
        const inner = rawLines[index].trim();
        index += 1;
        const innerColon = inner.indexOf(':');
        if (innerColon === -1) continue;
        map[inner.slice(0, innerColon).trim()] = unquote(inner.slice(innerColon + 1).trim());
      }
      data[key] = Object.keys(map).length > 0 ? map : '';
      continue;
    }
    data[key] = unquote(rest);
  }
  return { data, body };
}

/** 去掉包裹的引号。 */
function unquote(value) {
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
    return value.slice(1, -1);
  }
  return value;
}

/** 读一个可选文本文件；不存在返回 undefined。 */
function readOptionalText(path) {
  try {
    return existsSync(path) && statSync(path).isFile() ? readFileSync(path, 'utf8') : undefined;
  } catch {
    return undefined;
  }
}

/** 读一个可选 JSON 文件；损坏返回 undefined。 */
export function readOptionalJson(path) {
  const text = readOptionalText(path);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * 写 JSON（自动建目录）；写完让该文件的下次读取重新落盘。
 * 先序列化再落 .tmp，最后 rename 覆盖：序列化抛错或进程中断都不会留下半截文件。
 */
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const text = `${JSON.stringify(value, null, 2)}\n`;
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  try {
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  invalidateCache(path);
}

/** 写前备份缓存文件到同级 backups/，带毫秒时间戳；源不存在返回 null。 */
export function backupCache(options = {}) {
  const file = options.file ?? cachePath();
  if (!existsSync(file)) return null;
  const dir = join(dirname(file), 'backups');
  const target = join(dir, `index-${Date.now()}.json`);
  mkdirSync(dir, { recursive: true });
  copyFileSync(file, target);
  pruneBackups(dir);
  return target;
}

/** 备份保留份数：只留最近 N 份，避免每次导入都在磁盘上堆一份全量缓存。 */
const KEEP_BACKUPS = 20;
/** 裁掉超量的历史备份；index-corrupt-* 是损坏取证副本，不参与裁剪。 */
function pruneBackups(dir) {
  let names;
  try {
    names = readdirSync(dir).filter(name => /^index-\d+\.json$/.test(name));
  } catch {
    return;
  }
  if (names.length <= KEEP_BACKUPS) return;
  // 文件名里的毫秒时间戳定长，字典序即时间序。
  names.sort();
  for (const name of names.slice(0, names.length - KEEP_BACKUPS)) {
    try { rmSync(join(dir, name), { force: true }); } catch { /* 删不掉不影响备份语义 */ }
  }
}

/** 列出目录里的子目录名；失败返回空数组。 */
function listDirs(path) {
  try {
    return readdirSync(path, { withFileTypes: true })
      // 符号链接/junction 指向真实目录时按目录处理：技能与插件经软链组织，
      // isDirectory() 对 Windows 软链返回 false 会静默漏扫（dangling 链接除外）。
      .filter(entry => entry.isDirectory()
        || (entry.isSymbolicLink() && (() => { try { return statSync(resolve(path, entry.name)).isDirectory(); } catch { return false; } })()))
      .map(entry => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/** 列出目录里的文件，按名排序；失败返回空数组。 */
function listFiles(path, extension) {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith(extension))
      .map(entry => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/** 取本地化文本：优先 zh，回落 en，最后原始字符串。 */
export function localize(value) {
  if (typeof value === 'string') return value;
  if (value === null || typeof value !== 'object') return '';
  const record = /** @type {Record<string, unknown>} */ (value);
  for (const key of ['zh', 'en']) {
    if (typeof record[key] === 'string' && record[key] !== '') return record[key];
  }
  return '';
}

/** 块标量多行文本收成单行，供列表展示与搜索。 */
function collapseText(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** 非空字符串，否则 undefined。 */
function firstText(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * 解析 plugin.json 声明的技能目录，读取每个 SKILL.md。
 * @param {string} pluginDir - 插件根目录。
 * @param {unknown} declared - plugin.json 的 skills 字段。
 * @returns {Array<{ name: string, description: string, content: string, dir: string, userInvocable: boolean }>}
 */
export function readPluginSkills(pluginDir, declared) {
  const dirs = Array.isArray(declared) ? declared : [];
  /** @type {Array<{ name: string, description: string, content: string, dir: string, userInvocable: boolean }>} */
  const skills = [];
  for (const entry of dirs) {
    if (typeof entry !== 'string') continue;
    const dir = resolve(pluginDir, entry);
    const text = readOptionalText(join(dir, 'SKILL.md'));
    if (text === undefined) continue;
    const { data, body } = parseFrontmatter(text);
    const name = typeof data.name === 'string' ? data.name : dir.split(/[\\/]/).pop();
    if (name === undefined || name === '') continue;
    skills.push({
      name,
      description: typeof data.description === 'string' ? data.description : '',
      content: body,
      dir,
      userInvocable: data['disable-model-invocation'] !== true,
    });
  }
  return skills;
}

/**
 * 外部技能根：用户级 ~/.agents/skills + 工作区 D:\WorkSpaces\skills。
 * WB_EXTRA_SKILLS_ROOTS 可覆盖（分号/逗号分隔），用于换机器或测试注入。
 * ponytail: 固定两个根，不做配置文件解析；路径不同改 env 即可。
 */
export function externalSkillRoots(env = process.env) {
  const extra = env.WB_EXTRA_SKILLS_ROOTS;
  if (typeof extra === 'string' && extra.trim() !== '') {
    return extra.split(/[;,]/).map(s => s.trim()).filter(Boolean).map(dir => ({ dir, source: 'extra' }));
  }
  return [
    { dir: join(homedir(), '.agents', 'skills'), source: 'user' },
    { dir: 'D:/WorkSpaces/skills', source: 'workspace' },
  ];
}

/**
 * 扫描外部技能根，读每个 SKILL.md 的 frontmatter。
 * 同时认一层 <root>/<name>/SKILL.md 与两层 <root>/<category>/<name>/SKILL.md。
 * @returns {Array<{ name: string, description: string, content: string, dir: string, source: string, category: string }>}
 */
export function scanExternalSkills(options = {}) {
  const roots = options.roots ?? externalSkillRoots(options.env ?? process.env);
  const seen = new Set();
  /** @type {Array<{ name: string, description: string, content: string, dir: string, source: string, category: string }>} */
  const skills = [];
  const add = (dir, source, category) => {
    const text = readOptionalText(join(dir, 'SKILL.md'));
    if (text === undefined) return;
    const { data, body } = parseFrontmatter(text);
    const name = typeof data.name === 'string' && data.name !== ''
      ? data.name : dir.split(/[\\/]/).pop();
    if (name === undefined || name === '' || seen.has(name)) return;
    seen.add(name);
    skills.push({ name, description: collapseText(data.description), content: body, dir, source, category });
  };
  for (const root of roots) {
    for (const first of listDirs(root.dir)) {
      const firstDir = join(root.dir, first);
      if (existsSync(join(firstDir, 'SKILL.md'))) {
        add(firstDir, root.source, '');
        continue;
      }
      for (const second of listDirs(firstDir)) {
        add(join(firstDir, second), root.source, first);
      }
    }
  }
  return skills;
}

/**
 * 解析一个 WorkBuddy 插件目录里的人设。
 * 团队包产生多个 persona（每个 agents/*.md 一个），单人人设包产生一个。
 * @param {string} pluginDir - 插件根目录。
 * @param {string} marketplace - 所属 marketplace 名。
 * @returns {Array<object>}
 */
/** 市场清单缓存：pluginDir → 该市场 plugins 数组的 Map（key=插件名）。 */
const listingCache = new Map();

/** 读人设插件所属市场的 `.codebuddy-plugin/marketplace.json`，补齐中文描述与分类。 */
function marketListing(pluginDir) {
  const marketDir = resolve(pluginDir, '..', '..');
  let entries = listingCache.get(marketDir);
  if (entries !== undefined) return entries;
  entries = new Map();
  const listing = readOptionalJson(join(marketDir, '.codebuddy-plugin', 'marketplace.json'));
  if (listing !== undefined && Array.isArray(listing.plugins)) {
    for (const entry of listing.plugins) {
      if (entry !== null && typeof entry === 'object' && typeof entry.name === 'string') entries.set(entry.name, entry);
    }
  }
  listingCache.set(marketDir, entries);
  return entries;
}

export function readPlugin(pluginDir, marketplace) {
  const manifestPath = join(pluginDir, '.codebuddy-plugin', 'plugin.json');
  const manifest = readOptionalJson(manifestPath);
  if (manifest === undefined || typeof manifest !== 'object') return [];
  const pluginName = typeof manifest.name === 'string' && manifest.name !== '' ? manifest.name : pluginDir.split(/[\\/]/).pop();
  const agentsDir = join(pluginDir, 'agents');
  const declaredAgents = Array.isArray(manifest.agents) ? manifest.agents : [];
  const files = declaredAgents.length > 0
    ? declaredAgents
      .filter(entry => typeof entry === 'string' && entry.endsWith('.md'))
      .map(entry => resolve(pluginDir, entry))
      .filter(path => existsSync(path))
    : listFiles(agentsDir, '.md').map(name => join(agentsDir, name));
  const pluginSkills = readPluginSkills(pluginDir, manifest.skills);
  /** 成员中文名常挂在 plugin.json 的 members 数组里，按 agent 名索引。 */
  const members = new Map((Array.isArray(manifest.members) ? manifest.members : [])
    .filter(member => member !== null && typeof member === 'object' && typeof member.id === 'string')
    .map(member => [member.id, member]));
  const manifestDesc = localize(manifest.description);
  /** 市场清单里的中文描述与分类；manifest 没写时兜底。 */
  const listing = marketListing(pluginDir).get(pluginName) ?? null;
  const listingDesc = listing !== null
    ? collapseText(firstText(listing.description) ?? localize(listing.description_en))
    : '';
  const group = {
    plugin: pluginName,
    marketplace,
    type: typeof manifest.expertType === 'string' ? manifest.expertType : 'agent',
    displayName: localize(manifest.displayName),
    profession: localize(manifest.profession),
    description: collapseText(firstText(manifest.description) ?? manifestDesc) || listingDesc,
    categoryId: typeof manifest.categoryId === 'string' && manifest.categoryId !== ''
      ? manifest.categoryId
      : typeof listing?.category === 'string' ? listing.category : '',
    avatar: typeof manifest.avatar === 'string' ? resolve(pluginDir, manifest.avatar) : undefined,
    dir: pluginDir,
  };
  /** @type {Array<object>} */
  const personas = [];
  for (const file of files) {
    const text = readOptionalText(file);
    if (text === undefined) continue;
    const { data, body } = parseFrontmatter(text);
    const name = typeof data.name === 'string' && data.name !== ''
      ? data.name
      : file.split(/[\\/]/).pop().replace(/\.md$/, '');
    if (body === '') continue;
    const names = pluginSkills.map(skill => skill.name);
    const member = members.get(name);
    const heading = (/^#\s+(.+)$/m.exec(body)?.[1] ?? '').trim().split(/\s+[-–—|]\s*/)[0].trim();
    const description = collapseText(
      firstText(data.description_zh) ?? firstText(data.description) ?? firstText(data.description_en) ?? manifestDesc,
    );
    const displayName = localize(data.displayName)
      || localize(member?.displayName)
      || localize(manifest.displayName)
      || heading
      || description.split(/[。；;.!？?!]/)[0].slice(0, 24).trim();
    const profession = localize(data.profession) || localize(member?.profession) || localize(manifest.profession);
    const multi = files.length > 1;
    const declaredTools = Array.isArray(manifest.tools)
      ? manifest.tools.filter(tool => typeof tool === 'string' && tool !== '')
      : null;
    personas.push({
      id: `${pluginName}/${name}`,
      plugin: pluginName,
      marketplace,
      name,
      displayName: displayName !== '' ? displayName : group.displayName,
      profession: profession !== '' ? profession : group.profession,
      description,
      maxTurns: Number.isFinite(Number(data.maxTurns)) ? Number(data.maxTurns) : undefined,
      prompt: body,
      source: file,
      /** 该人设可用的技能全集（自带）。 */
      skills: pluginSkills,
      /** 可见技能；null = 继承父会话的全局技能目录。 */
      allow: names.length > 0 ? names : null,
      tools: declaredTools !== null && declaredTools.length > 0 ? declaredTools : null,
      group,
    });
  }
  return personas;
}

/**
 * 扫描所有 marketplace，返回人设数组。同名 id 先到先得（marketplaces 字母序）。
 * @param {object} [options]
 * @param {string} [options.home] - WorkBuddy 用户目录。
 * @returns {Array<object>}
 */
export function scanWorkBuddy(options = {}) {
  const home = options.home ?? workbuddyHome();
  const root = join(home, 'plugins', 'marketplaces');
  /** @type {Map<string, object>} */
  const seen = new Map();
  for (const marketplace of listDirs(root)) {
    const pluginsDir = join(root, marketplace, 'plugins');
    for (const plugin of listDirs(pluginsDir)) {
      for (const persona of readPlugin(join(pluginsDir, plugin), marketplace)) {
        if (!seen.has(persona.id)) seen.set(persona.id, persona);
      }
    }
  }
  // 自建人设目录：任何 agent 都可以用普通文件工具按同一格式写入，无需装 WorkBuddy。
  const custom = options.custom ?? customRoot();
  for (const plugin of listDirs(custom)) {
    for (const persona of readPlugin(join(custom, plugin), 'custom')) {
      if (!seen.has(persona.id)) seen.set(persona.id, persona);
    }
  }
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * 缓存文件记忆化：文件未变时复用上次解析结果。
 * 宿主每步组装系统提示词都会读一次缓存，读盘次数随步数增长会拖慢每步并
 * 造成不必要的 IO；按 mtime+size 判定是否需要重读，写缓存时显式失效。
 */
const cacheMemo = new Map();

/** 取文件的修改时间与大小；文件不存在或不是普通文件返回 undefined。 */
function statOptional(file) {
  try {
    const stat = statSync(file);
    return stat.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : undefined;
  } catch {
    return undefined;
  }
}

/** 让某个缓存文件的下次读取重新落盘。 */
export function invalidateCache(file) {
  cacheMemo.delete(file);
}

/**
 * 读缓存。版本不符或损坏返回空表。
 * @param {object} [options]
 * @param {string} [options.file] - 缓存文件路径。
 * @returns {{ version: number, importedAt?: string, personas: Record<string, object> }}
 */
export function loadCache(options = {}) {
  const file = options.file ?? cachePath();
  const stat = statOptional(file);
  const memo = cacheMemo.get(file);
  if (memo !== undefined && stat !== undefined && memo.mtimeMs === stat.mtimeMs && memo.size === stat.size) {
    return memo.value;
  }
  const raw = readOptionalJson(file);
  const value = raw === undefined || typeof raw !== 'object' || raw.version !== CACHE_VERSION
    ? { version: CACHE_VERSION, personas: {} }
    : {
      version: CACHE_VERSION,
      importedAt: typeof raw.importedAt === 'string' ? raw.importedAt : undefined,
      personas: raw.personas !== null && typeof raw.personas === 'object' ? raw.personas : {},
    };
  if (stat === undefined) cacheMemo.delete(file);
  else cacheMemo.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, value });
  return value;
}

/**
 * 缓存文件存在但不可解析或版本不符。
 * 这种文件按空表读回来，任何基于它的写入都会把用户设置整片抹掉，所以先拦。
 */
function cacheIsUnusable(file) {
  if (statOptional(file) === undefined) return false;
  const raw = readOptionalJson(file);
  return raw === undefined || typeof raw !== 'object' || raw.version !== CACHE_VERSION;
}

/**
 * 写缓存。已有的 `allow`（可能是用户在设置页改过的）优先保留。
 * @param {Array<object>} personas - scanWorkBuddy 的产物。
 * @param {object} [options]
 * @param {string} [options.file] - 缓存文件路径。
 * @returns {{ file: string, count: number, kept: string[] }}
 */
export function saveCache(personas, options = {}) {
  const file = options.file ?? cachePath();
  if (cacheIsUnusable(file)) {
    // fail-closed：先留取证副本再拒绝覆盖。静默以空表重写会抹掉用户的
    // 入库状态、allow 覆盖与提示词覆写，而这些都无法从人设目录重建。
    const corrupt = join(dirname(file), 'backups', `index-corrupt-${Date.now()}.json`);
    mkdirSync(dirname(corrupt), { recursive: true });
    copyFileSync(file, corrupt);
    invalidateCache(file);
    throw new Error(`人设缓存损坏或版本不符，已备份到 ${corrupt}，未覆盖原文件：${file}`);
  }
  const previous = loadCache({ file });
  /** @type {Record<string, object>} */
  const table = {};
  const kept = [];
  for (const persona of personas) {
    const prior = previous.personas[persona.id];
    const known = prior !== null && typeof prior === 'object';
    // 入库状态、allow 覆盖与提示词覆写都是用户操作，重扫不丢。
    const installed = known && prior.installed === true;
    const custom = known && (prior.allow === null || Array.isArray(prior.allow));
    const overridden = known && typeof prior.promptOverride === 'string' && prior.promptOverride.trim() !== '';
    const tooled = known && Array.isArray(prior.tools);
    const modelled = known && prior.model !== null && typeof prior.model === 'object';
    const configured = known && prior.configured === true;
    if (custom || installed || overridden || tooled || modelled || configured) kept.push(persona.id);
    table[persona.id] = installed || custom || overridden || tooled || modelled || configured
      ? {
          ...persona,
          ...(installed ? { installed: true } : {}),
          ...(custom ? { allow: prior.allow } : {}),
          ...(overridden ? { promptOverride: prior.promptOverride } : {}),
          ...(tooled ? { tools: prior.tools } : {}),
          ...(modelled ? { model: prior.model } : {}),
          ...(configured ? { configured: true } : {}),
        }
      : persona;
  }
  writeJson(file, { version: CACHE_VERSION, importedAt: new Date().toISOString(), personas: table });
  return { file, count: personas.length, kept };
}

/** WorkBuddy categoryId → 中文名静态映射；未知 id 显示原 id，无分类归「未分类」。 */
export const CATEGORY_LABELS = {
  '01-ProductDesign': '产品设计',
  '02-Engineering': '技术工程',
  '03-GameSpatial': '游戏空间',
  '04-DataAI': '数据智能',
  '05-MarketingGrowth': '营销增长',
  '06-ContentCreative': '内容创作',
  '07-SalesCommerce': '销售商务',
  '08-FinanceInvestment': '金融投资',
  '09-OperationsHR': '运营人力',
  '10-ProjectQuality': '项目质量',
  '11-SecurityCompliance': '法务安全',
  '12-IndustryConsultant': '行业顾问',
  '13-TencentZone': '腾讯专家',
  '14-WorldWise': '全球发展',
  '15-Education': '教育学习',
  '17-CampusGuide': '高校新生攻略',
};

/** 市场清单用的英文 category → 中文；与上面的编号目录并存。 */
const MARKET_CATEGORY_LABELS = {
  finance: '金融投资',
  development: '技术工程',
  productivity: '效率',
  research: '行业顾问',
  security: '法务安全',
  design: '产品设计',
  marketing: '营销增长',
  data: '数据智能',
};

/** 分类的显示名。 */
export function categoryLabel(categoryId) {
  if (typeof categoryId !== 'string' || categoryId === '') return '未分类';
  return CATEGORY_LABELS[categoryId] ?? MARKET_CATEGORY_LABELS[categoryId] ?? categoryId;
}

/** 批量写单人设的入库状态；一次读缓存一次写缓存。 */
export function setInstalledMany(ids, installed = true, options = {}) {
  const file = options.file ?? cachePath();
  const cache = loadCache({ file });
  const ok = [];
  const failed = [];
  for (const id of ids) {
    const persona = cache.personas[id];
    if (persona === undefined) {
      failed.push(id);
      continue;
    }
    persona.installed = installed === true;
    // 入库即补配默认模型路由；已显式配置的不覆盖。
    if (installed === true) applyDefaultRoute(persona);
    ok.push(id);
  }
  if (ok.length > 0) writeJson(file, cache);
  return { ok, failed };
}

/** 写单人设的 allow 覆盖。null 表示继承全局。 */
export function setAllow(id, allow, options = {}) {
  const file = options.file ?? cachePath();
  const cache = loadCache({ file });
  const persona = cache.personas[id];
  if (persona === undefined) return false;
  if (allow !== null && (!Array.isArray(allow) || allow.some(name => typeof name !== 'string'))) {
    throw new Error('allow must be null or an array of skill names');
  }
  persona.allow = allow;
  persona.configured = true; // 创建期闸门：配置过技能即可入库
  writeJson(file, cache);
  return true;
}

/** 写单人设的入库状态；入库后才对 agent 的 list/use 可见。 */
export function setInstalled(id, installed, options = {}) {
  const file = options.file ?? cachePath();
  const cache = loadCache({ file });
  const persona = cache.personas[id];
  if (persona === undefined) return false;
  persona.installed = installed === true;
  writeJson(file, cache);
  return true;
}

/** 覆写人设提示词正文；空串视为恢复原文（删除覆写）。 */
export function setPromptOverride(id, prompt, options = {}) {
  const file = options.file ?? cachePath();
  const cache = loadCache({ file });
  const persona = cache.personas[id];
  if (persona === undefined) return false;
  const text = typeof prompt === 'string' ? prompt : '';
  if (text.trim() === '') delete persona.promptOverride;
  else persona.promptOverride = text;
  writeJson(file, cache);
  return true;
}

/** 写单人设的可用工具白名单；null 表示不限制（继承全部工具）。 */
export function setTools(id, tools, options = {}) {
  const file = options.file ?? cachePath();
  const cache = loadCache({ file });
  const persona = cache.personas[id];
  if (persona === undefined) return false;
  persona.tools = Array.isArray(tools) && tools.length > 0 ? tools : null;
  persona.configured = true; // 创建期闸门：配置过工具即可入库
  writeJson(file, cache);
  return true;
}

/** 写单人设的默认模型；null 表示不覆盖当前模型。 */
export function setDefaultModel(id, selection, options = {}) {
  const file = options.file ?? cachePath();
  const cache = loadCache({ file });
  const persona = cache.personas[id];
  if (persona === undefined) return false;
  const provider = selection?.provider;
  const model = selection?.model;
  if (typeof provider === 'string' && provider !== '' && typeof model === 'string' && model !== '') {
    const next = { provider, model };
    if (typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== '') next.reasoningEffort = selection.reasoningEffort;
    persona.model = next;
  } else {
    persona.model = null;
  }
  writeJson(file, cache);
  return true;
}

/**
 * 按 id 查找人设，支持唯一前缀匹配。
 * @param {Record<string, object>} table - 缓存 personas。
 * @param {string} query - 完整 id 或唯一前缀。
 * @returns {{ ok: true, persona: object } | { ok: false, error: string, matches?: string[] }}
 */
export function findPersona(table, query) {
  if (Object.hasOwn(table, query)) return { ok: true, persona: table[query] };
  const matches = Object.keys(table).filter(id => id.startsWith(query));
  if (matches.length === 1) return { ok: true, persona: table[matches[0]] };
  if (matches.length === 0) return { ok: false, error: `unknown persona "${query}"` };
  return { ok: false, error: `persona "${query}" is ambiguous`, matches: matches.slice(0, 20) };
}

/**
 * 读子会话 → 人设的分配表。
 * @param {object} [options]
 * @returns {Record<string, string>}
 */
export function loadAssignments(options = {}) {
  const raw = readOptionalJson(options.file ?? assignmentsPath());
  return raw !== null && typeof raw === 'object' && raw.assignments !== null && typeof raw.assignments === 'object'
    ? raw.assignments
    : {};
}

/**
 * 记一个子会话的人设，供冷恢复使用。
 * @param {string} sessionId - 子会话 id。
 * @param {string} personaId - 人设 id。
 * @param {object} [options]
 */
export function assignPersona(sessionId, personaId, options = {}) {
  const file = options.file ?? assignmentsPath();
  const assignments = loadAssignments({ file });
  // 同值重复分配不落盘：每次写都要整表读+rename，重复调用没有信息增量。
  if (assignments[sessionId] === personaId) return;
  assignments[sessionId] = personaId;
  writeJson(file, { version: 1, assignments });
}

/** 查一个子会话的人设。 */
export function assignedPersona(sessionId, options = {}) {
  return loadAssignments(options)[sessionId];
}
