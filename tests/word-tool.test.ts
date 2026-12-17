import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startWordTool, type WordTool } from '../src/word-tool/server';
import { makeDocx } from './helpers/docx';

const submission = { duty:'demo', name:'测试副本' };
const p = (text:string, heading=false) => '<w:p>' + (heading ? '<w:pPr><w:outlineLvl w:val="0"/></w:pPr>' : '')
  + '<w:r><w:t>' + text + '</w:t></w:r></w:p>';
const heading = (text:string, level:number) => '<w:p><w:pPr><w:outlineLvl w:val="' + (level - 1) + '"/></w:pPr>'
  + '<w:r><w:t>' + text + '</w:t></w:r></w:p>';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
const drawing = '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="9525" cy="9525"/><wp:docPr descr="图"/>' +
  '<a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="image"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>' +
  '</wp:inline></w:drawing></w:r></w:p>';
const imageRel = '<Relationship Id="image" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p.png"/>';

async function openTool(t: test.TestContext): Promise<WordTool> {
  const directory = mkdtempSync(join(tmpdir(), 'mmw-tool-test-'));
  const tool = await startWordTool({
    baseDir: join(directory, 'sessions'),
    openBrowser: false,
    publicDir: join(process.cwd(), 'src/word-tool/public'),
  });
  t.after(async () => {
    await tool.close();
    rmSync(directory, { recursive:true, force:true });
  });
  return tool;
}

function origin(tool: WordTool) {
  return new URL(tool.url).origin;
}

function headers(tool: WordTool, json = false) {
  return json
    ? { 'X-MMW-Token': tool.token, 'Content-Type': 'application/json' }
    : { 'X-MMW-Token': tool.token };
}

async function upload(tool: WordTool, id: string, name: string, bytes: Buffer) {
  return fetch(origin(tool) + '/api/sessions/' + id + '/files?name=' + encodeURIComponent(name),
    { method:'PUT', headers:headers(tool), body:bytes });
}

async function session(tool: WordTool) {
  const response = await fetch(origin(tool) + '/api/sessions', { method:'POST', headers:headers(tool) });
  assert.equal(response.status, 201);
  return (await response.json() as { id:string }).id;
}

test('本地工具完成单篇转换、问题回传和内容压缩包导出', async t => {
  const tool = await openTool(t);
  const page = await fetch(tool.url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /MMW 攻略本地转换工具/);
  const id = await session(tool);
  const document = makeDocx(p('测试攻略') + p('P1', true) + p('正文') + drawing,
    { 'word/media/p.png':png }, imageRel);
  const uploaded = await upload(tool, id, 'guide.docx', document);
  assert.equal(uploaded.status, 200, await uploaded.text());
  const cover = await fetch(origin(tool) + '/api/sessions/' + id + '/cover?name=' + encodeURIComponent('cover.gif'),
    { method:'PUT', headers:headers(tool), body:gif });
  assert.equal(cover.status, 200, await cover.text());
  const converted = await fetch(origin(tool) + '/api/sessions/' + id + '/convert', {
    method:'POST', headers:headers(tool, true), body:JSON.stringify(submission),
  });
  const convertedText = await converted.text();
  assert.equal(converted.status, 200, convertedText);
  const result = JSON.parse(convertedText) as {
    status:string; issues:unknown[]; needsConfirmation:boolean;
    summary:{ nodes:number; assets:number; files:number }; preview:string;
  };
  assert.equal(result.status, 'candidate', JSON.stringify(result));
  assert.deepEqual(result.issues, []);
  assert.equal(result.needsConfirmation, false);
  assert.equal(result.summary.nodes, 3);
  assert.equal(result.summary.assets, 2);
  assert.equal(result.summary.files, 4);
  const preview = await fetch(new URL(result.preview, origin(tool)));
  assert.equal(preview.status, 200);
  const previewHtml = await preview.text();
  assert.match(previewHtml, /测试攻略/);
  assert.match(previewHtml, /data-guide="demo"/);
  assert.match(previewHtml, /preview-banner/);
  assert.match(previewHtml, /\/assets\/[a-f0-9]+\.png/);

  const exported = await fetch(origin(tool) + '/api/sessions/' + id + '/export', {
    method:'POST', headers:headers(tool, true), body:'{}',
  });
  const exportedText = await exported.text();
  assert.equal(exported.status, 200, exportedText);
  const info = JSON.parse(exportedText) as { download:string; filename:string; files:number };
  assert.equal(info.filename, 'demo-content.zip');
  assert.equal(info.files, 4);
  const downloaded = await fetch(origin(tool) + info.download, { headers:headers(tool) });
  assert.equal(downloaded.status, 200);
  const zip = Buffer.from(await downloaded.arrayBuffer());
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  assert.ok(zip.includes(Buffer.from('content/demo/strategy.json')));
  assert.ok(zip.includes(Buffer.from('content/demo/guide.css')));
  assert.ok(zip.includes(Buffer.from('content/demo/assets/')));
  assert.ok(!zip.includes(Buffer.from('conversion.json')));
});

