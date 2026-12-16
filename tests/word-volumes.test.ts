import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { convertWord } from '../src/word-to-json/convert';
import { digest } from '../src/word-to-json/model';
import { orderVolumes } from '../src/word-to-json/submission';
import { makeDocx } from './helpers/docx';

const profile = { title:'first-text' };
const submission = { duty:'demo', name:'测试副本' };
const p = (text:string, heading=false) => '<w:p>' + (heading ? '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>' : '')
  + '<w:r><w:t>' + text + '</w:t></w:r></w:p>';
const overview = makeDocx(p('文档标题') + p('引言'));
const volume = (n:number) => makeDocx(p('P' + n, true) + '<w:p><w:bookmarkStart w:name="start"/>' +
  '<w:hyperlink w:anchor="start"><w:r><w:t>阶段' + n + '</w:t></w:r></w:hyperlink></w:p>');

test('分卷按阶段组合，同名书签、来源和相同位置的图片在不同文件间隔离', async () => {
  const bytes = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
  const rel = '<Relationship Id="img" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/example.gif"/>';
  const image = '<w:p><w:r><w:drawing><wp:inline><a:blip r:embed="img"/></wp:inline></w:drawing></w:r></w:p>';
  const input = (n:number) => makeDocx(p('P' + n,true) + image, { 'word/media/example.gif':bytes }, rel);
  const volumes = new Map([['p4.docx',input(4)], ['p2.docx',volume(2)], ['overview.docx',overview],
    ['p3.docx',input(3)], ['p1.docx',volume(1)]]);
  const result = await convertWord({ volumes, submission, profile });
  assert.equal(result.status, 'candidate', JSON.stringify(result.issues));
  assert.equal(result.resources.length,1);
  const { sources, inputs } = result.manifest;
  assert.equal(new Set(sources.map(s => s.source)).size,10);
  assert.equal(inputs['volume/overview.docx'],digest(overview));
  assert.deepEqual(sources.filter(s => s.pointer.endsWith('/title')).map(s => s.page),
    ['demo','demo-p1','demo-p2','demo-p3','demo-p4']);
  assert.deepEqual(result.resources[0]?.sources.map(s => s.split('/')[0]), ['p3.docx','p4.docx']);
  assert.match(result.issues.find(i => i.code === 'I_REUSE')!.message,/p3\.docx.*p4\.docx/s);
  assert.deepEqual(result.issues.find(i => i.code === 'I_REUSE')!.imageNumbers, [1, 2]);
  const links = ['demo-p1-content01','demo-p2-content01'].map(id =>
    /bookmark-[a-f0-9]+/.exec(JSON.stringify(result.strategy.nodes[id]))?.[0]);
  assert.ok(links[0] && links[1] && links[0] !== links[1]);
  const reordered = await convertWord({ volumes:new Map([...volumes].reverse()), submission, profile });
  assert.deepEqual(result,reordered);
});

test('分卷边界、缺失文件、损坏文件阻止交付，错误带文件名', async () => {
  for (const [part, filename, code] of [
    [volume(2),'p1.docx','E_VOLUME_PHASE'],
    [volume(1),'overview.docx','E_VOLUME_PHASE'],
    [makeDocx(p('没有阶段标题')),'p1.docx','E_VOLUME_PHASE'],
    [makeDocx(p('P1',true) + p('正文') + p('P2',true)),'p1.docx','E_VOLUME_PHASE'],
    [Buffer.from('bad'),'p1.docx','E_DOCX_PACKAGE'],
    [makeDocx(p('P1',true) + '<w:p><w:r><w:object/></w:r></w:p>'),'p1.docx','E_EMBEDDED'],
  ] as const) {
    const volumes = new Map([['overview.docx',overview],['p1.docx',volume(1)]]);
    volumes.set(filename,part);
    const result = await convertWord({ volumes, submission, profile });
    assert.equal(result.status, 'failed');
    assert.ok(result.issues.some(i => i.code === code && i.source[0]?.startsWith(filename)),JSON.stringify(result.issues));
  }
  const missing = await convertWord({volumes:new Map([['overview.docx',overview],['p2.docx',volume(2)]]), submission, profile});
  assert.equal(missing.issues[0]?.code,'E_VOLUMES');
});

test('保留 Word 外链中的井号路由及已编码的参数', async () => {
  const document = makeDocx(p('标题') + p('P1',true) +
    '<w:p><w:hyperlink r:id="url" w:anchor="/plan/a%20b?x=1&amp;y=2"><w:r><w:t>攻略</w:t></w:r></w:hyperlink></w:p>', {},
    '<Relationship Id="url" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org/" TargetMode="External"/>');
  const result = await convertWord({ document, submission, profile });
  assert.equal(result.status,'candidate');
  assert.deepEqual(result.strategy.nodes['demo-p1-content01'],{content:'<p><a href="https://example.org/#/plan/a%20b?x=1&amp;y=2">攻略</a></p>'});
});

test('本地 CLI 交付候选包和转换清单', t => {
  const dir = mkdtempSync(join(tmpdir(),'word-volumes-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const parts = mkdtempSync(join(dir,'docs-'));
  writeFileSync(join(parts,'示例_概述.docx'),overview);
  writeFileSync(join(parts,'示例_P1.docx'),volume(1));
  writeFileSync(join(dir,'submission.json'),JSON.stringify(submission));
  const execution = spawnSync(process.execPath,['--import','tsx','src/word-to-json/cli.ts','--volumes',parts,
    '--metadata',join(dir,'submission.json'),'--config','config/word/default.json','--out',join(dir,'result')],
    {encoding:'utf8'});
  assert.equal(execution.status,0,execution.stderr);
  const info = JSON.parse(readFileSync(join(dir,'result','conversion.json'),'utf8'));
  assert.equal(info.complete,true);
  assert.equal(info.status,'candidate');
  assert.equal(info.inputs['volume/示例_概述.docx'],digest(overview));
});

test('概述排在阶段之前，按整数排序并保留原文件名，不修改输入数组', () => {
  const phases = Array.from({ length:10 }, (_, i) => 'p' + (i + 1) + '.docx');
  const names = Object.freeze(['p10.docx', 'Overview.DOCX', ...phases.slice(0, 9)]);
  assert.deepEqual(orderVolumes(names), ['Overview.DOCX', ...phases]);
  assert.deepEqual(orderVolumes(['示例切分_P2.docx', '示例切分_概述.docx', '示例切分_p1.DOCX']),
    ['示例切分_概述.docx', '示例切分_p1.DOCX', '示例切分_P2.docx']);
});

test('拒绝缺号、重复、无关文件、目录、跨副本混用与不规范编号', () => {
  for (const names of [
    [], ['overview.docx'], ['p1.docx'], ['overview.docx','p2.docx'], ['概述.docx','p1.docx'],
    ['甲_概述.docx','乙_P1.docx'], ['overview.docx','甲_P1.docx'],
    ...['P1.DOCX','Overview.docx','p0.docx','p02.docx','p2.docx\n','p2.docm','p2.docx:other',
      'p9999999999999999999999.docx','draft.txt','../p2.docx','a/p2.docx','C:\\p2.docx','p2.docx\0',
    ].map(extra => ['overview.docx','p1.docx',extra]),
  ]) assert.throws(() => orderVolumes(names), { code:'E_VOLUMES' });
});
