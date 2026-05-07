const { chromium } = require('playwright');
const { PageController } = require('./page-controller');

class BrowserManager {
  constructor() {
    this._entries = new Map();
    this._browsers = [];
    this._changeCallbacks = [];
  }

  onChange(callback) {
    this._changeCallbacks.push(callback);
  }

  _notify(scriptName, state) {
    for (const cb of this._changeCallbacks) {
      try { cb(scriptName, { ...state }); } catch {}
    }
  }

  has(scriptName) {
    const entry = this._entries.get(scriptName);
    return entry && entry.browser && entry.browser.isConnected();
  }

  getBrowser(scriptName) {
    const entry = this._entries.get(scriptName);
    return entry && entry.browser && entry.browser.isConnected() ? entry.browser : null;
  }

  getPageController(scriptName) {
    const entry = this._entries.get(scriptName);
    if (!entry || !entry.pageController) return null;
    const page = entry.pageController.getPage();
    return page && !page.isClosed() ? entry.pageController : null;
  }

  async create(scriptName, launchOptions = {}) {
    const existingBrowser = this.getBrowser(scriptName);
    if (existingBrowser) {
      return { browser: existingBrowser, isNew: false };
    }

    await this._closeEntry(scriptName);

    const browser = await chromium.launch(launchOptions);
    const entry = {
      browser,
      pageController: null,
      url: null,
      _state: { status: 'created', browserOpen: true, error: null, startTime: Date.now() },
    };

    this._entries.set(scriptName, entry);
    this._browsers.push(browser);
    this._notify(scriptName, entry._state);

    browser.on('disconnected', () => {
      entry._state.browserOpen = false;
      if (entry._state.status === 'running') {
        entry._state.status = 'error';
        entry._state.error = '浏览器意外关闭';
      }
      this._notify(scriptName, entry._state);
    });

    return { browser, isNew: true };
  }

  async createPage(scriptName, pageOptions = {}) {
    const browser = this.getBrowser(scriptName);
    if (!browser) throw new Error(`脚本 ${scriptName} 的浏览器未启动或已断开`);

    const entry = this._entries.get(scriptName);

    if (entry.pageController) {
      const page = entry.pageController.getPage();
      if (page && !page.isClosed()) {
        return entry.pageController;
      }
    }

    const pc = new PageController(browser);
    await pc.createPage(pageOptions);
    entry.pageController = pc;
    entry._state.status = 'running';
    this._notify(scriptName, entry._state);
    return pc;
  }

  async navigate(scriptName, url, navOptions = {}) {
    const pc = this.getPageController(scriptName) || await this.createPage(scriptName, navOptions);
    const entry = this._entries.get(scriptName);

    const currentUrl = pc.getPage().url();
    if (currentUrl !== url) {
      await pc.navigate(url, navOptions);
      entry.url = url;
    }

    return pc;
  }

  setState(scriptName, statePatch) {
    const entry = this._entries.get(scriptName);
    if (!entry) return;
    Object.assign(entry._state, statePatch);
    this._notify(scriptName, entry._state);
  }

  getState(scriptName) {
    const entry = this._entries.get(scriptName);
    if (!entry) return { status: 'idle', browserOpen: false, error: null, url: null };
    return { ...entry._state, url: entry.url };
  }

  async closeEntry(scriptName) {
    await this._closeEntry(scriptName);
  }

  async _closeEntry(scriptName) {
    const entry = this._entries.get(scriptName);
    if (!entry) return;

    entry._state.status = 'idle';
    entry._state.browserOpen = false;
    this._notify(scriptName, entry._state);

    if (entry.pageController) {
      try { await entry.pageController.close(); } catch {}
      entry.pageController = null;
    }
    if (entry.browser && entry.browser.isConnected()) {
      try { await entry.browser.close(); } catch {}
    }
    this._browsers = this._browsers.filter(b => b !== entry.browser);
    this._entries.delete(scriptName);
  }

  async closeAll() {
    const names = Array.from(this._entries.keys());
    for (const name of names) {
      await this._closeEntry(name);
    }
  }

  get browserCount() {
    return this._browsers.length;
  }

  get activeScripts() {
    return Array.from(this._entries.keys());
  }
}

module.exports = { BrowserManager };
