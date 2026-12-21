// WorkBuddy 人设市场直连：读 known_marketplaces.json 的 zip 直链，下载解包后按同一插件格式扫描。
// ponytail: 解包用系统 tar.exe（Windows 10+ bsdtar 支持 zip）；跨平台需求出现时换 yauzl。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir, workbuddyHome } from './workbuddy.js';

const FETCH_TIMEOUT_MS = 30_000;

/** 市场缓存根目录。 */
export function marketCacheRoot(env = process.env) {
  return join(dataDir(env), 'market-cache');
}

/**
 * 读 WorkBuddy 的市场注册表，返回 zip 型远程市场。
 * @param {object} [options]
 * @param {string} [options.home] - WorkBuddy 用户目录。
 * @param {string} [options.file] - 直接指定 known_marketplaces.json。
 * @returns {Array<{name: string, url: string}>}
 */
export function remoteMarketplaces(options = {}) {
  const file = options.file ?? join(options.home ?? workbuddyHome(), 'plugins', 'known_marketplaces.json');
  if (!existsSync(file)) return [];
  let table;
  try {
    table = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
  const out = [];
  for (const [name, entry] of Object.entries(table)) {
    const url = entry !== null && typeof entry === 'object' ? entry?.source?.url : undefined;
    if (typeof url === 'string' && url.startsWith('https://') && url.endsWith('.zip')) {
      out.push({ name, url });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function etagFile() {
  return join(marketCacheRoot(), 'etags.json');
}

function loadEtags() {
  if (!existsSync(etagFile())) return {};
  try {
    return JSON.parse(readFileSync(etagFile(), 'utf8'));
  } catch {
    return {};
  }
}

function saveEtags(table) {
  writeFileSync(etagFile(), JSON.stringify(table, null, 2));
}

/**
 * 市场缓存目录名：键来自 known_marketplaces.json（可能被共享/污染），
 * 消毒防路径逃逸——目录分隔符、盘符与 `..` 一律换成 `_`；空名拒绝（返回 null）。
 * @param {string} name - 注册表里的市场键。
 * @returns {string|null}
 */
export function sanitizeMarketName(name) {
  const safe = name.replace(/[\\/:*?"<>|]|\.\.+/g, '_');
  return safe === '' ? null : safe;
}

/**
 * 同步单个市场 zip 到本地缓存：条件请求省流量，解包到 market-cache/<name>/。
 * 同一市场的并发同步只跑一次网络请求，后来者复用同一个 Promise。
 * @returns {Promise<'fresh'|'cached'|'failed'>}
 */
const inFlightSyncs = new Map();

export function syncMarketplace(entry) {
  const key = `${entry?.name ?? ''}|${entry?.url ?? ''}`;
  const running = inFlightSyncs.get(key);
  if (running !== undefined) return running;
  const task = syncMarketplaceOnce(entry).finally(() => { inFlightSyncs.delete(key); });
  inFlightSyncs.set(key, task);
  return task;
}

/** 单市场的真实同步：解包成功后才替换旧缓存目录。 */
async function syncMarketplaceOnce(entry) {
  const safeName = sanitizeMarketName(entry.name);
  if (safeName === null) return 'failed';
  const root = marketCacheRoot();
  const zipPath = join(root, `${safeName}.zip`);
  const destDir = join(root, safeName);
  const tmpDir = join(root, `${safeName}.tmp`);
  const etags = loadEtags();
  const headers = {};
  if (typeof etags[entry.name] === 'string') headers['If-None-Match'] = etags[entry.name];
  let response;
  try {
    response = await fetch(entry.url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch {
    return 'failed';
  }
  if (response.status === 304) return 'cached';
  if (!response.ok) return 'failed';
  mkdirSync(root, { recursive: true });
  writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()));
  // 先解到中间目录，成功后再整体替换：解包失败时旧缓存必须原样保留，
  // 否则该市场人设会从扫描结果里消失，saveCache 连带抹掉用户的入库/技能/提示词设置。
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  try {
    execFileSync('tar.exe', ['-xf', zipPath, '-C', tmpDir], {
      timeout: 60_000,
      stdio: 'ignore',
    });
  } catch {
    rmSync(tmpDir, { recursive: true, force: true });
    return 'failed';
  }
  rmSync(destDir, { recursive: true, force: true });
  try {
    renameSync(tmpDir, destDir);
  } catch {
    rmSync(tmpDir, { recursive: true, force: true });
    return 'failed';
  }
  const etag = response.headers.get('etag');
  if (etag !== null) {
    etags[entry.name] = etag;
    saveEtags(etags);
  }
  return 'fresh';
}

/**
 * 同步全部远程市场，返回逐个结果。
 * @returns {Promise<Array<{name: string, url: string, status: 'fresh'|'cached'|'failed'}>>}
 */
export async function syncAllMarketplaces(options = {}) {
  const entries = options.marketplaces ?? remoteMarketplaces(options);
  mkdirSync(marketCacheRoot(), { recursive: true });
  const results = [];
  for (const entry of entries) {
    results.push({ ...entry, status: await syncMarketplace(entry) });
  }
  return results;
}

/**
 * 扫描已解包的市场缓存，返回人设数组（格式与 scanWorkBuddy 相同）。
 * @param {object} [options]
 * @param {string} [options.root] - 市场缓存根目录。
 * @param {(pluginDir: string, marketplace: string) => Array<object>} [options.readPlugin]
 */
export function scanMarketCache(options = {}) {
  const { readPlugin } = options;
  if (readPlugin === undefined) return [];
  const root = options.root ?? marketCacheRoot();
  if (!existsSync(root)) return [];
  const out = [];
  for (const name of readdirSync(root, { withFileTypes: true })
    // 解包中间目录不是市场：扫进来会把人设按 "<市场>.tmp" 重复算一遍。
    .filter(d => d.isDirectory() && !d.name.endsWith('.tmp'))
    .map(d => d.name)) {
    const pluginsDir = join(root, name, 'plugins');
    if (!existsSync(pluginsDir)) continue;
    for (const plugin of readdirSync(pluginsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name)) {
      out.push(...readPlugin(join(pluginsDir, plugin), name));
    }
  }
  return out;
}
