import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { convertWord, json } from '../src/word-to-json/convert';
import { makeDocx } from './helpers/docx';

const submission = { duty:'demo', name:'测试副本' };
const p = (text:string, heading=false) => '<w:p>' + (heading ? '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>' : '')
  + '<w:r><w:t>' + text + '</w:t></w:r></w:p>';

test('打包后的转换器独立运行，并与源码转换结果一致', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mmw-word-bundle-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const bundle = join(dir, 'word-to-json.cjs');
  const build = spawnSync(process.execPath, ['scripts/build-word.mjs', bundle], { encoding:'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const document = makeDocx(p('测试攻略') + p('P1', true) + p('正文'));
  const docPath = join(dir, 'guide.docx');
  const metadata = join(dir, 'submission.json');
  writeFileSync(docPath, document);
  writeFileSync(metadata, JSON.stringify(submission));
  const out = join(dir, 'result');
  const run = spawnSync(process.execPath, [bundle, '--input', docPath, '--metadata', metadata, '--out', out],
    { encoding:'utf8', cwd:dir });
  assert.equal(run.status, 0, run.stderr);
  const expected = await convertWord({ document, submission, profile:{ title:'first-text' } });
  assert.equal(expected.status, 'candidate', JSON.stringify(expected.issues));
  assert.equal(readFileSync(join(out, 'strategy.json'), 'utf8'), json(expected.strategy));
  assert.equal(readFileSync(join(out, 'guide.css'), 'utf8'), expected.css);
  assert.equal(readFileSync(join(out, 'conversion.json'), 'utf8'), json(expected.manifest));
});
