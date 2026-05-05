class WindowCollector {
  constructor(page) {
    this._page = page;
    this._captured = {};
    this._watchList = [];
  }

  watch(varNames) {
    const names = Array.isArray(varNames) ? varNames : [varNames];
    for (const name of names) {
      if (!this._watchList.includes(name)) {
        this._watchList.push(name);
      }
    }
  }

  unwatch(varName) {
    this._watchList = this._watchList.filter(w => w !== varName);
  }

  async get(varName) {
    try {
      const result = await this._page.evaluate((name) => {
        const keys = name.split('.');
        let value = window;
        for (const key of keys) {
          if (value === undefined || value === null) return undefined;
          value = value[key];
        }
        return value;
      }, varName);
      return result;
    } catch (err) {
      return { _error: `获取 window.${varName} 失败: ${err.message}` };
    }
  }

  async getAll(varNames) {
    const names = varNames || this._watchList;
    const result = {};
    for (const name of names) {
      result[name] = await this.get(name);
    }
    return result;
  }

  async pull() {
    this._captured = await this.getAll(this._watchList);
    return this._captured;
  }

  getCaptured() {
    return this._captured;
  }

  async evaluate(fn, ...args) {
    return this._page.evaluate(fn, ...args);
  }

  clear() {
    this._captured = {};
  }
}

module.exports = { WindowCollector };
