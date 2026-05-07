const fs = require('fs');
const path = require('path');
const { ScriptRunner } = require('./script-runner');
const { BrowserManager } = require('./browser-manager');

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

    this._running = false;
    this._reporter = this._createDefaultReporter();
    this._externalConfig = this._loadExternalConfig();
    this._scriptChangeCallbacks = [];

    this._browserManager = new BrowserManager();
    this._browserManager.onChange((scriptName, state) => {
      for (const cb of this._scriptChangeCallbacks) {
        try { cb(scriptName, { ...state }); } catch {}
      }
    });
  }

  setReporter(reporter) {
    this._reporter = reporter;
  }

  onScriptChange(callback) {
    this._scriptChangeCallbacks.push(callback);
  }

  _getScriptBrowserState(scriptName) {
    return this._browserManager.getState(scriptName);
  }

  _loadExternalConfig() {
    const configPath = path.join(this._options.scriptsDir, 'scripts.config.json');
    if (!fs.existsSync(configPath)) return {};
    try {
      return JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    } catch {
      return {};
    }
  }

  _loadScriptConfig(scriptPath) {
    try {
      delete require.cache[require.resolve(scriptPath)];
      const mod = require(scriptPath);
      return (mod && mod.config) ? mod.config : {};
    } catch {
      return {};
    }
  }

  _resolveJobConfig(scriptName, runtimeOptions = {}) {
    const scriptPath = path.resolve(this._options.scriptsDir, scriptName);
    const scriptConfig = this._loadScriptConfig(scriptPath);
    const external = this._externalConfig[scriptName] || {};

    const merged = {
      ...scriptConfig,
      ...external,
      ...runtimeOptions,
    };

    if (runtimeOptions.viewport) {
      merged.viewport = runtimeOptions.viewport;
    } else if (external.width || external.height) {
      merged.viewport = {
        width: external.width || merged.width || merged.viewport?.width || 1280,
        height: external.height || merged.height || merged.viewport?.height || 800,
      };
    } else {
      merged.viewport = merged.viewport || {
        width: merged.width || 1280,
        height: merged.height || 800,
      };
    }

    if (runtimeOptions.proxy) {
      merged.proxy = runtimeOptions.proxy;
    } else if (external.proxy) {
      merged.proxy = external.proxy;
    }

    if (runtimeOptions.url !== undefined) {
      merged.url = runtimeOptions.url;
    } else if (external.url) {
      merged.url = external.url;
    }

    merged.enabled = external.enabled !== undefined ? external.enabled : (scriptConfig.enabled !== false);

    return merged;
  }

  async start() {
    this._running = true;

    this._reporter.system(`脚本目录: ${this._options.scriptsDir}`);
    this._reporter.system(`默认模式: ${this._options.headless ? '无头' : '有头 (浏览器窗口可见)'}\n`);

    const scriptList = this._listScripts();
    this._printScriptList(scriptList);
  }

  _buildLaunchOptions(proxy) {
    const launchOptions = {
      headless: this._options.headless,
      args: [...this._options.args],
    };

    const finalProxy = proxy || this._options.proxy;
    if (finalProxy) {
      launchOptions.args.push('--proxy-server=' + finalProxy);
    }

    return launchOptions;
  }

  async runScript(scriptName, options = {}) {
    const scriptPath = path.resolve(this._options.scriptsDir, scriptName);
    if (!fs.existsSync(scriptPath)) {
      this._reporter.error(`脚本不存在: ${scriptName}`);
      return null;
    }

    const cfg = this._resolveJobConfig(scriptName, options);
    const label = path.basename(scriptName, '.js');
    const targetUrl = cfg.url || undefined;
    const proxy = cfg.proxy || null;
    const viewport = cfg.viewport || { width: 1280, height: 800 };
    const waitUntil = cfg.waitUntil || 'networkidle';

    const existingPc = this._browserManager.getPageController(scriptName);
    const alreadyOnTarget = existingPc && targetUrl && existingPc.getPage().url() === targetUrl;

    let pageController;
    if (alreadyOnTarget) {
      pageController = existingPc;
      this._reporter.system(`[${label}] 页面已在目标URL，无需重新打开`);
      this._browserManager.setState(scriptName, { status: 'running', error: null });
    } else {
      const MAX_RETRIES = 3;
      let lastError = null;

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
          if (attempt > 1) {
            await this._browserManager.closeEntry(scriptName);
          }

          const { browser, isNew } = await this._browserManager.create(scriptName, this._buildLaunchOptions(proxy));

          if (isNew) {
            pageController = await this._browserManager.createPage(scriptName, {
              httpFilter: options.blockFilter || null,
              extraHeaders: options.extraHeaders || null,
              timeout: cfg.timeout || 60000,
              userAgent: options.userAgent,
              viewport,
            });

            const version = await browser.version();
            this._reporter.system(`[${label}] 浏览器已启动 (Chromium ${version})${proxy ? ` 代理: ${proxy}` : ''}`);

            const http = pageController.http;
            http.onLiveRequest((req) => {
              this._reporter.request(label, req);
            });
            http.onLiveResponse(({ request: req, response: res }) => {
              this._reporter.response(label, req, res);
            });
            http.onLiveRequestFailed(({ request: req, errorText }) => {
              this._reporter.requestFailed(label, req, errorText);
            });
          } else {
            pageController = this._browserManager.getPageController(scriptName);
            this._reporter.system(`[${label}] 复用已有浏览器，正在重新执行脚本`);
            this._browserManager.setState(scriptName, { status: 'running', error: null });
          }

          this._browserManager.setState(scriptName, { status: 'running' });

          if (targetUrl) {
            const currentUrl = pageController.getPage().url();
            if (currentUrl !== targetUrl) {
              this._reporter.system(`[${label}] 正在导航到: ${targetUrl}`);
              await this._browserManager.navigate(scriptName, targetUrl, {
                waitUntil,
                timeout: cfg.timeout || 60000,
              });
            }

            const navigatedUrl = pageController.getPage().url();
            if (navigatedUrl === targetUrl) {
              this._reporter.system(`[${label}] 页面已就绪: ${navigatedUrl}`);
              lastError = null;
              break;
            } else {
              lastError = new Error(`URL不匹配: 期望 ${targetUrl}, 实际 ${navigatedUrl}`);
              this._reporter.warn(`[${label}] ${lastError.message}, 第${attempt}次重试...`);
            }
          } else {
            lastError = null;
            break;
          }
        } catch (err) {
          lastError = err;
          if (attempt < MAX_RETRIES) {
            await this._browserManager.closeEntry(scriptName);
            this._reporter.warn(`[${label}] 页面创建/导航失败: ${err.message}, 第${attempt}次重试...`);
          }
        }
      }

      if (lastError) {
        const errMsg = `页面URL验证失败(已重试${MAX_RETRIES}次): ${lastError.message}`;
        this._reporter.error(`[${label}] ${errMsg}`);
        this._browserManager.setState(scriptName, { status: 'error', error: errMsg });
        await this._browserManager.closeEntry(scriptName);
        return { success: false, error: errMsg, script: scriptName };
      }
    }

    try {

      const runner = new ScriptRunner(pageController);
      const result = await runner.executeScript(scriptPath, {
        ...options,
        url: targetUrl,
        viewport,
      });

      this._browserManager.setState(scriptName, {
        status: result && result.success !== false ? 'completed' : 'error',
        error: result && result.success === false ? (result.error || '执行出错') : null,
      });

      this._reporter.success(`[${label}] 脚本执行完成，浏览器保持打开，继续实时监听`);

      if (!options.keepAlive) {
        await this._browserManager.closeEntry(scriptName);
      }

      return result;
    } catch (err) {
      this._reporter.error(`[${label}] 执行失败: ${err.message}`);
      this._browserManager.setState(scriptName, {
        status: 'error',
        error: err.message,
      });
      await this._browserManager.closeEntry(scriptName);
      return { success: false, error: err.message, script: scriptName };
    }
  }

  async runAll(options = {}) {
    const scripts = this._listScripts();
    if (scripts.length === 0) {
      this._reporter.error('脚本目录为空');
      return [];
    }

    const activeScripts = [];
    for (const name of scripts) {
      const cfg = this._resolveJobConfig(name, options);
      if (cfg.enabled) {
        activeScripts.push(name);
      } else {
        this._reporter.system(`  - ${name} (已禁用)`);
      }
    }

    const label = options.url ? `全部脚本 → ${options.url}` : `全部脚本 (${activeScripts.length}个)`;
    this._reporter.system(`\n启动 ${activeScripts.length} 个脚本，每个独立浏览器窗口\n`);

    const startTime = Date.now();
    const promises = [];

    for (const scriptName of activeScripts) {
      const runOpts = {};
      if (options.url) runOpts.url = options.url;
      runOpts.keepAlive = true;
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

  async stopScript(scriptName) {
    const state = this._browserManager.getState(scriptName);
    if (state.status === 'idle' && !state.browserOpen) {
      this._reporter.system(`[${scriptName}] 未运行，无需停止`);
      return { success: false, error: '脚本未在运行' };
    }

    const label = path.basename(scriptName, '.js');
    await this._browserManager.closeEntry(scriptName);
    this._reporter.system(`[${label}] 浏览器已关闭`);

    return { success: true, script: scriptName };
  }

  getScriptStates() {
    const states = {};
    const scripts = this._listScripts();
    for (const name of scripts) {
      const cfg = this._resolveJobConfig(name);
      const browserState = this._browserManager.getState(name);
      states[name] = {
        enabled: cfg.enabled !== false,
        name: cfg.name || path.basename(name, '.js'),
        proxy: cfg.proxy || null,
        url: cfg.url || '-',
        ...browserState,
      };
    }
    return states;
  }

  stop() {
    this._running = false;
    const count = this._browserManager.browserCount;

    this._browserManager.closeAll();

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
      warn: (msg) => console.warn(`  ⚠ ${msg}`),
      error: (msg) => console.error(`  ✗ ${msg}`),
    };
  }
}

module.exports = { ScraperServer };
