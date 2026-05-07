const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const SCRIPT_PATH = path.resolve(__dirname, '../../src/scripts/login-mos077.js');

let script;

function makeMockPage({ hasPwdField = true } = {}) {
  const calls = [];
  const mockPage = {
    _calls: calls,
    _push(name, args) { calls.push({ name, args }); },
    $: async (sel) => {
      mockPage._push('$', [sel]);
      return sel === '#pwd' && hasPwdField ? { _isMock: true } : null;
    },
    url: () => 'https://m407.mos077.com/sports/',
    waitForTimeout: async (ms) => { mockPage._push('waitForTimeout', [ms]); },
    fill: async (sel, val) => { mockPage._push('fill', [sel, val]); },
    click: async (sel, opts) => { mockPage._push('click', [sel, opts]); },
    waitForLoadState: async (state, opts) => { mockPage._push('waitForLoadState', [state, opts]); },
    title: async () => '体育赛事',
  };
  return mockPage;
}

function makeMockHttp(requests = []) {
  return {
    _requests: requests,
    enable: () => {},
    disable: () => {},
    getAll: () => requests,
    onLiveRequest: () => {},
    onLiveResponse: () => {},
  };
}

function makeMockCookies(cookies = []) {
  return {
    _cookies: cookies,
    enable: () => {},
    disable: () => {},
    getAll: () => cookies,
    pull: async () => cookies,
    getByName: () => null,
    clear: () => {},
  };
}

function makeMockWriter() {
  const saved = {};
  return {
    _saved: saved,
    saveJSON: (filename, data, subdir = '') => {
      saved[filename] = { data, subdir };
      return `data/${subdir}/${filename}`;
    },
    saveRequests: (requests, subdir = '') => {
      saved['__requests__'] = { requests, subdir };
      return `data/${subdir}/requests.json`;
    },
    append: (filename, text, subdir = '') => {
      if (!saved['__appends__']) saved['__appends__'] = [];
      saved['__appends__'].push({ filename, text, subdir });
    },
    summary: () => ({ dataDir: 'data', scriptName: 'mos077' }),
  };
}

function makeMockLogger() {
  const logs = [];
  const logger = {
    _logs: logs,
    info: (msg, data) => { logs.push({ level: 'INFO', msg, data }); },
    warn: (msg, data) => { logs.push({ level: 'WARN', msg, data }); },
    error: (msg, data) => { logs.push({ level: 'ERROR', msg, data }); },
    debug: (msg, data) => { logs.push({ level: 'DEBUG', msg, data }); },
  };
  return logger;
}

function makeMockWindow() {
  return {
    watch: () => {},
    unwatch: () => {},
    pull: async () => ({ 'document.title': '体育赛事', 'location.href': 'https://m407.mos077.com/sports/' }),
    getCaptured: () => ({}),
  };
}

function makeContext(page, http, cookies, writer, logger, windowCollector) {
  const captured = {};
  return {
    page,
    http,
    cookies,
    window: windowCollector,
    writer,
    logger,
    traceId: 'test0001',
    capture: (key, value) => { captured[key] = value; },
    _captured: captured,
  };
}

function makeXmlResponse(body) {
  return {
    url: 'https://m407.mos077.com/transform/data.php',
    method: 'POST',
    body: 'p=get_match_list&date=20260505',
    response: { status: 200, headers: {}, body },
  };
}

const SAMPLE_XML = `<?xml version="1.0" encoding="utf-8"?>
<xml>
<pgcount id="108498" date="2026-05-05" />
<pgdata>
<div class="league">英超</div>
<div class="today_list" id="G_108498_1">
<div class="today_time">22:00</div>
<div class="score">1-0</div>
<div class="team_name"><img src="icon1.svg" />曼联</div>
<div class="team_name">利物浦<img src="icon2.svg" /></div>
<div class="odds">2.10</div>
<div class="odds">3.30</div>
<div class="odds">3.50</div>
<div class="rb_odds">0.48</div>
<div class="rb_odds">0.29</div>
</div>
<div class="today_list" id="G_108498_2">
<div class="today_time">20:30</div>
<div class="score">0-0</div>
<div class="team_name">阿森纳<img src="icon3.svg" /></div>
<div class="team_name"><img src="icon4.svg" />切尔西</div>
<div class="odds">1.80</div>
<div class="odds">3.40</div>
<div class="odds">4.20</div>
<div class="rb_odds">0.56</div>
<div class="rb_odds">0.24</div>
</div>
</pgdata>
</xml>`;

const LOGIN_RESPONSE_XML = `<?xml version="1.0" encoding="utf-8"?>
<xml>
  <msg>100</msg>
  <message>登录成功</message>
  <uid>123456</uid>
  <mid>999888</mid>
</xml>`;

