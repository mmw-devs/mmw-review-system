import assert from 'node:assert/strict';
import test from 'node:test';
import { getAsset } from '@mmw-devs/xivstrat-reference';
import { InlineSyntaxError, parseInlineText, type InlineLookup } from '../src/content/inline-syntax';

const parse = (text: string) => parseInlineText(text, getAsset);

function reject(...markers: string[]) {
  for (const marker of markers) {
    assert.throws(() => parse('正文' + marker), error => error instanceof InlineSyntaxError &&
      marker.includes(error.marker) && error.message.includes(error.marker), marker);
  }
}

test('正文与转义示例保留边界，只识别未转义的完整标记', () => {
  assert.deepEqual(parse('MT、H1 和 D3 {{skill:"死刑"}}{{{job:pld}}}{job:war}'), [
    { type: 'text', value: 'MT、H1 和 D3 ' },
    { type: 'literal', value: '{skill:"死刑"}' },
    { type: 'literal', value: '{' },
    { type: 'job', key: 'pld' },
    { type: 'literal', value: '}' },
    { type: 'job', key: 'war' },
  ]);
  assert.deepEqual(parse('{{skill:missing-key}}'), [{ type: 'literal', value: '{skill:missing-key}' }]);
  assert.deepEqual(parse('&#123;job:pld&#125;'), [{ type: 'text', value: '&#123;job:pld&#125;' }]);
  reject('{', '}', '{}', '{job:', '{job:pld}}', '{role:tank:{job:war}}', '{role:tank:A\nB}', '{Role:tank}',
    '{action:31399}', '{buff:215057}', '{lb}', '{T}', '{pos:MT}', '{target:nearest}');
});

test('双职能保留顺序，角标不推导职业或分工', () => {
  assert.deepEqual(parse('{role:ranged:D3}{role:magic:D3}{job:dnc:D3}{role:ranged-magic:D3/4}'), [
    { type: 'role', key: 'ranged', label: 'D3' }, { type: 'role', key: 'magic', label: 'D3' },
    { type: 'job', key: 'dnc', label: 'D3' }, { type: 'role', key: 'ranged-magic', label: 'D3/4' },
  ]);
  assert.deepEqual(parse('{role:tank|healer:一仇: 甲}{role:healer|tank}{role:tank:}{job:war:}'), [
    { type: 'role', key: 'tank-healer', label: '一仇: 甲' }, { type: 'role', key: 'healer-tank' },
    { type: 'role', key: 'tank' }, { type: 'job', key: 'war' },
  ]);
  for (const key of ['tank', 'healer', 'dps', 'melee', 'ranged', 'magic']) reject('{job:' + key + '}');
  reject('{role:tank-healer}', '{role:tank|tank}', '{role:tank|magic}', '{role:dps|tank|healer}',
    '{role:boss}', '{role:tank pos=MT}', '{job:PLD}', '{job:pld: D3}', '{role:tank:\u200b}');
});

test('实体的身份、名称和数量独立，允许明确的 ×1 和单体编号', () => {
  assert.deepEqual(parse('{entity:boss}{entity:enemy}{entity:enemy name="青蛙"  wave=2 count=1 no=3}'), [
    { type: 'entity', key: '061712', name: 'BOSS' },
    { type: 'entity', key: '061707', name: '敌人' },
    { type: 'entity', key: '061707', name: '青蛙', wave: '2', count: '1', no: '3' },
  ]);
  const lookup: InlineLookup = (kind, key) => kind === 'entity' && key === 'm6s-mu'
    ? { status: 'active', name: '松鼠' } : undefined;
  assert.deepEqual(parseInlineText('{entity:m6s-mu name="小 松鼠" count=2}{entity:m6s-mu}', lookup), [
    { type: 'entity', key: 'm6s-mu', name: '小 松鼠', count: '2' },
    { type: 'entity', key: 'm6s-mu', name: '松鼠' },
  ]);
  reject('{entity:061712}', '{entity:061707}', '{entity:enemy:青蛙}', '{entity:boss count=2 no=1}',
    '{entity:boss wave=01}', '{entity:boss no=-1}', '{entity:boss name=名字}', '{entity:enemy name=""}',
    '{entity:enemy name="甲"count=1}', '{entity:enemy count=1 count=2}', '{entity:boss count=1 }',
    '{entity:enemy name="甲" name="乙"}', '{entity:missing-key name="甲"}');
});

test('状态只接受时长和层数，不尝试推断等级、百分比或持续伤害', () => {
  const seconds = '0.' + '0'.repeat(400) + '1s';
  for (const time of ['?', 'permanent', '0.5s', '40.50s', seconds]) {
    assert.deepEqual(parse('{status:214281 stacks=3 time=' + time + '}50%'), [
      { type: 'status', key: '214281', time, stacks: '3' }, { type: 'text', value: '50%' },
    ]);
  }
  for (const time of ['.5s', '1.s', '0s', '0.00s', '01s', '-2s', '2', '3S', '"3s"']) {
    reject('{status:215520 time=' + time + '}');
  }
  reject('{status:215520 stacks=0}', '{status:215520 time=? time=15s}', '{status:214281 type=beta}',
    '{status:215520 effect=50%}', '{status:215520\tstacks=3}', '{status:215520 time =15s}');
});