test('外观差异必须确认后才能导出', async t => {
  const tool = await openTool(t);
  const id = await session(tool);
  const document = makeDocx(p('测试攻略') + p('P1', true)
    + '<w:p><w:r><w:t>甲</w:t><w:br w:type="page"/><w:t>乙</w:t></w:r></w:p>');
  assert.equal((await upload(tool, id, 'guide.docx', document)).status, 200);
  const converted = await fetch(origin(tool) + '/api/sessions/' + id + '/convert', {
    method:'POST', headers:headers(tool, true), body:JSON.stringify(submission),
  });
  const convertedText = await converted.text();
  assert.equal(converted.status, 200, convertedText);
  const result = JSON.parse(convertedText) as {
    status:string; needsConfirmation:boolean; issues:{ severity:string; location?:string }[];
  };
  assert.equal(result.status, 'candidate');
  assert.equal(result.needsConfirmation, true);
  assert.ok(result.issues.some(issue => issue.severity === 'appearance'));
  assert.ok(result.issues.some(issue => issue.severity === 'appearance' && issue.location?.includes('P1')));
  const rejected = await fetch(origin(tool) + '/api/sessions/' + id + '/export', {
    method:'POST', headers:headers(tool, true), body:'{}',
  });
  assert.equal(rejected.status, 409);
  const exported = await fetch(origin(tool) + '/api/sessions/' + id + '/export', {
    method:'POST', headers:headers(tool, true), body:JSON.stringify({ confirmed:true }),
  });
  assert.equal(exported.status, 200, await exported.text());
});

test('本地工具校验会话、文件类型和投稿信息', async t => {
  const tool = await openTool(t);
  const noToken = await fetch(origin(tool) + '/api/sessions', { method:'POST' });
  assert.equal(noToken.status, 401);
  const id = await session(tool);
  const empty = await fetch(origin(tool) + '/api/sessions/' + id + '/convert', {
    method:'POST', headers:headers(tool, true), body:JSON.stringify(submission),
  });
  assert.equal(empty.status, 400);
  const document = makeDocx(p('测试攻略') + p('P1', true) + p('正文'));
  assert.equal((await upload(tool, id, 'notes.txt', Buffer.from('x'))).status, 400);
  assert.equal((await upload(tool, id, '../guide.docx', document)).status, 400);
  const badCover = await fetch(origin(tool) + '/api/sessions/' + id + '/cover?name=' + encodeURIComponent('notes.txt'),
    { method:'PUT', headers:headers(tool), body:png });
  assert.equal(badCover.status, 400);
  assert.equal((await upload(tool, id, 'guide.docx', document)).status, 200);
  assert.equal((await upload(tool, id, 'guide.docx', document)).status, 409);
  const invalid = await fetch(origin(tool) + '/api/sessions/' + id + '/convert', {
    method:'POST', headers:headers(tool, true), body:JSON.stringify({ duty:'Bad ID', name:'测试副本' }),
  });
  assert.equal(invalid.status, 400);
  const invalidBody = await invalid.json() as { fields?: { duty?:string } };
  assert.equal(invalidBody.fields?.duty, '副本短 ID 使用小写字母、数字和下划线。');
});

test('转换失败时返回问题原文和使用的配置', async t => {
  const tool = await openTool(t);
  const id = await session(tool);
  const document = makeDocx(p('测试攻略') + p('P1', true)
    + heading('解法1', 3) + p('甲') + heading('流程图', 3));
  assert.equal((await upload(tool, id, 'guide.docx', document)).status, 200);
  const converted = await fetch(origin(tool) + '/api/sessions/' + id + '/convert', {
    method:'POST', headers:headers(tool, true), body:JSON.stringify(submission),
  });
  const text = await converted.text();
  assert.equal(converted.status, 200, text);
  const result = JSON.parse(text) as {
    status:string; config?:string; issues:{ code:string; original?:string }[];
  };
  assert.equal(result.status, 'failed');
  assert.equal(result.config, 'default');
  const issue = result.issues.find(item => item.code === 'E_CONTENT_UNASSIGNED');
  assert.ok(issue, JSON.stringify(result.issues));
  assert.equal(issue.original, '流程图');
});
