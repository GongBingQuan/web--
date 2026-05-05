const path = require('path');
const { createWriter } = require('./data-writer');

class ScriptRunner {
  constructor(pageController) {
    this._pageController = pageController;
    this._manualCaptures = {};
  }

  async executeScript(scriptPath, scriptOptions = {}) {
    const absolutePath = path.resolve(scriptPath);

    let scriptExports;
    try {
      delete require.cache[require.resolve(absolutePath)];
      scriptExports = require(absolutePath);
    } catch (err) {
      throw new Error(`加载脚本失败 ${absolutePath}: ${err.message}`);
    }

    let executeFn;
    let config = {};
    let onRequestHook = null;
    let onResponseHook = null;

    if (typeof scriptExports === 'function') {
      executeFn = scriptExports;
    } else if (scriptExports && typeof scriptExports.execute === 'function') {
      executeFn = scriptExports.execute;
      config = scriptExports.config || {};
      onRequestHook = typeof scriptExports.onRequest === 'function' ? scriptExports.onRequest : null;
      onResponseHook = typeof scriptExports.onResponse === 'function' ? scriptExports.onResponse : null;
    } else {
      throw new Error(`脚本格式错误: ${absolutePath} 需要导出函数或 { execute, config }`);
    }

    const cleanOptions = {};
    for (const [k, v] of Object.entries(scriptOptions)) {
      if (v !== undefined && v !== null && v !== '') cleanOptions[k] = v;
    }
    config = { ...config, ...cleanOptions };

    const page = this._pageController.getPage();
    const http = this._pageController.http;
    const cookies = this._pageController.cookies;
    const windowCollector = this._pageController.window;

    const DEFAULT_WINDOW_VARS = [
      'document.title',
      'document.URL',
      'document.referrer',
      'document.characterSet',
      'location.href',
      'location.hostname',
      'location.pathname',
      'location.search',
      'navigator.userAgent',
      'navigator.language',
      'navigator.platform',
      'navigator.cookieEnabled',
      'navigator.onLine',
      'screen.width',
      'screen.height',
      'localStorage.length',
      'sessionStorage.length',
    ];

    const httpFilter = config.httpFilter || null;
    let windowVars = [];
    if (config.windowVars === undefined) {
      windowVars = DEFAULT_WINDOW_VARS;
    } else if (Array.isArray(config.windowVars)) {
      windowVars = config.windowVars;
    }
    const collectCookies = config.collectCookies !== false;

    if (httpFilter) {
      http.enable(page, httpFilter);
    } else {
      http.enable(page, () => true);
    }

    if (collectCookies) {
      cookies.enable();
    }

    windowCollector.watch(windowVars);

    if (onRequestHook) {
      http.onLiveRequest((req) => {
        onRequestHook(context, req);
      });
    }

    if (onResponseHook) {
      http.onLiveResponse(({ request: req, response: res }) => {
        onResponseHook(context, req, res);
      });
    }

    const capture = (key, value) => {
      this._manualCaptures[key] = value;
    };

    const scriptName = path.basename(scriptPath, '.js');
    const writer = createWriter({ scriptName });

    const context = {
      page,
      cookies,
      http,
      window: windowCollector,
      capture,
      writer,
      logger: this._createLogger(),
      browser: this._pageController._browser,
    };

    let executeResult;
    try {
      executeResult = await executeFn(context);
    } catch (err) {
      throw new Error(`脚本执行失败: ${err.message}\n${err.stack}`);
    }

    let windowVarsResult = {};
    if (windowVars.length > 0) {
      windowVarsResult = await windowCollector.pull();
    }

    let cookiesResult = [];
    if (collectCookies) {
      cookiesResult = await cookies.pull();
    }

    return {
      success: true,
      script: path.basename(scriptPath),
      url: config.url || '',
      result: executeResult || null,
      manualCaptures: this._manualCaptures,
      windowVars: windowVarsResult,
      httpRequests: http.getAll(),
      cookies: cookiesResult,
      dataDir: path.resolve('data'),
      timestamp: Date.now(),
    };
  }

  _createLogger() {
    return {
      info: (msg, data) => console.log(`[INFO] ${msg}`, data ? JSON.stringify(data, null, 2) : ''),
      warn: (msg, data) => console.warn(`[WARN] ${msg}`, data ? JSON.stringify(data, null, 2) : ''),
      error: (msg, data) => console.error(`[ERROR] ${msg}`, data ? JSON.stringify(data, null, 2) : ''),
      debug: (msg, data) => {
        if (process.env.DEBUG) {
          console.log(`[DEBUG] ${msg}`, data ? JSON.stringify(data, null, 2) : '');
        }
      },
    };
  }
}

module.exports = { ScriptRunner };
