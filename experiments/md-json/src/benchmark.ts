import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertMarkdown } from './convert.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const results = [];
for (const paragraphs of [100, 1000, 5000]) {
  const parts = ['# 合成性能稿件', '', '## 机制：连续攻击 {#attack}', '', '### 解法：依次处理 {#resolve}', ''];
  for (let index = 0; index < paragraphs; index++) {
    parts.push(`第 ${index + 1} 段：**坦克**接住攻击，其他成员保持*分散*。\`提示\`内容必须保留顺序。`, '');
    if (index % 50 === 0) parts.push('![合成图](assets/diagram.png)', '');
    if (index % 100 === 0) parts.push('| 职能 | 行动 |', '| --- | --- |', '| 坦克 | 引导 |', '| 治疗 | 恢复 |', '');
  }
  const markdown = parts.join('\n');
  const spec = { dutyId: 'benchmark', unitId: 'p1', kind: 'phase' as const };
  convertMarkdown(markdown, spec);
  const samplesMs = [];
  let outputBytes = 0;
  for (let index = 0; index < 5; index++) {
    const start = performance.now();
    const unit = convertMarkdown(markdown, spec);
    outputBytes = Buffer.byteLength(JSON.stringify(unit));
    samplesMs.push(performance.now() - start);
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const row = { paragraphs, inputBytes: Buffer.byteLength(markdown), outputBytes, medianMs: sorted[2]!, maximumMs: sorted[4]!, samplesMs, processPeakRssMiB: process.resourceUsage().maxRSS / 1024 };
  results.push(row);
  console.log(`${paragraphs} 段 / ${(row.inputBytes / 1024).toFixed(1)} KiB：转换与 JSON 序列化中位数 ${row.medianMs.toFixed(1)} ms，进程累计峰值 ${row.processPeakRssMiB.toFixed(1)} MiB`);
}
await mkdir(path.join(root, 'dist'), { recursive: true });
await writeFile(path.join(root, 'dist', 'benchmark.json'), `${JSON.stringify({
  format: 'md-json-experiment-benchmark/1',
  environment: { node: process.version, platform: process.platform, architecture: process.arch },
  measurement: '同一进程，预热一次后测量五次解析、业务映射、Schema 校验与 JSON 序列化；不含安装、启动、文件与图片 IO、打包、排队和上传；内存为进程累计峰值',
  results,
}, null, 2)}\n`);
