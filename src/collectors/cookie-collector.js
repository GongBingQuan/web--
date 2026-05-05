class CookieCollector {
  constructor(pageContext) {
    this._context = pageContext;
    this._cookies = [];
    this._enabled = false;
  }

  enable() {
    this._enabled = true;
  }

  disable() {
    this._enabled = false;
  }

  async pull() {
    if (!this._enabled) return [];
    const cookies = await this._context.cookies();
    this._cookies = cookies.map(c => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      httpOnly: c.httpOnly,
      secure: c.secure,
      sameSite: c.sameSite,
      expires: c.expires,
      timestamp: Date.now(),
    }));
    return this._cookies;
  }

  getAll() {
    return this._cookies;
  }

  getByName(name) {
    return this._cookies.find(c => c.name === name) || null;
  }

  clear() {
    this._cookies = [];
  }
}

module.exports = { CookieCollector };
