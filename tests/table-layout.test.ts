import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFragment } from 'parse5';
import { TABLE_STYLE_CLASSES, validateTableLayout } from '../src/content/table-layout';

function validate(html: string) {
  return validateTableLayout(parseFragment(html));
}

function table(rows: string, attrs = '') {
  return `<table ${attrs}><tbody>${rows}</tbody></table>`;
}

const one = '<tr><td>内容</td></tr>';
const two = '<tr><td>左</td><td>右</td></tr>';
const three = '<tr><td></td><th>正点</th><th>斜点</th></tr>';

test('列号按合并展开后的网格定位，支持显式空格、竖排行名、同一格两个方向的对齐', () => {
  const rows = '<tr><th colspan="3">方向</th></tr>' + three +
    '<tr><th><span class="guide-text-vertical">土之魔技</span></th><td colspan="2">共用图</td></tr>';
  assert.deepEqual(validate(table(rows, 'class="guide-table-inner" data-compact-cols=" 3&#9;1 "')), []);
  assert.deepEqual(validate(table(
    '<tr><td rowspan="2">主图</td><td class="guide-cell-top">说明</td></tr>' +
    '<tr><td class="guide-right guide-cell-bottom">头标</td></tr>', 'data-compact-cols="1"')), []);
  assert.deepEqual(validate(table(two, 'class="guide-table-grid" data-compact-cols="1 2"')), []);
});

test('完全覆盖的行无需续格，不同起始行的跨格可在同一行结束并重新合并', () => {
  const rows = '<tr><td colspan="2" rowspan="3">甲</td><td>乙</td><td rowspan="3">丙</td></tr>' +
    '<tr><td rowspan="2">丁</td></tr><tr></tr><tr><td colspan="4">戊</td></tr>';
  assert.deepEqual(validate(table(rows)), []);
  assert.deepEqual(validate('<table><tbody>' + two + '</tbody><tbody><tr><td colspan="2"></td></tr></tbody></table>'), []);
});

test('空表、未覆盖位置、越界、重叠和嵌套均给出表序号与对应位置', () => {
  for (const [html, error] of [
    ['<table></table>', /表格不能为空/],
    [table(''), /表格不能为空/],
    [table('<tr></tr>'), /第 1 行没有单元格/],
    [table(two + one), /第 2 行第 2 列未被覆盖/],
    [table(one + two), /第 2 行第 2 列.+超出/],
    [table(two + '<tr><td colspan="3">甲</td></tr>'), /第 2 行第 1 列.+超出/],
    [table('<tr><td rowspan="2">甲</td></tr>'), /第 1 行第 1 列.+rowspan/],
    ['<table><tbody><tr><td rowspan="2"></td></tr></tbody><tbody>' + one + '</tbody></table>', /rowspan.+tbody/],
    [table('<tr><td>甲</td><td rowspan="2">乙</td><td>丙</td></tr><tr><td colspan="2">丁</td></tr>'), /第 2 行第 2 列.+重叠/],
    [table('<tr><td rowspan="2">甲</td><td>乙</td></tr><tr><td>' + table(one) + '</td></tr>'), /第 2 行第 2 列.+嵌套/],
  ] as const) {
    const result = validate(table(one) + html);
    assert.equal(result.length, 1, html);
    assert.match(result[0]!, /^第 2 张表/);
    assert.match(result[0]!, error);
  }
});

test('紧凑列拒绝无效列号及非表格属性', () => {
  for (const value of ['', '  ', '0', '01', '-1', '+1', '1.5', '1 2px', '1,2', '1 1', '1 4', '1e2']) {
    assert.match(validate(table(three, `data-compact-cols="${value}"`)).join(''), /data-compact-cols/, value);
  }
  assert.match(validate(table('<tr><td data-compact-cols="1">甲</td></tr>')).join(''), /第 1 行第 1 列.+只能用于 <table>/);
});

test('检查四个新增类的位置、组合及原有对齐类的冲突', () => {
  assert.equal(TABLE_STYLE_CLASSES.length, 4);
  assert.deepEqual(validate('<figure class="guide-figure guide-figure-circle"></figure><span class="guide-text-vertical">标题</span>'), []);
  for (const name of TABLE_STYLE_CLASSES) {
    assert.ok(validate(`<p class="${name}">正文</p>`).length, name);
  }
  assert.match(validate('<figure class="guide-figure-circle"></figure>').join(''), /带 guide-figure/);
  assert.match(validate(table(one, 'class="guide-table-inner guide-table-grid"')).join(''), /不能同时/);
  assert.match(validate('<p class="guide-cell-top"></p>').join(''), /只能用于/);
  for (const pair of ['guide-left guide-right', 'guide-both guide-center', 'guide-cell-bottom guide-cell-center']) {
    assert.match(validate(table(`<tr><th class="${pair}">甲</th></tr>`)).join(''), /第 1 行第 1 列.+不能同时/);
  }
});

test('按实际节点校验大跨度，不依赖合并面积或树递归深度', () => {
  const cell = '<td rowspan="65534" colspan="1000"></td>';
  assert.match(validate(table('<tr>' + cell + '</tr>')).join(''), /超出/);
  assert.deepEqual(validate(table('<tr>' + cell.repeat(100) + '</tr>' + '<tr></tr>'.repeat(65533))), []);
  let nested: Parameters<typeof validateTableLayout>[0] = parseFragment(table(one));
  for (let i = 0; i < 15000; i++) nested = { nodeName: 'span', childNodes: [nested] };
  assert.deepEqual(validateTableLayout(nested), []);
});
