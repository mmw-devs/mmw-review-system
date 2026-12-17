import { build } from 'esbuild';
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWord } from './build-word.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputRoot = resolve(process.argv[2] ?? join(root, 'dist/portable'));
const folder = join(outputRoot, 'mmw-word-tool');
const app = join(folder, 'app');
if (process.platform !== 'win32' && !process.env.MMW_NODE_EXE) {
  throw new Error('便携版打包目前只支持 Windows x64。');
}

try {
  rmSync(folder, { recursive:true, force:true });
} catch (error) {
  if (error?.code === 'EPERM' || error?.code === 'EBUSY') {
    throw new Error('便携版目录正在被使用，请先关闭已打开的本地工具窗口，再重新运行 npm run build:tool。');
  }
  throw error;
}
mkdirSync(join(app, 'public'), { recursive:true });
await buildWord(join(app, 'word-to-json.cjs'));
await build({
  entryPoints: [join(root, 'src/word-tool/main.ts')],
  outfile: join(app, 'word-tool.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
});
cpSync(join(root, 'src/word-tool/public'), join(app, 'public'), { recursive:true });
const nodeExe = process.env.MMW_NODE_EXE ? resolve(process.env.MMW_NODE_EXE) : process.execPath;
if (!existsSync(nodeExe)) throw new Error('找不到 Node.js 24 可执行文件。');
copyFileSync(nodeExe, join(folder, 'node.exe'));
writeFileSync(join(folder, '启动工具.cmd'), [
  '@echo off',
  'cd /d "%~dp0"',
  '"%~dp0node.exe" "%~dp0app\\word-tool.cjs"',
  'pause',
  '',
].join('\r\n'), 'utf8');
writeFileSync(join(folder, '使用说明.txt'), [
  'MMW 攻略本地转换工具',
  '',
  '1. 保持整个文件夹完整，不要只复制其中某个文件。',
  '2. 双击“启动工具.cmd”，浏览器会自动打开操作页面。',
  '3. 拖入 Word 文件，填写投稿信息，点击“开始转换”。',
  '4. 检查问题并导出内容压缩包，解压后把 content 目录复制到仓库。',
  '5. 保持黑色窗口打开；用完关闭窗口即可。',
  '',
  '所有转换都在本机完成，不需要安装 Node.js。',
  '',
].join('\r\n'), 'utf8');
console.log('已生成便携版目录：' + relative(root, folder));
