const fs = require('fs');
const path = require('path');

class DataWriter {
  constructor(options = {}) {
    this._dataDir = path.resolve(options.dataDir || 'data');
    this._scriptName = options.scriptName || 'unknown';
    this._ensureDir();
  }

  _ensureDir() {
    if (!fs.existsSync(this._dataDir)) {
      fs.mkdirSync(this._dataDir, { recursive: true });
    }
  }

  _timestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  _buildFilename(base, ext, subdir) {
    const dir = subdir ? path.join(this._dataDir, subdir) : this._dataDir;
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const name = base.includes('.') ? base : `${base}_${this._scriptName}_${this._timestamp()}${ext}`;
    return path.join(dir, name);
  }

  saveJSON(filename, data, subdir = '') {
    const filePath = this._buildFilename(filename, '.json', subdir);
    const content = JSON.stringify(data, null, 2);
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  saveText(filename, text, subdir = '') {
    const filePath = this._buildFilename(filename, '.txt', subdir);
    fs.writeFileSync(filePath, text, 'utf-8');
    return filePath;
  }

  append(filename, text, subdir = '') {
    const filePath = this._buildFilename(filename, '.log', subdir);
    const line = `[${new Date().toISOString()}] ${text}\n`;
    fs.appendFileSync(filePath, line, 'utf-8');
    return filePath;
  }

  saveResult(result, subdir = '') {
    const filename = `result_${this._timestamp()}.json`;
    return this.saveJSON(filename, result, subdir);
  }

  saveRequests(requests, subdir = '') {
    const filename = `requests_${this._timestamp()}.json`;
    const clean = requests.map(r => ({
      url: r.url,
      method: r.method,
      body: r.body ? (r.body.length > 500 ? r.body.substring(0, 500) + '...(截断)' : r.body) : null,
      status: r.response?.status || null,
      responseBody: r.response?.body
        ? (r.response.body.length > 1000 ? r.response.body.substring(0, 1000) + '...(截断)' : r.response.body)
        : null,
    }));
    return this.saveJSON(filename, clean, subdir);
  }

  saveCookies(cookies, subdir = '') {
    const filename = `cookies_${this._timestamp()}.json`;
    return this.saveJSON(filename, cookies, subdir);
  }

  summary() {
    return {
      dataDir: this._dataDir,
      scriptName: this._scriptName,
    };
  }
}

function createWriter(options = {}) {
  return new DataWriter(options);
}

module.exports = { DataWriter, createWriter };
