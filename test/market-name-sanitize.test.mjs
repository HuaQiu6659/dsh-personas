import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { marketCacheRoot, sanitizeMarketName } from '../src/host/market.js';

test('syncMarketplace：tar 解包失败返回 failed 且不向测试输出 stderr 噪声', () => {
  const root = mkdtempSync(join(tmpdir(), 'personas-market-test-'));
  const script = `import { syncMarketplace } from ${JSON.stringify(new URL('../src/host/market.js', import.meta.url).href)};
const savedFetch = globalThis.fetch;
const savedTimeout = AbortSignal.timeout;
globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from('not a zip'), headers: { get: () => null } });
AbortSignal.timeout = () => undefined;
try { console.log(await syncMarketplace({ name: 'invalid-archive', url: 'https://example.invalid/x.zip' })); }
finally { globalThis.fetch = savedFetch; AbortSignal.timeout = savedTimeout; }`;
  try {
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, DSH_HOME: root },
    });
    assert.equal(result.status, 0);
    assert.equal(result.stdout.trim(), 'failed');
    assert.equal(result.stderr, '', `tar stderr must be suppressed: ${result.stderr}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// market-cache 路径，含 ../ 或盘符可把 zip 与解包目录写出缓存根。
// 消毒后必须仍在 marketCacheRoot 之内。
test('sanitizeMarketName：路径穿越与非法字符被替换，空名拒绝', () => {
  assert.equal(sanitizeMarketName('../evil'), '__evil');
  assert.equal(sanitizeMarketName('..\\..\\escape'), '____escape');
  assert.equal(sanitizeMarketName('C:\\temp'), 'C__temp');
  assert.equal(sanitizeMarketName('normal-market_01'), 'normal-market_01');
  assert.equal(sanitizeMarketName(''), null);
  const root = marketCacheRoot();
  const safe = sanitizeMarketName('../evil');
  assert.ok(join(root, `${safe}.zip`).startsWith(root), 'zipPath 必须留在缓存根内');
  assert.ok(join(root, safe).startsWith(root), 'destDir 必须留在缓存根内');
});
