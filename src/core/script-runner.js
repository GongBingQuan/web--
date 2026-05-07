const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createWriter } = require('./data-writer');

class ScriptRunner {
  constructor(pageController) {
    this._pageController = pageController;
    this._manualCaptures = {};
  }

  async executeScript(scriptPath, scriptOptions = {}) {
    const absolutePath = path.resolve(scriptPath);
    const traceId = crypto.randomUUID().slice(0, 8);

    const preLoaded = this._preLoaded;
    this._preLoaded = null;

    let scriptExports;
    let onRequestHook = null;
    let onResponseHook = null;
    let config = {};
    let skipHttpSetup = false;

    if (preLoaded) {
      scriptExports = preLoaded.exports;
      onRequestHook = preLoaded.onReq;
      onResponseHook = preLoaded.onRes;
      const cleanOptions = {};
      for (const [k, v] of Object.entries(scriptOptions)) {
        if (v !== undefined && v !== null && v !== '') cleanOptions[k] = v;
      }
      config = { ...preLoaded.config, ...cleanOptions };
      skipHttpSetup = true;
      this._engineParser = preLoaded.engineParser || null;
    } else {
      try {
        delete require.cache[require.resolve(absolutePath)];
        scriptExports = require(absolutePath);
      } catch (err) {
        throw new Error(`加载脚本失败 ${absolutePath}: ${err.message}`);
      }

      if (typeof scriptExports === 'function') {
        config = {};
      } else if (scriptExports && typeof scriptExports.execute === 'function') {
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
      this._engineParser = null;
    }

    let executeFn;
    if (typeof scriptExports === 'function') {
      executeFn = scriptExports;
    } else if (scriptExports && typeof scriptExports.execute === 'function') {
      executeFn = scriptExports.execute;
    } else {
      throw new Error(`脚本格式错误: ${absolutePath} 需要导出函数或 { execute, config }`);
    }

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

    if (!skipHttpSetup) {
      const httpFilter = config.httpFilter || null;
      if (httpFilter) {
        http.enable(page, httpFilter);
      } else {
        http.enable(page, () => true);
      }
    }

    let windowVars = [];
    if (config.windowVars === undefined) {
      windowVars = DEFAULT_WINDOW_VARS;
    } else if (Array.isArray(config.windowVars)) {
      windowVars = config.windowVars;
    }
    const collectCookies = config.collectCookies !== false;

    if (collectCookies) {
      cookies.enable();
    }

    windowCollector.watch(windowVars);

    const scriptName = path.basename(scriptPath, '.js');
    const writer = createWriter({ scriptName });

    const logger = this._createLogger(traceId, writer);

    const capture = (key, value) => {
      this._manualCaptures[key] = value;
    };

    const context = {
      page,
      cookies,
      http,
      window: windowCollector,
      capture,
      writer,
      logger,
      traceId,
      browser: this._pageController._browser,
      engineParser: this._engineParser,
    };

    if (!skipHttpSetup) {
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
    }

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
      traceId,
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

  _createLogger(traceId, writer) {
    const ts = (() => {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    })();
    const logFile = writer ? path.join(writer.summary().logDir, `runtime_${writer.summary().scriptName}_${ts}.log`) : null;
    if (logFile) {
      const dir = path.dirname(logFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    const log = (level, msg, data) => {
      const entry = {
        level,
        traceId,
        timestamp: new Date().toISOString(),
        message: msg,
      };
      if (data !== undefined) entry.data = data;
      const line = JSON.stringify(entry);
      switch (level) {
        case 'ERROR':
          console.error(line);
          break;
        case 'WARN':
          console.warn(line);
          break;
        case 'DEBUG':
          if (process.env.DEBUG) console.log(line);
          break;
        default:
          console.log(line);
      }
      if (logFile) {
        try { fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${line}\n`, 'utf-8'); } catch {}
      }
    };
    return {
      info: (msg, data) => log('INFO', msg, data),
      warn: (msg, data) => log('WARN', msg, data),
      error: (msg, data) => log('ERROR', msg, data),
      debug: (msg, data) => log('DEBUG', msg, data),
    };
  }
}

module.exports = { ScriptRunner };
