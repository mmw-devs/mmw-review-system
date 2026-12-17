import { startWordTool } from './server';

async function start() {
  const tool = await startWordTool({ openBrowser: process.env.MMW_NO_BROWSER !== '1' });
  console.log('本地转换工具已启动：' + tool.url);
  console.log('保持此窗口打开；按 Ctrl+C 结束工具。');
  let closing = false;
  const stop = () => {
    if (closing) return;
    closing = true;
    void tool.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (require.main === module) {
  start().catch(error => {
    console.error('本地转换工具启动失败，请重新运行。');
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
