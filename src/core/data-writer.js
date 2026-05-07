const fs = require('fs');
const path = require('path');

const DEFAULT_MAX_AGE_DAYS = 7;
const DEFAULT_MAX_FILES = 50;

class DataWriter {
  constructor(options = {}) {
    this._dataDir = path.resolve(options.dataDir || 'data');
    this._scriptName = options.scriptName || 'unknown';
    this._logDir = path.resolve(options.logDir || path.join(this._dataDir, '..', 'logs', this._scriptName));
    this._maxAgeDays = options.maxAgeDays !== undefined ? options.maxAgeDays : DEFAULT_MAX_AGE_DAYS;
    this._maxFiles = options.maxFiles !== undefined ? options.maxFiles : DEFAULT_MAX_FILES;
    this._ensureDir(this._dataDir);
    this._ensureDir(this._logDir);
  }

  _ensureDir(dir) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  _timestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  _tsPattern() {
    return new RegExp(`^\\w+_${this._scriptName}_\\d{8}_\\d{6}\\.\\w+$`);
  }

  _buildFilename(base, ext, subdir, rootDir) {
    const root = rootDir || this._dataDir;
    const dir = subdir ? path.join(root, subdir) : root;
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const name = base.includes('.') ? base : `${base}_${this._scriptName}_${this._timestamp()}${ext}`;
    return path.join(dir, name);
  }

  _cleanup(subdir, rootDir) {
    const root = rootDir || this._dataDir;
    const dir = subdir ? path.join(root, subdir) : root;
    if (!fs.existsSync(dir)) return;

    let files;
    try {
      files = fs.readdirSync(dir)
        .map(f => ({ name: f, path: path.join(dir, f) }))
        .filter(f => fs.statSync(f.path).isFile() && this._tsPattern().test(f.name));
    } catch {
      return;
    }

    if (files.length === 0) return;

    const stats = files.map(f => ({
      ...f,
      mtime: fs.statSync(f.path).mtime,
    })).sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

    if (this._maxAgeDays > 0) {
      const cutoff = Date.now() - this._maxAgeDays * 24 * 60 * 60 * 1000;
      for (const f of stats) {
        if (f.mtime.getTime() < cutoff) {
          try { fs.unlinkSync(f.path); } catch {}
        }
      }
    }

    const remaining = fs.readdirSync(dir)
      .map(f => ({ name: f, path: path.join(dir, f) }))
      .filter(f => fs.statSync(f.path).isFile() && this._tsPattern().test(f.name))
      .map(f => ({ ...f, mtime: fs.statSync(f.path).mtime }))
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime());

    if (this._maxFiles > 0 && remaining.length > this._maxFiles) {
      const toRemove = remaining.slice(this._maxFiles);
      for (const f of toRemove) {
        try { fs.unlinkSync(f.path); } catch {}
      }
    }
  }

  saveJSON(filename, data, subdir = '') {
    const filePath = this._buildFilename(filename, '.json', subdir);
    const content = JSON.stringify(data, null, 2);
    fs.writeFileSync(filePath, content, 'utf-8');
    if (!filename.includes('.')) this._cleanup(subdir);
    return filePath;
  }

  saveText(filename, text, subdir = '') {
    const filePath = this._buildFilename(filename, '.txt', subdir);
    fs.writeFileSync(filePath, text, 'utf-8');
    if (!filename.includes('.')) this._cleanup(subdir);
    return filePath;
  }

  append(filename, text, subdir = '') {
    const filePath = this._buildFilename(filename, '.log', subdir, this._logDir);
    const line = `[${new Date().toISOString()}] ${text}\n`;
    fs.appendFileSync(filePath, line, 'utf-8');
    this._cleanup(subdir, this._logDir);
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
      logDir: this._logDir,
      scriptName: this._scriptName,
      maxAgeDays: this._maxAgeDays,
      maxFiles: this._maxFiles,
    };
  }
}

function createWriter(options = {}) {
  return new DataWriter(options);
}

module.exports = { DataWriter, createWriter };
