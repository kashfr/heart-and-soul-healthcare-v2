import { cp, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const packageFile = require.resolve('pdfjs-dist/package.json');
const source = dirname(packageFile);
const { version } = JSON.parse(await readFile(packageFile, 'utf8'));
const destination = join('public', 'pdfjs', version);

await mkdir(destination, { recursive: true });
await cp(join(source, 'legacy/build/pdf.worker.min.mjs'), join(destination, 'pdf.worker.min.mjs'));
for (const asset of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE']) {
  await cp(join(source, asset), join(destination, asset), { recursive: true });
}
