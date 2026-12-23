import assert from 'node:assert/strict';
import test from 'node:test';
import type { Block, Issue } from '../src/word-to-json/model';
import { splitDocument } from '../src/word-to-json/structure';

function p(text: string, level?: number): Block {
  return { kind: 'paragraph', source: text, text, level, html: text, inline: text };
}

const title = { ...p('副本攻略'), isTitle: true };
const phase = p('P1', 1);
const mechanism = p('火环', 2);

function convert(...blocks: Block[]) {
  const issues: Issue[] = [];
  const nodes = splitDocument([title, ...blocks], 'demo', issues);
  assert.deepEqual(issues.filter(issue => issue.severity !== 'info'), []);
  // 原块只能有一个去向，派生的阶段或机制标题不应额外消费一次内容。
  const output = Object.values(nodes).flatMap(node => [
    ...(typeof node.title === 'object' ? [node.title] : []),
    ...node.introduction ?? [], ...node.preparation ?? [], ...node.content ?? [],
  ]);
  assert.equal(output.length, blocks.length + 1);
  for (const block of [title, ...blocks]) assert.equal(output.filter(b => b === block).length, 1);
  return { nodes, issues };
}

test('首页保留引言、须知及准备，正文、链接、表格和深层标题不切分', () => {
  const intro = [p('P1、P2 攻略链接'), p('攻略须知（重要提醒）', 1), p('请先阅读')];
  const preparation = [p('战前准备', 1), p('副本标点', 2), p('P1 需要以下标点')];
  const content = [
    { ...p('P2', 1), kind: 'table' as const }, p('解法1', 7), p('按解法1处理'), p('', 2),
  ];
  const { nodes, issues } = convert(...intro, ...preparation, phase, ...content);
  assert.deepEqual(nodes.demo, { title, introduction: intro, preparation });
  assert.deepEqual(nodes['demo-p1-m01'], { title: '阶段通用' });
  assert.deepEqual(nodes['demo-p1-m01-pr01'], { content });
  assert.deepEqual(issues.map(i => [i.code, ...i.source]), [['I_IMPLICIT_MECHANIC', content[0]!.source]]);
});

test('阶段小编号不按小数解析，单独的带名称阶段可含多个机制', () => {
  const first = p('P1.1 · 单独阶段', 1);
  const second = p('P1.10', 2);
  const { nodes, issues } = convert(first, mechanism, p('机制说明', 3), p('先分散'), p('地火', 2),
    p('再集合'), second, p('结束'));
  assert.equal(nodes['demo-p1.1']?.title, first);
  assert.equal(nodes['demo-p1.1-m01-pr01']?.content?.[0]?.text, '先分散');
  assert.equal(nodes['demo-p1.1-m02-pr01']?.content?.[0]?.text, '再集合');
  assert.equal(nodes['demo-p1.10']?.title, second);
  assert.deepEqual(issues.map(i => [i.code, ...i.source]), [
    ['I_HEADING_LEVEL', second.source], ['I_IMPLICIT_MECHANIC', '结束'],
  ]);
});

test('阶段通用原理、解法独立归入同一机制，原理新旧标题原样保留', () => {
  const { nodes, issues } = convert(phase, p('原理', 3), p('说明甲'), p('解法', 3), p('通用处理'),
    mechanism, p('机制原理', 3), p('说明乙'), p('机制说明', 3), p('说明丙'), p('解法', 3), p('具体处理'));
  assert.deepEqual(Object.keys(nodes), ['demo', 'demo-p1', 'demo-p1-m01', 'demo-p1-m01-pr01',
    'demo-p1-m01-s01', 'demo-p1-m02', 'demo-p1-m02-pr01', 'demo-p1-m02-pr02', 'demo-p1-m02-s01']);
  assert.deepEqual(nodes['demo-p1-m01'], { title: '阶段通用' });
  assert.equal(nodes['demo-p1-m02']?.title, mechanism);
  assert.deepEqual(nodes['demo-p1-m02-pr01'], { title: p('机制原理', 3), content: [p('说明乙')] });
  assert.deepEqual(nodes['demo-p1-m02-pr02'], { title: p('机制说明', 3), content: [p('说明丙')] });
  assert.deepEqual(issues.map(i => [i.code, ...i.source]), [['I_IMPLICIT_MECHANIC', '原理']]);
});

test('同一阶段连续机制标题复用阶段，方案步骤和专属提示保留在原方案', () => {
  const a = p('P1 · 机制甲', 1);
  const b = p('P1 · 机制乙', 1);
  const steps = [p('1.分组形式', 4), p('分为两组'), p('2.职能类型', 4),
    p('防护职能注意', 3), p('3.当前点名', 4), p('')];
  const { nodes, issues } = convert(a, p('说明'), b, p('传送阵·解法1（推荐）', 3), p('传送'),
    p('解法4', 3), ...steps);
  assert.deepEqual(nodes['demo-p1'], { title: 'P1' });
  assert.equal(nodes['demo-p1-m01']?.title, a);
  assert.equal(nodes['demo-p1-m02']?.title, b);
  assert.deepEqual(nodes['demo-p1-m02-s01']?.title, p('传送阵·解法1（推荐）', 3));
  assert.equal(nodes['demo-p1-m02-s01']?.content?.[0]?.text, '传送');
  assert.deepEqual(nodes['demo-p1-m02-s02']?.content, steps);
  assert.equal(issues.length, 4);
});