test('技能组合和极限技的连接、等级留在正文，原名只解码双引号和反斜杠', () => {
  assert.deepEqual(parse('{role:tank}{skill:31399}3 + ({skill:"甲\\\"乙"} | {skill:"丙\\\\丁: 名称/分支"})'), [
    { type: 'role', key: 'tank' }, { type: 'skill', key: '31399' }, { type: 'text', value: '3 + (' },
    { type: 'skillName', name: '甲"乙' }, { type: 'text', value: ' | ' },
    { type: 'skillName', name: '丙\\丁: 名称/分支' }, { type: 'text', value: ')' },
  ]);
  const name = '🐸'.repeat(32);
  assert.deepEqual(parse('{skill:"' + name + '"}'), [{ type: 'skillName', name }]);
  reject('{skill:"' + name + '甲"}', '{skill:"\\n"}', '{skill:"\u200b"}', '{skill:" A"}',
    '{skill:"<em>死刑</em>"}', '{skill:"甲" icon=1}', '{skill:missing-key}', '{skill:31399 role=tank}');
});

test('伤害不转浮点数，区间严格递增，次数和标识可以分开写', () => {
  const amount = '9007199254740992~9007199254740993';
  const hits = '9'.repeat(100);
  assert.deepEqual(parse('{damage:magical:' + amount + ' mark=stack hits=' + hits + '}' +
    '{damage:special:?}{damage:physical:0 mark=skyward-leap}{dot:30000}'), [
    { type: 'damage', damageType: 'magical', amount, hits, mark: 'stack' },
    { type: 'damage', damageType: 'special', amount: '?' },
    { type: 'damage', damageType: 'physical', amount: '0', mark: 'skyward-leap' },
    { type: 'dot', amount: '30000' },
  ]);
  for (const value of ['9,000', '1e3', '+1', '01', '1.5', '50~20', '20~20', '1~2~3', '1×7+3', '2:3']) {
    reject('{damage:physical:' + value + '}');
  }
  reject('{damage:other:123}', '{damage:physical:20 hits=0}', '{damage:magical:20 mark=other}',
    '{damage:physical:1 mark=stack mark=stack}', '{dot:?}', '{dot:30000 time=15s}', '{dot:30000/3s}');
});

test('标点与跳伤不依赖素材索引', () => {
  const lookup: InlineLookup = () => assert.fail('不应查询素材');
  for (const key of 'ABCD1234') {
    assert.deepEqual(parseInlineText('{waymark:' + key + '}{dot:0}', lookup), [
      { type: 'waymark', key }, { type: 'dot', amount: '0' },
    ]);
  }
  reject('{waymark:a}', '{waymark:5}', '{waymark:AB}', '{waymark:B color=yellow}');
});

test('缺失或退役的素材报错，实体允许补名，占位图标仅提醒', () => {
  const warnings: string[] = [];
  assert.deepEqual(parseInlineText('{status:214152}', getAsset, msg => warnings.push(msg)), [
    { type: 'status', key: '214152' },
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /buff:214152/);
  assert.throws(() => parseInlineText('{job:dnc}', () => ({ status: 'retired', name: '舞者' })), /已退役/);
  const unnamed = () => ({ status: 'active', name: '\u200b' });
  assert.throws(() => parseInlineText('{entity:foo}', unnamed), /缺少名称/);
  assert.deepEqual(parseInlineText('{entity:foo name="甲"}', unnamed), [{ type: 'entity', key: 'foo', name: '甲' }]);
  assert.throws(() => parseInlineText('{status:a--b}', unnamed), /素材键/);
});

test('审核可收集同一文字节点的多处问题，保留合法标记且不吞掉素材查询异常', () => {
  const text = '}{job:tank}{job:dnc}{status:missing-key}{dot:0}{role:';
  const errors: string[] = [];
  const collect = (error: InlineSyntaxError) => errors.push(error.marker);
  assert.deepEqual(parseInlineText(text, getAsset, undefined, collect), [
    { type: 'literal', value: '}' },
    { type: 'literal', value: '{job:tank}' },
    { type: 'job', key: 'dnc' },
    { type: 'literal', value: '{status:missing-key}' },
    { type: 'dot', amount: '0' },
    { type: 'literal', value: '{role:' },
  ]);
  assert.deepEqual(errors, ['}', '{job:tank}', '{status:missing-key}', '{role:']);
  assert.throws(() => parse(text), /右花括号未配对/);
  const unavailable = () => { throw new Error('索引不可用'); };
  assert.throws(() => parseInlineText('{job:dnc}', unavailable, undefined, collect), /索引不可用/);
});
