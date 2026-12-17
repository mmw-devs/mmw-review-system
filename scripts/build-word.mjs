import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const digest = data => createHash('sha256').update(data).digest('hex');
const json = data => JSON.stringify(data, null, 2) + '\n';

function sourcesHash(directory) {
  const files = readdirSync(directory).filter(file => file.endsWith('.ts')).sort();
  return digest(json(files.map(file => [file, digest(readFileSync(join(directory, file)))])));
}

function wordConfigs() {
  const directory = join(root, 'config/word');
  return Object.fromEntries(readdirSync(directory).filter(file => file.endsWith('.json')).sort()
    .map(file => [file.slice(0, -5), JSON.parse(readFileSync(join(directory, file), 'utf8'))]));
}

const info = {
  converter: sourcesHash(join(root, 'src/word-to-json')),
  contract: sourcesHash(join(root, 'src/content')),
  lock: digest(readFileSync(join(root, 'package-lock.json'))),
  styles: digest(readFileSync(join(root, 'src/word-to-json/styles.ts'))),
};

export async function buildWord(outfile = join(root, 'dist/word/word-to-json.cjs')) {
  mkdirSync(dirname(outfile), { recursive: true });
  await build({
    entryPoints: [join(root, 'src/word-to-json/cli.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    sourcemap: false,
    legalComments: 'none',
    define: {
      __MMW_BUILD_INFO__: JSON.stringify(JSON.stringify(info)),
      __MMW_WORD_CONFIGS__: JSON.stringify(JSON.stringify(wordConfigs())),
      __MMW_BUNDLED__: 'true',
    },
    logLevel: 'warning',
  });
  console.log('已生成 ' + relative(root, outfile));
  return outfile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildWord(process.argv[2]);
}
