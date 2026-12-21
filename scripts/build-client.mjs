import { mkdir, readFile, writeFile } from 'node:fs/promises'

const [source, contract] = await Promise.all([
  readFile(new URL('../src/client.js', import.meta.url), 'utf8'),
  readFile(new URL('../src/remote.js', import.meta.url), 'utf8'),
])
const marker = '    /* @@REMOTE@@ */'
if (!source.includes(marker)) throw new Error('Client source is missing its Remote contract marker.')
const inlined = contract.trimEnd().replace(/^export /gm, '').replace(/^(?=\S| +\S)/gm, '    ')
await mkdir(new URL('../lib/', import.meta.url), { recursive: true })
await writeFile(new URL('../lib/client.js', import.meta.url), source.replace(marker, inlined))
