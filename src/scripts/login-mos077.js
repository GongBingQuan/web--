// mos077 登录抓取脚本
// 自动完成登录并监听所有 JS 请求
//
// 运行: node src/index.js --script src/scripts/login-mos077.js --url https://m407.mos077.com --headed

module.exports = {
  config: {
    name: 'mos077-login',
    url: 'https://m407.mos077.com',
    waitUntil: 'networkidle',
    collectCookies: true,
    windowVars: [
      'document.title',
      'location.href',
      'location.hostname',
    ],
    httpFilter: (url) => {
      return url.includes('transform_nl') || url.includes('.php');
    },
  },

  async execute(ctx) {
    const { page, window: w, http, cookies, capture, writer, logger } = ctx;

    logger.info('页面已加载', { url: page.url() });

    // 勾选确认框（元素不可见，用 JS 设置）
    await page.evaluate(() => {
      const chk = document.getElementById('confirm_chk');
      if (chk) chk.checked = true;
    });
    logger.info('已勾选确认框');
    await page.waitForTimeout(300);

    // 输入账号
    await page.fill('#usr', 'cabx100A');
    await page.waitForTimeout(200);

    // 输入密码
    await page.fill('#pwd', 'cabx100A001');
    await page.waitForTimeout(200);

    // 点击登录
    logger.info('正在提交登录...');
    await page.click('#btn_login');

    // 等待登录完成的 AJAX 请求
    await page.waitForTimeout(3000);

    // 等待网络请求完成
    await page.waitForLoadState('networkidle');
    await page.click('#C_no_btn');

     // 等待网络请求完成
    await page.waitForLoadState('networkidle');
    await page.click('#today_page')

    const allReqs = http.getAll();
    const loginRequests = allReqs.filter(r =>
      r.body && r.body.includes('p=chk_login')
    );
    const loginSuccess = loginRequests.some(r =>
      r.response && r.response.body && r.response.body.includes('msg>100')
    );

    if (loginSuccess) {
      logger.info('登录成功!');
    } else {
      logger.warn('登录可能失败, 检查下方请求日志');
    }

    // 查找登录响应中的关键数据
    const loginResp = loginRequests.find(r => r.response);
    const memSetResp = allReqs.find(r =>
      r.body && r.body.includes('p=memSet') && r.response
    );

    let uid = null;
    let mid = null;
    if (loginResp && loginResp.response && loginResp.response.body) {
      const body = loginResp.response.body;
      const uidMatch = body.match(/<uid>([^<]+)<\/uid>/);
      const midMatch = body.match(/<mid>([^<]+)<\/mid>/);
      uid = uidMatch ? uidMatch[1] : null;
      mid = midMatch ? midMatch[1] : null;
      capture('登录UID', uid);
      capture('会员ID', mid);
      logger.info('会员信息', { uid, mid });
    }

    // 拉取 cookie
    const allCookies = await cookies.pull();
    capture('Cookie数', allCookies.length);
    const importantCookies = allCookies.filter(c =>
      ['UID', 'PID', 'PHPSESSID', `login_${mid || ''}`].includes(c.name)
    );
    capture('关键Cookie', importantCookies);

    // 统计 HTTP 请求
    capture('API请求总数', allReqs.length);

    const apiGroups = {};
    for (const r of allReqs) {
      const pMatch = r.body && r.body.match(/p=([^&]+)/);
      const apiName = pMatch ? pMatch[1] : r.url.split('?')[0].split('/').pop();
      if (!apiGroups[apiName]) apiGroups[apiName] = 0;
      apiGroups[apiName]++;
    }
    capture('API分组', apiGroups);

    const loginData = {
      loginSuccess,
      uid,
      mid,
      apiGroups,
      cookieCount: allCookies.length,
    };

    const resultPath = writer.saveJSON('login_result.json', loginData, 'mos077');
    logger.info('登录结果已写入', { path: resultPath });

    const cookiesPath = writer.saveJSON('cookies.json', allCookies, 'mos077');
    logger.info('Cookie 已写入', { path: cookiesPath, count: allCookies.length });

    const apiPath = writer.saveRequests(allReqs, 'mos077');
    logger.info('API 请求已写入', { path: apiPath, count: allReqs.length });

    const timestamp = new Date().toISOString();
    writer.append('login_audit', `mid=${mid} uid=${uid} success=${loginSuccess} cookies=${allCookies.length}`, 'mos077');
    logger.info('审计日志已追加');

    return loginData;
  },

  onRequest(ctx, req) {
    const pMatch = req.body && req.body.match(/p=([^&]+)/);
    const apiName = pMatch ? pMatch[1] : req.url.split('?')[0].split('/').pop();

    if (apiName === 'chk_login') {
      // 脱敏打印登录请求
      const masked = req.body
        ? req.body.replace(/password=[^&]+/, 'password=****')
          .replace(/username=[^&]+/, 'username=cabx***')
        : '';
      ctx.logger.info(`[登录请求] ${masked}`);
    } else if (['memSet', 'service_mainget', 'icon_all', 'chk_login'].includes(apiName)) {
      ctx.logger.info(`[API请求] ${apiName}`, { body: req.body });
    }
  },

  onResponse(ctx, req, res) {
    const pMatch = req.body && req.body.match(/p=([^&]+)/);
    const apiName = pMatch ? pMatch[1] : '';

    if (apiName === 'chk_login') {
      const success = res.body && res.body.includes('msg>100');
      ctx.logger.info(`[登录响应] ${success ? '✓ 成功' : '✗ 失败'}`,
        { body: res.body ? res.body.substring(0, 400) : null }
      );
    } else if (apiName === 'memSet') {
      ctx.logger.info(`[会员配置] ${res.body}`);
    }
  },
};
