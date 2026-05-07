const { CookieCollector } = require('../collectors/cookie-collector');
const { HttpCollector } = require('../collectors/http-collector');
const { WindowCollector } = require('../collectors/window-collector');

class PageController {
  constructor(browser) {
    this._browser = browser;
    this._page = null;
    this._context = null;
    this.cookies = null;
    this.http = null;
    this.window = null;
  }

  async createPage(options = {}) {
    const context = await this._browser.newContext({
      userAgent: options.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      viewport: options.viewport || { width: 1920, height: 1080 },
      locale: options.locale || 'zh-CN',
      timezoneId: options.timezoneId || 'Asia/Shanghai',
      ignoreHTTPSErrors: options.ignoreHTTPSErrors || false,
    });

    const page = await context.newPage();

    if (options.httpFilter) {
      await page.route('**/*', (route) => {
        const url = route.request().url();
        if (options.httpFilter(url)) {
          route.abort();
        } else {
          route.continue();
        }
      });
    }

    if (options.extraHeaders) {
      await page.setExtraHTTPHeaders(options.extraHeaders);
    }

    if (options.timeout) {
      page.setDefaultTimeout(options.timeout);
      page.setDefaultNavigationTimeout(options.timeout);
    }

    this._context = context;
    this._page = page;

    this.cookies = new CookieCollector(context);
    this.http = new HttpCollector();
    this.window = new WindowCollector(page);

    this.http.enable(page, () => true);

    return this._page;
  }

  getPage() {
    return this._page;
  }

  getContext() {
    return this._context;
  }

  async navigate(url, options = {}) {
    if (!this._page) throw new Error('页面未创建，请先调用 createPage()');
    return this._page.goto(url, {
      waitUntil: options.waitUntil || 'networkidle',
      timeout: options.timeout || 60000,
      ...options,
    });
  }

  async close() {
    if (this.http) this.http.disable();
    if (this._page && !this._page.isClosed()) {
      await this._page.close();
    }
    if (this._context) {
      await this._context.close();
    }
  }

  _makeEarlyLogger() {
    const log = (level, msg, data) => {
      const entry = { level, timestamp: new Date().toISOString(), message: msg };
      if (data !== undefined) entry.data = data;
      const line = JSON.stringify(entry);
      if (level === 'ERROR') console.error(line);
      else if (level === 'WARN') console.warn(line);
      else console.log(line);
    };
    return {
      info: (msg, data) => log('INFO', msg, data),
      warn: (msg, data) => log('WARN', msg, data),
      error: (msg, data) => log('ERROR', msg, data),
      debug: (msg, data) => log('DEBUG', msg, data),
    };
  }
}

module.exports = { PageController };