test('三级机制下多个四级方案生成并列解法，下一机制重新编号', () => {
  const overview = p('机制介绍', 3);
  const a = p('【癫狂交响曲】', 3);
  const b = p('【三星】', 3);
  const { nodes } = convert(phase, overview, a, p('机制通用提示'), p('解法1：甲', 4), p('甲'),
    p('解法2：乙', 4), p('乙'), b, p('解法1', 4), p('丙'));
  assert.deepEqual(nodes['demo-p1-m01-pr01'], { content: [overview] });
  assert.deepEqual(nodes['demo-p1-m02'], { title: a });
  assert.equal(nodes['demo-p1-m02-pr01']?.content?.[0]?.text, '机制通用提示');
  assert.equal(nodes['demo-p1-m02-s02']?.content?.[0]?.text, '乙');
  assert.deepEqual(nodes['demo-p1-m03'], { title: b });
  assert.equal(nodes['demo-p1-m03-s01']?.content?.[0]?.text, '丙');
});

test('显式解法下共有说明和空段归原理，未分方案的解法只生成一个解法块', () => {
  const common = [p('各方案共用'), p('')];
  const body = [p('第一步', 5), p('后一套')];
  const direct = [p('直接说明解法'), p('步骤', 5)];
  const { nodes, issues } = convert(phase, mechanism, p('引言'), p('解法', 3), ...common,
    p('甲（推荐）', 4), p('前一套'), p('乙', 4), ...body, p('解法', 3), ...direct);
  assert.deepEqual(nodes['demo-p1-m01-pr02']?.content, common);
  assert.deepEqual(nodes['demo-p1-m01-s02']?.content, body);
  assert.deepEqual(nodes['demo-p1-m01-s03'], { title: p('解法', 3), content: direct });
  assert.deepEqual(issues, []);
});

test('解法内的小标题即使与结构名称相同也留在原解法中', () => {
  const deep = [p('原理', 5), p('判定'), p('解法', 5), p('步骤'), p('P2', 6), p('后续')];
  const { nodes } = convert(phase, mechanism, p('解法', 3), p('甲', 4), ...deep, p('乙', 4), p('收尾'));
  assert.deepEqual(nodes['demo-p1-m01-s01']?.content, deep);
  assert.deepEqual(nodes['demo-p1-m01-s02']?.content, [p('收尾')]);
  assert.deepEqual(convert(phase, mechanism, p('解法', 3), ...deep).nodes['demo-p1-m01-s01']?.content, deep);
  const steps = [p('原理', 4), p('判定'), p('解法', 4), p('步骤')];
  assert.deepEqual(convert(phase, mechanism, p('解法1', 3), ...steps).nodes['demo-p1-m01-s01']?.content, steps);
});

test('同一机制的第二组共用段落不能越过已写出的解法', () => {
  const issues: Issue[] = [];
  const second = { ...p('解法', 3), source: '第二组总标题' };
  const nodes = splitDocument([title, phase, mechanism, p('解法', 3), p('甲', 4), p('先行'),
    second, p('第二组共用提示'), p('乙', 4), p('后行')], 'demo', issues);
  assert.deepEqual(issues.find(i => i.code === 'E_CONTENT_UNASSIGNED')?.source, [second.source]);
  assert.equal(nodes['demo-p1-m01-pr02'], undefined);
  assert.deepEqual(nodes['demo-p1-m01-s01']?.content, [p('先行')]);
});

test('同级流程图归属不明时阻止交付，不将图文移入相邻方案', () => {
  const issues: Issue[] = [];
  const step = p('二运流程', 4);
  const chart = p('P1流程处理图', 3);
  const nodes = splitDocument([title, phase, mechanism, p('解法1', 3), step, chart,
    { ...p(''), hasImage: true }], 'demo', issues);
  assert.deepEqual(nodes['demo-p1-m01-s01']?.content, [step]);
  assert.deepEqual(issues.find(i => i.code === 'E_CONTENT_UNASSIGNED')?.source, [chart.source]);
});

test('相邻标题间只有空段时保留原顺序，不额外创建机制或空原理', () => {
  const beforeMechanism = p('');
  const beforeSolutions = p(' ');
  const beforeOption = p('');
  const direct = p('');
  const answer = p('分组处理');
  const second = p('集合');
  const { nodes } = convert(phase, beforeMechanism, mechanism, beforeSolutions, p('解法', 3),
    beforeOption, p('方案甲', 4), answer, p('地火', 2), direct, p('解法1', 3), second);
  assert.equal(nodes['demo-p1-m01']?.title, mechanism);
  assert.deepEqual(nodes['demo-p1-m01-pr01']?.content, [beforeMechanism, beforeSolutions, p('解法', 3), beforeOption]);
  assert.equal(nodes['demo-p1-m02-pr01'], undefined);
  assert.deepEqual(nodes['demo-p1-m01-s01']?.content, [answer]);
  assert.deepEqual(nodes['demo-p1-m02-s01']?.content, [direct, second]);
});

test('缺少上级、重复与编号错误定位到对应标题，不覆盖原阶段', () => {
  for (const [code, blocks] of [
    ['E_DOCUMENT_TITLE', [phase]],
    ['E_DOCUMENT_TITLE', [title, phase, { ...title, source: '重复标题' }]],
    ['E_HEADING_PARENT', [title, p('解法', 3)]],
    ['E_HOME_SECTION', [title, phase, p('战前准备', 1)]],
    ['E_PHASE_DUPLICATE', [title, phase, p('原文'), p('P1 重复', 1)]],
    ['E_PHASE_NUMBER', [title, p('P01', 1)]],
  ] as const) {
    const issues: Issue[] = [];
    const nodes = splitDocument(blocks, 'demo', issues);
    const problem = issues.find(i => i.code === code);
    assert.equal(problem?.severity, 'error');
    assert.deepEqual(problem?.source, [blocks.at(-1)!.source]);
    if (code === 'E_PHASE_DUPLICATE') assert.equal(nodes['demo-p1']?.title, phase);
  }
});
