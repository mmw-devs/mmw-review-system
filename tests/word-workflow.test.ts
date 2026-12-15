import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const workflow = readFileSync('.github/workflows/branch-policy.yml', 'utf8').replaceAll('\r\n','\n');
const feedback = workflow.split('\n  word-feedback:\n')[1]!;
const script = feedback.split('          script: |\n')[1]!.split(/\n(?= {0,10}\S)/u)[0]!;
const pr = { number:7, head:{ sha:'a'.repeat(40) }, base:{ sha:'b'.repeat(40), ref:'lane/content' },
  state:'open', body:'## 攻略信息\n副本名称：示例' };
const marker = '<!-- mmw-word-conversion -->';
const success = { ACTIVE:'true', RESULT:'success', STATUS:'0', COUNTS:'101,273,3,0,51', REPEATS:'26,34|45,46|51,59' };

async function simulate(env: Partial<typeof success> = {}, old = false, live = pr) {
  const messages: {body:string; comment_id?:number; issue_number?:number}[] = [];
  const comments = [{ id:2, user:{ login:'author' }, body:marker }];
  if (old) comments.push({ id:3, user:{ login:'github-actions[bot]' }, body:marker + '\n旧版' });
  const github = {
    paginate:async () => comments,
    rest:{
      pulls:{ get:async () => ({ data:live }) },
      issues:{ listComments:() => {}, updateComment:messages.push.bind(messages), createComment:messages.push.bind(messages) },
    },
  };
  const context = { repo:{ owner:'test', repo:'demo' }, payload:{ pull_request:pr },
    serverUrl:'https://github.com', runId:123 };
  // 直接执行工作流中的评论脚本，隔离真实环境变量和网络。
  await runInNewContext('(async () => {\n' + script + '\n})()', { github, context, process:{ env:{ ...success, ...env } } });
  return messages;
}

test('转换任务只读可信版本，写评论的任务不接触投稿文件', () => {
  const conversion = workflow.split('\n  word-conversion:\n')[1]!.split('\n  word-feedback:\n')[0]!;
  assert.match(conversion, /needs\.branch-policy\.outputs\.content == 'true'/);
  assert.match(conversion, /ref: \$\{\{ github\.workflow_sha \}\}/);
  assert.match(conversion, /contents: read\s+pull-requests: read/);
  assert.doesNotMatch(conversion, /: write|secrets\.|pull_request\.head\.ref/);
  assert.match(feedback, /pull-requests: write/);
  assert.doesNotMatch(feedback, /checkout|download-artifact|secrets\./);
});

test('只更新机器人自己的反馈，列出重复图号并指向对应的运行记录', async () => {
  const created = await simulate();
  assert.equal(created.length,1);
  assert.equal(created[0]!.issue_number,7);
  assert.match(created[0]!.body,/第 26、34 图[\s\S]+第 45、46 图[\s\S]+第 51、59 图/);
  assert.match(created[0]!.body,/https:\/\/github\.com\/test\/demo\/actions\/runs\/123/);
  const updated = await simulate({ STATUS:'2' },true);
  assert.equal(updated[0]!.comment_id,3);
  assert.match(updated[0]!.body,/外观差异/);
});

test('投稿内容、提交、目标版本或 PR 状态发生变化时不覆盖新版本反馈', async () => {
  for (const live of [{ ...pr, body:'edited' }, { ...pr, head:{ sha:'other' } },
    { ...pr, base:{ ...pr.base, sha:'other' } }, { ...pr, state:'closed' }]) {
    assert.deepEqual(await simulate({}, true, live), []);
  }
});

test('非 Word 投稿不新建评论，撤去全部 Word 变更后标记旧结果已失效', async () => {
  assert.deepEqual(await simulate({ ACTIVE:'false' }),[]);
  const [reply] = await simulate({ ACTIVE:'false' },true);
  assert.equal(reply!.comment_id,3);
  assert.match(reply!.body,/不再适用/);
  assert.doesNotMatch(reply!.body,/下载候选包/);
});

test('转换失败和统计无效时避免误报成功，不将原始错误或投稿内容带入评论', async () => {
  for (const env of [{ RESULT:'failure' }, { COUNTS:'@all' }, { STATUS:'1' }]) {
    const [reply] = await simulate(env,true);
    assert.match(reply!.body,/转换未完成/);
    assert.doesNotMatch(reply!.body,/@all|已生成|下载候选包/);
  }
  const [reply] = await simulate({ REPEATS:'@all' });
  assert.doesNotMatch(reply!.body,/@all/);
});