before(() => {
  delete require.cache[require.resolve(SCRIPT_PATH)];
  script = require(SCRIPT_PATH);
});

describe('login-mos077.js 脚本单元测试', () => {

  describe('config 导出', () => {

    it('应包含完整的配置结构', () => {
      assert.ok(script.config);
      assert.equal(script.config.name, 'mos077-login');
      assert.equal(script.config.url, 'https://m407.mos077.com');
      assert.equal(script.config.waitUntil, 'networkidle');
      assert.equal(script.config.collectCookies, true);
    });

    it('windowVars 应包含基本变量', () => {
      assert.ok(Array.isArray(script.config.windowVars));
      assert.ok(script.config.windowVars.includes('document.title'));
      assert.ok(script.config.windowVars.includes('location.href'));
      assert.ok(script.config.windowVars.includes('location.hostname'));
    });

    it('httpFilter 应正确过滤 URL', () => {
      const filter = script.config.httpFilter;
      assert.equal(filter('https://m407.mos077.com/transform/data'), true);
      assert.equal(filter('https://m407.mos077.com/api/login.php'), true);
      assert.equal(filter('https://m407.mos077.com/transform/get.php?p=list'), true);
      assert.equal(filter('https://m407.mos077.com/style.css'), false);
      assert.equal(filter('https://m407.mos077.com/script.js'), false);
      assert.equal(filter('https://other.com/api.js'), false);
    });

    it('应导出 execute / onRequest / onResponse 函数', () => {
      assert.equal(typeof script.execute, 'function');
      assert.equal(typeof script.onRequest, 'function');
      assert.equal(typeof script.onResponse, 'function');
    });
  });

  describe('onRequest 钩子', () => {

    it('登录请求应脱敏 password 和 username', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg, data) => { logs.push({ msg, data }); },
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
      };
      const req = {
        url: 'https://m407.mos077.com/api/login.php',
        method: 'POST',
        body: 'p=chk_login&username=cabx100A&password=secret123&from=web',
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].msg.includes('[登录请求]'));
      assert.ok(logs[0].msg.includes('password=****'));
      assert.ok(logs[0].msg.includes('username=cabx***'));
      assert.ok(!logs[0].msg.includes('secret123'));
    });

    it('非登录 API 请求应输出 API 名称和 body', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg, data) => { logs.push({ msg, data }); },
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
      };
      const req = {
        url: 'https://m407.mos077.com/transform/data.php',
        method: 'POST',
        body: 'p=get_match_list&date=20260505',
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].msg.includes('[API请求]'));
      assert.ok(logs[0].msg.includes('get_match_list'));
      assert.deepEqual(logs[0].data, { body: req.body });
    });

    it('无 API 名称的请求应提取 URL 最后一段', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg, data) => { logs.push({ msg, data }); },
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
      };
      const req = {
        url: 'https://m407.mos077.com/transform/data.php',
        method: 'GET',
        body: null,
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].msg.includes('data.php'));
    });
  });

  describe('onResponse 钩子', () => {

    it('应有 API 名称时输出响应预览', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg, data) => { logs.push({ msg, data }); },
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
      };
      const req = { url: '', method: 'POST', body: 'p=get_match_list&date=20260505' };
      const res = { status: 200, body: '<xml><msg>100</msg></xml>' };

      script.onResponse(ctx, req, res);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].msg.includes('[API响应]'));
      assert.ok(logs[0].msg.includes('get_match_list'));
      assert.equal(logs[0].data.status, 200);
      assert.ok(logs[0].data.body.includes('100'));
    });

    it('无 API 名称时不输出日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg, data) => { logs.push({ msg, data }); },
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
      };
      const req = { url: 'https://m407.mos077.com/style.css', method: 'GET', body: null };
      const res = { status: 200, body: 'body { color: red; }' };

      script.onResponse(ctx, req, res);

      assert.equal(logs.length, 0);
    });
  });

  describe('execute 主流程', () => {

    it('当页面存在 #pwd 时应执行登录流程', async () => {
      const page = makeMockPage({ hasPwdField: true });
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([{ name: 'session', value: 'abc' }]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      const fillCalls = page._calls.filter(c => c.name === 'fill');
      const clickCalls = page._calls.filter(c => c.name === 'click');
      assert.equal(fillCalls.length, 2);
      assert.equal(fillCalls[0].args[0], '#usr');
      assert.equal(fillCalls[0].args[1], 'cabx100A');
      assert.equal(fillCalls[1].args[0], '#pwd');
      assert.equal(fillCalls[1].args[1], 'cabx100A001');
      assert.ok(clickCalls.some(c => c.args[0] === '#btn_login'));
      assert.ok(clickCalls.some(c => c.args[0] === '#today_page'));
    });

    it('当页面不存在 #pwd 时应跳过登录直接进入赛事页', async () => {
      const page = makeMockPage({ hasPwdField: false });
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      const fillCalls = page._calls.filter(c => c.name === 'fill');
      const clickTodayCalls = page._calls.filter(c => c.name === 'click' && c.args[0] === '#today_page');
      assert.equal(fillCalls.length, 0, '跳过登录不应调用 fill');
      assert.equal(clickTodayCalls.length, 1, '应直接点击 #today_page');
    });

    it('应从 HTTP 请求中解析 XML 并提取赛事数据', async () => {
      const page = makeMockPage({ hasPwdField: false });
      const http = makeMockHttp([
        makeXmlResponse(SAMPLE_XML),
      ]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.ok(result.matchCount >= 2, `应解析到至少 2 场赛事，实际 ${result.matchCount}`);
      assert.ok(writer._saved['matches.json'], '应保存 matches.json');
      const matches = writer._saved['matches.json'].data;
      assert.ok(Array.isArray(matches));
      assert.equal(matches.length, 2);
      assert.equal(matches[0].队1, '曼联');
      assert.equal(matches[1].队2, '切尔西');
    });

    it('chk_login 响应应正确提取 uid 和 mid', async () => {
      const page = makeMockPage({ hasPwdField: true });
      const http = makeMockHttp([
        {
          url: 'https://m407.mos077.com/api/login.php',
          method: 'POST',
          body: 'p=chk_login&username=cabx100A&password=123',
          response: { status: 200, body: LOGIN_RESPONSE_XML },
        },
        makeXmlResponse(SAMPLE_XML),
      ]);
      const cookies = makeMockCookies([{ name: 'session', value: 'abc' }]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.equal(result.loginSuccess, true);
      assert.equal(result.uid, '123456');
      assert.equal(result.mid, '999888');
    });

    it('登录失败时 loginSuccess 应为 false', async () => {
      const page = makeMockPage({ hasPwdField: true });
      const http = makeMockHttp([
        {
          url: 'https://m407.mos077.com/api/login.php',
          method: 'POST',
          body: 'p=chk_login&username=wrong&password=wrong',
          response: { status: 200, body: '<?xml version="1.0"?><xml><msg>200</msg><message>密码错误</message></xml>' },
        },
        makeXmlResponse(SAMPLE_XML),
      ]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.equal(result.loginSuccess, false, 'msg 不是 100 时应为 false');
    });

    it('应正确计算 API 分组', async () => {
      const page = makeMockPage({ hasPwdField: false });
      const http = makeMockHttp([
        { url: 'https://m407.mos077.com/transform/data.php', method: 'POST', body: 'p=get_match_list', response: { status: 200, body: SAMPLE_XML } },
        { url: 'https://m407.mos077.com/transform/data.php', method: 'POST', body: 'p=get_odds', response: { status: 200, body: '' } },
        { url: 'https://m407.mos077.com/api/login.php', method: 'POST', body: 'p=chk_login', response: { status: 200, body: LOGIN_RESPONSE_XML } },
      ]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.ok(result.apiGroups);
      assert.equal(result.apiGroups['get_match_list'], 1);
      assert.equal(result.apiGroups['get_odds'], 1);
    });

    it('应保存 login_result, cookies, 并追加审计日志', async () => {
      const page = makeMockPage({ hasPwdField: true });
      const http = makeMockHttp([
        {
          url: 'https://m407.mos077.com/api/login.php',
          method: 'POST',
          body: 'p=chk_login&username=cabx100A&password=123',
          response: { status: 200, body: LOGIN_RESPONSE_XML },
        },
      ]);
      const cookies = makeMockCookies([{ name: 'session', value: 'abc' }]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      await script.execute(ctx);

      assert.ok(writer._saved['login_result.json'], '应保存 login_result.json');
      assert.ok(writer._saved['cookies.json'], '应保存 cookies.json');
      assert.ok(writer._saved['__requests__'], '应保存请求记录');
      assert.ok(writer._saved['__appends__'], '应追加审计日志');
      const audit = writer._saved['__appends__'].find(a => a.filename === 'login_audit');
      assert.ok(audit, '应追加 login_audit');
      assert.ok(audit.text.includes('mid=999888'));
      assert.ok(audit.text.includes('uid=123456'));
      assert.ok(audit.text.includes('success=true'));
    });

    it('返回结果结构应完整', async () => {
      const page = makeMockPage({ hasPwdField: false });
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([{ name: 'session', value: 'abc' }]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.ok(Object.prototype.hasOwnProperty.call(result, 'loginSuccess'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'matchCount'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'apiGroups'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'cookieCount'));
      assert.equal(typeof result.loginSuccess, 'boolean');
      assert.equal(typeof result.cookieCount, 'number');
    });
  });
});
