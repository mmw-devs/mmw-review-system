import assert from 'node:assert/strict';
import test from 'node:test';
import { ConversionError } from '../src/word-to-json/model';
import { orderVolumes, parseSubmission } from '../src/word-to-json/submission';

const heading = '## 攻略信息\n';
const prior = { duty:'demo', name:'原名称', short:'简称', type:'trial', docLink:'https://example.org/doc' };

test('从 PR 对应章节读取元信息，副本 ID 只来自目录，保留链接和正文里的冒号', () => {
  const pr = [
    '## 改了什么', '副本名称：其他章节', '~~~', '## 攻略信息', '副本名称：示例', '~~~',
    '<!--', '## 攻略信息', '副本名称：注释', '-->',
    '## 攻略信息', '<!-- 只需填写本节 -->', ' 副本名称 ： 测试副本 ', '副本简称: 示例',
    '副本分类：ultimate', '攻略简介：第一部分：标题', '原文档链接：https://example.org:8443/doc',
    '视频攻略链接: https://example.org/watch?a=b', '## 来源与授权', '本组原创',
  ].join('\r\n');
  assert.deepEqual(parseSubmission('demo', pr), {
    duty:'demo', name:'测试副本', short:'示例', type:'ultimate', description:'第一部分：标题',
    docLink:'https://example.org:8443/doc', videoLink:'https://example.org/watch?a=b',
  });
  assert.deepEqual(parseSubmission('demo', heading + '副本名称：副本\n副本简称：\n副本分类：'),
    { duty:'demo', name:'副本' });
});

test('仅能沿用同一副本合法的历史元信息，空行和未填写的字段不覆盖旧值', () => {
  assert.deepEqual(parseSubmission('demo', '## 来源与授权\n原创', prior), prior);
  assert.deepEqual(parseSubmission('demo', heading + '副本名称：\n副本分类：raid', prior), { ...prior, type:'raid' });
  assert.equal(prior.type, 'trial');
  for (const invalid of [null, { ...prior, duty:'other' }, { ...prior, extra:0 }, { ...prior, type:'???' }]) {
    assert.throws(() => parseSubmission('demo', heading + '副本名称：新名称', invalid), { code:'E_SUBMISSION' });
  }
});

test('缺少必填字段、重复章节或字段、非模板字段、无效值均阻止交付', () => {
  for (const pr of [
    '', '副本名称：副本', heading, heading + '副本名称：   ', heading + '副本名称：甲\n' + heading,
    heading + '副本名称：甲\n副本简称：\n副本简称：乙', heading + '副本名称：甲\n副本ID：foo',
    heading + '副本名称：甲\n副本分类：未知', heading + '副本名称：甲\n原文档链接：javascript:void(0)',
    heading + '副本名称：甲\n视频攻略链接：http://user:password@example.org',
  ]) {
    assert.throws(() => parseSubmission('demo', pr), (e: unknown) =>
      e instanceof ConversionError && e.code === 'E_SUBMISSION' && !e.message.includes('password'));
  }
  assert.throws(() => parseSubmission('../demo', heading + '副本名称：甲'), { code:'E_SUBMISSION' });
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
