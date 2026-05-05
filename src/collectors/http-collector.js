class HttpCollector {
  constructor() {
    this._entries = [];
    this._requestMap = new Map();
    this._filter = null;
    this._enabled = false;
    this._page = null;

    this._onRequestCallbacks = [];
    this._onResponseCallbacks = [];
    this._onRequestFailedCallbacks = [];
  }

  enable(page, filter) {
    if (this._enabled) {
      if (filter) this._filter = filter;
      return;
    }
    this._enabled = true;
    this._page = page;
    this._filter = filter || (() => true);

    this._onRequest = this._onRequest.bind(this);
    this._onResponse = this._onResponse.bind(this);
    this._onRequestFailed = this._onRequestFailed.bind(this);

    page.on('request', this._onRequest);
    page.on('response', this._onResponse);
    page.on('requestfailed', this._onRequestFailed);
  }

  disable() {
    this._enabled = false;
    if (this._page) {
      this._page.removeListener('request', this._onRequest);
      this._page.removeListener('response', this._onResponse);
      this._page.removeListener('requestfailed', this._onRequestFailed);
    }
  }

  onLiveRequest(callback) {
    this._onRequestCallbacks.push(callback);
  }

  onLiveResponse(callback) {
    this._onResponseCallbacks.push(callback);
  }

  onLiveRequestFailed(callback) {
    this._onRequestFailedCallbacks.push(callback);
  }

  _onRequest(request) {
    if (!this._enabled) return;
    if (!this._filter(request.url())) return;

    const entry = {
      id: this._entries.length,
      url: request.url(),
      method: request.method(),
      resourceType: request.resourceType(),
      headers: request.headers(),
      timestamp: Date.now(),
      body: null,
      response: null,
      failed: false,
      failureText: null,
      redirectChain: request.redirectedFrom() ? request.redirectedFrom().url() : null,
      redirectTo: null,
    };

    if (request.method() !== 'GET' && request.postData()) {
      entry.body = request.postData();
    }

    this._entries.push(entry);
    this._requestMap.set(request, entry);

    for (const cb of this._onRequestCallbacks) {
      setImmediate(() => cb({ ...entry }));
    }
  }

  async _onResponse(response) {
    if (!this._enabled) return;
    const request = response.request();
    if (!this._filter(request.url())) return;

    const entry = this._requestMap.get(request);
    if (!entry) return;

    if (request.redirectedTo()) {
      entry.redirectTo = request.redirectedTo().url();
    }

    let responseBody = null;
    try {
      const contentType = (response.headers()['content-type'] || '').toLowerCase();
      if (contentType.includes('json') || contentType.includes('text') || contentType.includes('xml') || contentType.includes('html')) {
        responseBody = await response.text();
        if (responseBody && responseBody.length > 1024 * 1024) {
          responseBody = responseBody.substring(0, 1024 * 1024) + '... [截断 >1MB]';
        }
      } else {
        responseBody = `[二进制数据, content-type: ${contentType}]`;
      }
    } catch {
      responseBody = '[读取响应体失败]';
    }

    entry.response = {
      status: response.status(),
      statusText: response.statusText(),
      headers: response.headers(),
      body: responseBody,
      timestamp: Date.now(),
    };

    for (const cb of this._onResponseCallbacks) {
      setImmediate(() => cb({
        request: { ...entry, response: undefined },
        response: { ...entry.response },
      }));
    }
  }

  _onRequestFailed(failure) {
    if (!this._enabled) return;
    const request = failure;
    if (!this._filter(request.url())) return;

    const entry = this._requestMap.get(request);
    if (entry) {
      entry.failed = true;
      entry.failureText = failure.failure() ? failure.failure().errorText : '未知错误';

      for (const cb of this._onRequestFailedCallbacks) {
        setImmediate(() => cb({
          request: { ...entry, response: undefined },
          errorText: entry.failureText,
        }));
      }
    }
  }

  getAll() {
    return this._entries;
  }

  getByUrl(urlPattern) {
    return this._entries.filter(r => r.url.includes(urlPattern));
  }

  clear() {
    this._entries = [];
    this._requestMap.clear();
  }
}

module.exports = { HttpCollector };
