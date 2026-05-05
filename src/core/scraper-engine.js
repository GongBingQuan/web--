const { chromium } = require('playwright');
const { PageController } = require('./page-controller');
const { ScriptRunner } = require('./script-runner');
const { BatchScheduler } = require('./batch-scheduler');

class ScraperEngine {
  constructor(options = {}) {
    this._options = {
      headless: options.headless !== undefined ? options.headless : true,
      executablePath: options.executablePath || null,
      proxy: options.proxy || null,
      args: options.args || [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-web-security',
        '--disable-features=IsolateOrigins,site-per-process',
        '--allow-running-insecure-content',
      ],
      ...options,
    };
    this._browser = null;
  }

  async launch() {
    const launchOptions = {
      headless: this._options.headless,
      args: [...this._options.args],
    };

    if (this._options.proxy) {
      launchOptions.args.push('--proxy-server=' + this._options.proxy);
    }

    if (this._options.executablePath) {
      launchOptions.executablePath = this._options.executablePath;
    }

    this._browser = await chromium.launch(launchOptions);
    return this._browser;
  }

  async runScript(scriptPath, scriptOptions = {}) {
    if (!this._browser) {
      await this.launch();
    }

    const pageController = new PageController(this._browser);

    const page = await pageController.createPage({
      httpFilter: scriptOptions.blockFilter || null,
      extraHeaders: scriptOptions.extraHeaders || null,
      timeout: scriptOptions.timeout || 60000,
      userAgent: scriptOptions.userAgent,
      viewport: scriptOptions.viewport,
    });

    const runner = new ScriptRunner(pageController);

    const targetUrl = scriptOptions.url;
    if (targetUrl) {
      await pageController.navigate(targetUrl, {
        waitUntil: scriptOptions.waitUntil || 'networkidle',
        timeout: scriptOptions.timeout || 60000,
      });
    }

    const result = await runner.executeScript(scriptPath, scriptOptions);

    await pageController.close();

    return result;
  }

  async runBatch(jobs, concurrency = 3) {
    if (!this._browser) {
      await this.launch();
    }

    const scheduler = new BatchScheduler(this._browser, {
      blockFilter: this._options.blockFilter,
      timeout: this._options.timeout,
    });

    return scheduler.run(jobs, concurrency);
  }

  async close() {
    if (this._browser) {
      await this._browser.close();
      this._browser = null;
    }
  }
}

module.exports = { ScraperEngine };
