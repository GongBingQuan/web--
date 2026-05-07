const { DataCleaner } = require('../cleaner/index');
const { Mos077Parser } = require('../cleaner/mos077-parser');
const { Match } = require('../cleaner/match-model');
const { saveStandardOutputs } = require('../utils/script-utils');

const WAIT_INPUT = 200;
const WAIT_SHORT = 300;
const WAIT_NAV = 3000;
const WAIT_AFTER_LOGIN = 5000;
const POPUP_TIMEOUT = 3000;
const WAIT_AFTER_NAV = 5000;
const PAGE_LOAD_TIMEOUT = 600000;
const HOME_BASE = 'https://m407.mos077.com';

let _cleaner = null;
let _state = null;

module.exports = {
  config: {
    name: 'mos077',
    url: HOME_BASE,
    waitUntil: 'networkidle',
    collectCookies: true,
    windowVars: [
      'document.title',
      'location.href',
      'location.hostname',
    ],
    httpFilter: (url) => {
      return url.includes('transform') || url.includes('.php') || url.includes('betradar') || url.includes('hgapp');
    },
  },

  async execute(ctx) {
    const { page, http, cookies, capture, writer, logger } = ctx;

    _cleaner = new DataCleaner();
    _state = {
      loginSuccess: false,
      uid: null,
      mid: null,
      matchCount: 0,
      apiGroups: {},
    };

    const isLoginPage = await page.$('#pwd') !== null;
    if (isLoginPage) {
      await page.waitForSelector('#btn_login', { state: 'visible' });
      logger.info('检测到登录页，开始登录流程');

      logger.info('页面已加载', { url: page.url() });

      await page.click('#lang_cn');

      await page.fill('#usr', 'cabx100A');

      await page.fill('#pwd', 'cabx100A001');

      logger.info('正在提交登录...');

      await page.click('#btn_login');
      await page.waitForSelector('#C_no_btn', { state: 'visible' });
      await page.click('#C_no_btn', { timeout: PAGE_LOAD_TIMEOUT });

      logger.info('登录流程完成', { url: page.url() });
    } else {
      logger.info('当前非登录页，跳过登录流程');
    }
    logger.info('正在进入体育赛事页面...');

    // 注册 route 拦截：缓存所有 transform.php 响应体（避免导航时 body 丢失）
    const gameBodies = [];
    await page.route('**/transform.php*', async (route) => {
      try {
        const response = await route.fetch();
        const body = await response.text();
        const postData = route.request().postData() || '';
        if (body && body.length > 100 && !postData.includes('p=icon_all') && !postData.includes('p=login') && !postData.includes('p=alert_msg') && !postData.includes('p=system_msg')) {
          gameBodies.push({ body, postData, ts: Date.now() });
        }
        await route.fulfill({ response, body });
      } catch {
        await route.continue();
      }
    });
    await page.route('**/transform_nl.php*', async (route) => {
      try {
        const response = await route.fetch();
        const body = await response.text();
        const postData = route.request().postData() || '';
        if (body && body.length > 100 && !postData.includes('p=icon_all') && !postData.includes('p=login') && !postData.includes('p=alert_msg') && !postData.includes('p=system_msg')) {
          gameBodies.push({ body, postData, ts: Date.now() });
        }
        await route.fulfill({ response, body });
      } catch {
        await route.continue();
      }
    });

    await page.click('#today_page', { timeout: PAGE_LOAD_TIMEOUT });
    await page.waitForTimeout(5000);

    logger.info('目标页面已加载,今日赛事页面', { url: page.url() });
    if (await page.$('#today_page') !== null) {
      logger.info('今日赛事页面已加载');
    } else {
      logger.info('今日赛事页面加载失败');
    }

    const allReqs = http.getAll();
    logger.info('API 请求捕获', { total: allReqs.length });
    _cleaner.processRequests(allReqs, 'mos077');

    const navPages = [
      { id: 'today_page', name: '今日' },
      { id: 'soon_page', name: '即将开赛' },
      { id: 'early_page', name: '早盘' },
      { id: 'hot_page', name: '热门' },
    ];

    for (const nav of navPages) {
      const isCurrent = await page.evaluate((id) => {
        const el = document.getElementById(id);
        return el && el.className.includes('on');
      }, nav.id);

      if (isCurrent) {
        logger.info('已在当前页', { page: nav.name });
      } else {
        try {
          await page.click(`#${nav.id}`, { timeout: PAGE_LOAD_TIMEOUT });
          const prevLen = gameBodies.length;
          await new Promise(resolve => {
            const check = setInterval(() => {
              if (gameBodies.length > prevLen) { clearInterval(check); resolve(); }
            }, 500);
            setTimeout(() => { clearInterval(check); resolve(); }, 60000);
          });
          await page.waitForTimeout(1000);
          logger.info('已切换到', { page: nav.name, bodies: gameBodies.length });
        } catch (e) {
          logger.warn('切换失败', { page: nav.name, error: e.message });
          continue;
        }
      }

      const mosParser = new Mos077Parser();
      let tabMatchCount = 0;
      for (const { body } of gameBodies) {
        const parsed = mosParser.parseXML(body);
        if (parsed.length > 0) {
          _cleaner.addMatches(parsed);
          tabMatchCount += parsed.length;
        }
      }
      if (tabMatchCount > 0) {
        logger.info('解析到赛事', { page: nav.name, count: tabMatchCount });
      }
    }

    await page.unroute('**/transform.php*');
    await page.unroute('**/transform_nl.php*');

    _state.matchCount = _cleaner.getMatches().length;
    logger.info('清洗完成', { matches: _state.matchCount });

    const table = _cleaner.render('mos077 体育赛事赔率表');
    console.log(table);

    const jsonData = _cleaner.toJSON();
    const tablePath = writer.saveJSON('matches.json', jsonData, 'mos077');
    logger.info('赛事数据已写入', { path: tablePath, count: jsonData.length });

    const allCookies = await cookies.pull();
    capture('Cookie数', allCookies.length);
    capture('API请求总数', allReqs.length);
    capture('赛事数量', _state.matchCount);
    capture('API分组', _state.apiGroups);
    if (_state.loginSuccess) {
      capture('登录UID', _state.uid);
      capture('会员ID', _state.mid);
    }

    const loginData = {
      loginSuccess: _state.loginSuccess,
      uid: _state.uid,
      mid: _state.mid,
      matchCount: _state.matchCount,
      apiGroups: _state.apiGroups,
      cookieCount: allCookies.length,
    };

    saveStandardOutputs(writer, 'mos077', {
      result: loginData,
      resultName: 'login_result.json',
      cookies: allCookies,
      requests: allReqs,
    });
    writer.append('login_audit', `mid=${_state.mid} uid=${_state.uid} success=${_state.loginSuccess} matches=${_state.matchCount} cookies=${allCookies.length}`);

    return loginData;
  },

  onRequest(ctx, req) {
    const pMatch = req.body && req.body.match(/p=([^&]+)/);
    const apiName = pMatch ? pMatch[1] : req.url.split('?')[0].split('/').pop();

    if (apiName === 'chk_login') {
      const masked = req.body
        ? req.body.replace(/password=[^&]+/, 'password=****')
          .replace(/username=[^&]+/, 'username=cabx***')
        : '';
      ctx.logger.info(`[登录请求] ${masked}`);
    } else if (apiName) {
      ctx.logger.info(`[API请求] ${apiName}`, { body: req.body });
    }
  },

  onResponse(ctx, req, res) {
    if (!_state) return;

    const pMatch = req.body && req.body.match(/p=([^&]+)/);
    const apiName = pMatch ? pMatch[1] : '';

    if (!apiName) return;

    if (!_state.apiGroups[apiName]) _state.apiGroups[apiName] = 0;
    _state.apiGroups[apiName]++;

    const preview = res.body ? res.body.substring(0, 300) : null;
    ctx.logger.info(`[API响应] ${apiName}`, { status: res.status, body: preview });

    if (apiName === 'chk_login' && res.body) {
      _state.loginSuccess = res.body.includes('msg>100');
      const uidMatch = res.body.match(/<uid>([^<]+)<\/uid>/);
      const midMatch = res.body.match(/<mid>([^<]+)<\/mid>/);
      _state.uid = uidMatch ? uidMatch[1] : null;
      _state.mid = midMatch ? midMatch[1] : null;

      if (_state.loginSuccess) {
        ctx.logger.info('登录成功!');
      } else {
        ctx.logger.warn('登录可能失败');
      }
    }

    try {
      const mos077Parser = new Mos077Parser();
      const parsed = mos077Parser.parseXML(res.body);
      if (parsed.length > 0) {
        _cleaner.addMatches(parsed);
        _state.matchCount += parsed.length;
        ctx.logger.info('从响应体解析到赛事', { count: parsed.length, apiName });
      }
    } catch { }
  },
}; 
