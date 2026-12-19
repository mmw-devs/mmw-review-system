import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { guideStyleContractSchema, styleLockSchema } from '../src/content/style-contract-schema';

const repo = 'repos/mmw-devs/xivstrat-site';
const file = join(__dirname, '../src/content/guide-styles.lock.json');

function github(path: string, ...args: string[]) {
  return execFileSync('gh', ['api', repo + path, ...args], {
    encoding: 'utf8', timeout: 30_000, maxBuffer: 256 * 1024, windowsHide: true,
  }).trim();
}

function readContract(revision: string) {
  if (!/^[0-9a-f]{40}$/u.test(revision)) throw new Error('请指定攻略站的完整提交 SHA。');
  const manifest = github('/contents/contracts/guide-styles.json?ref=' + revision,
    '-H', 'Accept: application/vnd.github.raw+json');
  return guideStyleContractSchema.parse(JSON.parse(manifest));
}

function main([action, ref, ...extra]: string[]) {
  if (extra.length || (action !== 'sync' && action !== 'check') ||
      (action === 'check' && ref !== undefined && ref !== '--latest')) {
    throw new Error('用法：npm run sync:styles [-- <提交 SHA>] 或 npm run check:styles [-- --latest]');
  }
  if (action === 'sync') {
    const revision = ref ?? github('/commits/main', '--jq', '.sha');
    const contract = readContract(revision);
    writeFileSync(file, JSON.stringify({ revision, contract }, null, 2) + '\n');
    console.log(`已同步攻略站 ${revision} 的样式清单。请重新构建 Actions 入口并运行回归测试。`);
    return;
  }
  const lock = styleLockSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const revision = ref === '--latest' ? github('/commits/main', '--jq', '.sha') : lock.revision;
  if (!isDeepStrictEqual(lock.contract, readContract(revision))) {
    throw new Error(`本地清单与攻略站 ${revision} 不一致。请核对兼容性并运行 npm run sync:styles。`);
  }
  console.log(`样式清单与攻略站 ${revision} 一致。`);
}

main(process.argv.slice(2));
