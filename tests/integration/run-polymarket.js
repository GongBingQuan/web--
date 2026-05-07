const { ScraperEngine } = require('../../src/core/scraper-engine');
const path = require('path');

async function main() {
  console.log('=== Polymarket 集成测试 ===');
  console.log('启动浏览器...');

  const engine = new ScraperEngine({
    headless: true,
    proxy: 'http://127.0.0.1:7890',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-web-security',
      '--disable-features=IsolateOrigins,site-per-process',
      '--allow-running-insecure-content',
    ],
  });

  try {
    await engine.launch();
    console.log('浏览器已启动');

    const scriptPath = path.resolve(__dirname, '../../src/scripts/polymarket.js');
    console.log(`运行脚本: ${scriptPath}`);
    console.log(`目标URL: https://polymarket.com/zh/sports/soccer/games`);

    const result = await engine.runScript(scriptPath, {
      url: 'https://polymarket.com/zh/sports/soccer/games',
      waitUntil: 'load',
      timeout: 60000,
      viewport: { width: 1280, height: 720 },
    });

    console.log('\n=== 测试结果 ===');
    console.log(`TraceID: ${result.traceId}`);
    console.log(`URL: ${result.url}`);
    console.log(`API 请求数: ${result.httpRequests.length}`);

    if (result.result) {
      console.log(`页面标题: ${result.result.title}`);
      console.log(`Next.js BuildID: ${result.result.nextBuildId}`);
      console.log(`API 请求: ${result.result.apiCount}`);
      console.log(`Gamma API 请求: ${result.result.gammaCount}`);
      console.log(`Cookie 数: ${result.result.cookieCount}`);
      console.log(`域名: ${result.result.domains?.join(', ')}`);
    }

    const gammaReqs = result.httpRequests.filter(r => r.url.includes('gamma-api'));
    console.log(`\nGamma API 请求详情:`);
    for (const r of gammaReqs) {
      console.log(`  ${r.method} ${r.url.substring(0, 120)}`);
      const body = r.response?.body || '';
      if (body) {
        console.log(`  响应长度: ${body.length} 字符`);
        console.log(`  预览: ${body.substring(0, 200)}`);
        const hasEvents = body.includes('"events"') || body.includes('"markets"') || body.includes('"title"');
        console.log(`  包含赛事数据: ${hasEvents}`);
      }
    }

    const capturedKeys = Object.keys(result.manualCaptures);
    console.log(`\n手动捕获数据:`);
    for (const key of capturedKeys) {
      console.log(`  ${key}: ${JSON.stringify(result.manualCaptures[key]).substring(0, 200)}`);
    }

    console.log('\n=== 测试完成 ===');
    process.exit(0);
  } catch (err) {
    console.error('测试失败:', err.message);
    console.error(err.stack);
    process.exit(1);
  } finally {
    await engine.close();
  }
}

main();
