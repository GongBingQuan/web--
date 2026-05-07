const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { exec } = require('child_process');
const { ScraperEngine } = require('./core/scraper-engine');
const { ScraperServer } = require('./core/scraper-server');
const { DashboardServer } = require('./server/dashboard');

async function runFromCli() {
  const args = process.argv.slice(2);

  const serveIndex = args.indexOf('--serve');
  const dashboardIndex = args.indexOf('--dashboard');
  const batchIndex = args.indexOf('--batch');
  const scriptIndex = args.indexOf('--script');
  const urlIndex = args.indexOf('--url');
  const concurrencyIndex = args.indexOf('--concurrency');
  const headlessIndex = args.indexOf('--headed');
  const proxyIndex = args.indexOf('--proxy');
  const portIndex = args.indexOf('--port');
  const widthIndex = args.indexOf('--width');
  const heightIndex = args.indexOf('--height');
  const keepAliveIndex = args.indexOf('--keep-alive');

  const headless = headlessIndex === -1;
  const concurrency = concurrencyIndex !== -1 ? parseInt(args[concurrencyIndex + 1], 10) : 1;
  const url = urlIndex !== -1 ? args[urlIndex + 1] : undefined;
  const proxy = proxyIndex !== -1 ? args[proxyIndex + 1] : undefined;
  const port = portIndex !== -1 ? parseInt(args[portIndex + 1], 10) : 3000;
  const keepAlive = keepAliveIndex !== -1;
  const viewport = {
    width: widthIndex !== -1 ? parseInt(args[widthIndex + 1], 10) : 1280,
    height: heightIndex !== -1 ? parseInt(args[heightIndex + 1], 10) : 800,
  };

  // 仪表盘模式
  if (dashboardIndex !== -1) {
    return runDashboardMode({ url, proxy, port, viewport });
  }

  if (serveIndex !== -1) {
    return runServeMode({ headless: false, url, concurrency, proxy, viewport });
  }

  const engine = new ScraperEngine({ headless, proxy, viewport });

  try {
    if (batchIndex !== -1) {
      const configPath = path.resolve(args[batchIndex + 1]);
      if (!fs.existsSync(configPath)) {
        console.error(`批量配置文件不存在: ${configPath}`);
        process.exit(1);
      }
      const config = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      const jobs = config.jobs || [];
      if (jobs.length === 0) {
        console.error('批量配置中未找到任务 (jobs)');
        process.exit(1);
      }
      console.log(`\n批量抓取启动 - 共 ${jobs.length} 个站点, 并发 ${concurrency}`);
      const batchResult = await engine.runBatch(jobs, concurrency);
      console.log('\n======= 批量报告 =======');
      for (const r of batchResult.results) {
        const icon = r.success ? '✓' : '✗';
        const name = r.label || r.script || 'unknown';
        const detail = r.success
          ? `result.${JSON.stringify(r.result).length}bytes`
          : r.error;
        console.log(`  ${icon} ${name}: ${detail}`);
      }
      console.log(`\n总耗时: ${batchResult.totalTime}`);
      return batchResult;
    }

    if (scriptIndex === -1) {
      console.error('用法:');
      console.error('  dashboard: node src/index.js --dashboard [--port 3000] [--url <URL>] [--width 1920]');
      console.error('  serve:      node src/index.js --serve [--url <URL>] [--proxy <地址>]');
      console.error('  单脚本:     node src/index.js --script <路径> [--url <URL>] [--headed] [--proxy <地址>] [--width 1920] [--height 1080] [--keep-alive]');
      console.error('  批量:       node src/index.js --batch <config.json> [--concurrency 5]');
      console.error('');
      console.error('示例:');
      console.error('  node src/index.js --dashboard --width 1920');
      console.error('  node src/index.js --serve --url https://m407.mos077.com');
      console.error('  node src/index.js --script src/scripts/example.js --url https://example.com');
      console.error('  node src/index.js --script src/scripts/polymarket.js --headed --keep-alive (实时模式)');
      process.exit(1);
    }

    const scriptPath = path.resolve(args[scriptIndex + 1]);
    console.log(`\n启动抓取引擎...`);
    console.log(`  脚本: ${scriptPath}`);
    if (url) console.log(`  URL: ${url}`);
    console.log(`  模式: ${headless ? '无头' : '有头'}\n`);

    const result = await engine.runScript(scriptPath, { url, viewport, keepAlive });

    console.log('\n======= 抓取完成 =======');
    console.log(JSON.stringify(result, null, 2));

    return result;
  } catch (err) {
    console.error('\n======= 抓取失败 =======');
    console.error(err.message);
    process.exit(1);
  } finally {
    await engine.close();
  }
}

// 仪表盘模式
async function runDashboardMode(options = {}) {
  const dashboard = new DashboardServer({
    port: options.port || 3000,
    proxy: options.proxy || null,
  });

  dashboard.start();
  const url = `http://localhost:${options.port || 3000}`;
  console.log(`\n  仪表盘已启动: ${url}`);
  if (options.viewport) console.log(`  窗口: ${options.viewport.width}x${options.viewport.height}`);
  console.log('  在面板中可单独启动/停止每个已配置的脚本\n');

  setTimeout(() => {
    exec(`start ${url}`, (err) => {
      if (err) console.log('  浏览器自动打开失败，请手动访问');
    });
  }, 500);

  process.stdin.resume();
  process.on('SIGINT', () => {
    dashboard.stop();
    process.exit(0);
  });
}

async function runServeMode(options = {}) {
  const server = new ScraperServer({
    headless: options.headless !== undefined ? options.headless : false,
    scriptsDir: path.resolve(__dirname, 'scripts'),
    proxy: options.proxy || null,
  });

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: '',
  });

  console.log('');
  console.log('╔══════════════════════════════════════╗');
  console.log('║       实时抓取服务器                  ║');
  console.log('╚══════════════════════════════════════╝');
  console.log('');

  await server.start();
  const scripts = server.listScripts();

  if (scripts.length === 0) {
    console.log('  脚本目录为空，无任务可执行');
  } else {
    console.log(`  共 ${scripts.length} 个脚本，每个独立浏览器窗口`);
    if (options.url) console.log(`  URL: ${options.url}`);
    if (options.proxy) console.log(`  代理: ${options.proxy}`);
    if (options.viewport) console.log(`  窗口: ${options.viewport.width}x${options.viewport.height}`);
    console.log('');
    console.log('  启动中...\n');

    const results = await server.runAll({
      url: options.url || '',
      keepAlive: true,
    });

    console.log('');
    console.log('  ── 汇总 ──');
    for (const r of results) {
      if (!r) continue;
      const ok = r.success !== false;
      const name = r.script || '?';
      const icon = ok ? '✓' : '✗';
      const detail = ok
        ? `HTTP ${r.httpRequests.length}条 | Cookie ${r.cookies.length}个`
        : r.error;
      console.log(`  ${icon} ${name}: ${detail}`);
    }
    console.log('');
  }

  console.log('  浏览器保持打开，输入 exit 关闭');
  rl.on('line', (line) => {
    if (line.trim().toLowerCase() === 'exit') {
      server.stop();
      rl.close();
      process.exit(0);
    }
  });

  rl.on('close', () => {
    server.stop();
    process.exit(0);
  });
}

async function createScraper(options = {}) {
  const engine = new ScraperEngine(options);
  await engine.launch();
  return engine;
}

module.exports = { ScraperEngine, createScraper, ScraperServer, DashboardServer };

if (require.main === module) {
  runFromCli();
}
