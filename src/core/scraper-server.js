const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { PageController } = require('./page-controller');
const { ScriptRunner } = require('./script-runner');

class ScraperServer {
  constructor(options = {}) {
    this._options = {
      headless: options.headless !== undefined ? options.headless : false,
      scriptsDir: options.scriptsDir || path.resolve(__dirname, '../scripts'),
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

    this._browsers = [];
    this._running = false;
    this._reporter = this._createDefaultReporter();
  }

  setReporter(reporter) {
    this._reporter = reporter;
  }

  async start() {
    this._running = true;

    this._reporter.system(`脚本目录: ${this._options.scriptsDir}`);
    this._reporter.system(`默认模式: ${this._options.headless ? '无头' : '有头 (浏览器窗口可见)'}\n`);

    const scriptList = this._listScripts();
    this._printScriptList(scriptList);
  }

  async _launchBrowser(proxy) {
    const launchOptions = {
      headless: this._options.headless,
      args: [...this._options.args],
    };

    const finalProxy = proxy || this._options.proxy;
    if (finalProxy) {
      launchOptions.args.push('--proxy-server=' + finalProxy);
    }

    const browser = await chromium.launch(launchOptions);
    this._browsers.push(browser);
    return browser;
  }

  async runScript(scriptName, options = {}) {
    const scriptPath = path.resolve(this._options.scriptsDir, scriptName);
    if (!fs.existsSync(scriptPath)) {
      this._reporter.error(`脚本不存在: ${scriptName}`);
      return null;
    }

    const label = path.basename(scriptName, '.js');

    let scriptConfigUrl = '';
    let scriptProxy = null;
    let scriptWaitUntil = null;
    try {
      delete require.cache[require.resolve(scriptPath)];
      const mod = require(scriptPath);
      if (mod && mod.config) {
        if (mod.config.url) scriptConfigUrl = mod.config.url;
        if (mod.config.proxy) scriptProxy = mod.config.proxy;
        if (mod.config.waitUntil) scriptWaitUntil = mod.config.waitUntil;
      }
    } catch {}

    const targetUrl = options.url || scriptConfigUrl || undefined;
    const proxy = options.proxy || scriptProxy;
    const waitUntil = options.waitUntil || scriptWaitUntil || 'networkidle';

    const browser = await this._launchBrowser(proxy);
    const pageController = new PageController(browser);

    try {
      await pageController.createPage({
        httpFilter: options.blockFilter || null,
        extraHeaders: options.extraHeaders || null,
        timeout: options.timeout || 60000,
        userAgent: options.userAgent,
        viewport: options.viewport || { width: 1280, height: 800 },
      });

      const page = pageController.getPage();
      const http = pageController.http;
      const version = await browser.version();

      this._reporter.system(`[${label}] 浏览器已启动 (Chromium ${version})${proxy ? ` 代理: ${proxy}` : ''}`);

      http.onLiveRequest((req) => {
        this._reporter.request(label, req);
      });
      http.onLiveResponse(({ request: req, response: res }) => {
        this._reporter.response(label, req, res);
      });
      http.onLiveRequestFailed(({ request: req, errorText }) => {
        this._reporter.requestFailed(label, req, errorText);
      });

      if (targetUrl) {
        const httpFilter = options.httpFilter || null;
        if (httpFilter) http.enable(page, httpFilter);

        this._reporter.system(`[${label}] 正在导航到: ${targetUrl}`);

        await pageController.navigate(targetUrl, {
          waitUntil,
          timeout: options.timeout || 60000,
        });

        this._reporter.system(`[${label}] 页面加载完成: ${page.url()}`);
      }

      const runner = new ScriptRunner(pageController);
      const result = await runner.executeScript(scriptPath, {
        ...options,
        url: targetUrl,
      });

      this._reporter.success(`[${label}] 脚本执行完成，浏览器保持打开，继续实时监听`);

      if (!options.keepAlive) {
        await pageController.close();
        await browser.close();
        this._browsers = this._browsers.filter(b => b !== browser);
      }

      return result;
    } catch (err) {
      this._reporter.error(`[${label}] 执行失败: ${err.message}`);
      try { await pageController.close(); } catch {}
      try { await browser.close(); } catch {}
      this._browsers = this._browsers.filter(b => b !== browser);
      return { success: false, error: err.message, script: scriptName };
    }
  }

  async runAll(options = {}) {
    const scripts = this._listScripts();
    if (scripts.length === 0) {
      this._reporter.error('脚本目录为空');
      return [];
    }

    let externalConfig = {};
    const configPath = path.join(this._options.scriptsDir, 'scripts.config.json');
    if (fs.existsSync(configPath)) {
      try {
        externalConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      } catch {}
    }

    const activeScripts = [];
    for (const name of scripts) {
      const scriptPath = path.resolve(this._options.scriptsDir, name);
      let enabled = true;
      try {
        delete require.cache[require.resolve(scriptPath)];
        const mod = require(scriptPath);
        const scriptConfig = mod && mod.config ? mod.config : {};
        const external = externalConfig[name] || {};
        enabled = external.enabled !== undefined ? external.enabled : (scriptConfig.enabled !== false);
      } catch {
        enabled = false;
      }
      if (enabled) {
        activeScripts.push(name);
      } else {
        this._reporter.system(`  - ${name} (已禁用)`);
      }
    }

    const url = options.url || '';
    const label = url ? `全部脚本 → ${url}` : `全部脚本 (${activeScripts.length}个)`;
    this._reporter.system(`\n启动 ${activeScripts.length} 个脚本，每个独立浏览器窗口\n`);

    const startTime = Date.now();
    const promises = [];

    for (const scriptName of activeScripts) {
      const runOpts = {};
      if (url) runOpts.url = url;
      runOpts.keepAlive = true;

      // 脚本级别代理
      const external = externalConfig[scriptName] || {};
      if (external.proxy) runOpts.proxy = external.proxy;

      promises.push(this.runScript(scriptName, runOpts));
    }

    const results = await Promise.allSettled(promises);
    const resolved = results.map(r => r.status === 'fulfilled' ? r.value : { success: false, error: r.reason?.message || '未知错误' });

    const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
    const success = resolved.filter(r => r && r.success !== false).length;
    const failed = resolved.filter(r => !r || r.success === false).length;

    this._reporter.system(`\n全量抓取完成: 成功 ${success} | 失败 ${failed} | 耗时 ${totalTime}s\n`);

    return resolved;
  }

  async reloadScript(scriptName) {
    const scriptPath = path.resolve(this._options.scriptsDir, scriptName);
    delete require.cache[require.resolve(scriptPath)];
    this._reporter.system(`已热重载: ${scriptName}`);
  }

  stop() {
    this._running = false;
    const count = this._browsers.length;
    for (const browser of this._browsers) {
      browser.close().catch(() => {});
    }
    this._browsers = [];
    this._reporter.system(`已关闭 ${count} 个浏览器`);
  }

  listScripts() {
    return this._listScripts();
  }

  _listScripts() {
    const dir = this._options.scriptsDir;
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter(f => f.endsWith('.js'))
      .sort();
  }

  _printScriptList(scripts) {
    if (scripts.length === 0) {
      this._reporter.system('  (脚本目录为空)');
      return;
    }
    this._reporter.system('可用脚本:');
    scripts.forEach((name, i) => {
      this._reporter.system(`  [${i + 1}] ${name}`);
    });
  }

  _createDefaultReporter() {
    return {
      system: (msg) => console.log(`  ${msg}`),
      request: (label, req) => {
        console.log('');
        console.log(`  ▶ [${label}] ${req.method} ${req.url}`);
        console.log(`    类型: ${req.resourceType} | 请求头: ${Object.keys(req.headers).length}个`);
      },
      response: (label, req, res) => {
        const bodyPreview = res.body
          ? (res.body.length > 200 ? res.body.substring(0, 200) + '...' : res.body)
          : '(无响应体)';
        console.log(`  ◀ [${label}] ${res.status} ${req.url}`);
        console.log(`    响应体: ${bodyPreview}`);
      },
      requestFailed: (label, req, errorText) => {
        console.log(`  ✗ [${label}] 失败: ${req.url} - ${errorText}`);
      },
      success: (msg) => console.log(`  ✓ ${msg}`),
      error: (msg) => console.error(`  ✗ ${msg}`),
    };
  }
}

module.exports = { ScraperServer };
