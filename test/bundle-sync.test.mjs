import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// 与 scripts/build-client.mjs 保持同一变换：src/remote.js 内联进 src/client.js
// 的 /* @@REMOTE@@ */ 占位符。任何一边变化都会让断言失败，提示重跑 `npm run build`。
test('lib/client.js 与 src 构建同步（脏改 src 后必须重跑 npm run build）', async () => {
  const [source, contract, bundle] = await Promise.all([
    readFile(new URL('../src/client.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/remote.js', import.meta.url), 'utf8'),
    readFile(new URL('../lib/client.js', import.meta.url), 'utf8'),
  ]);
  const marker = '    /* @@REMOTE@@ */';
  assert.ok(source.includes(marker), 'src/client.js 缺少 @@REMOTE@@ 占位符，构建脚本无法内联 remote 描述符');
  const expected = source.replace(
    marker,
    contract.trimEnd().replace(/^export /gm, '').replace(/^(?=\S| +\S)/gm, '    '),
  );
  assert.equal(bundle, expected, 'lib/client.js 落后于 src/client.js：重跑 node scripts/build-client.mjs 后再提交');
});
