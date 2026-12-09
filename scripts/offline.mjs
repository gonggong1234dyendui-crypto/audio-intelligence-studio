import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const files = [];
const digest = createHash('sha256');
async function visit(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) {
      if (!['model-mirror', 'vendor'].includes(name)) await visit(join(directory, entry.name), name + '/');
    } else if (entry.name !== 'sw.js') {
      files.push(name);
      digest.update(name).update(await readFile(join(directory, entry.name)));
    }
  }
}
await visit('dist');
const template = await readFile('scripts/sw-template.js', 'utf8');
const version = digest.update(template).digest('hex').slice(0, 16);
await writeFile('dist/sw.js', template.replace('__VERSION__', version).replace('/*__PRECACHE__*/[]', JSON.stringify(files.sort())));
console.log('Offline shell prepared for ' + files.length + ' assets.');
