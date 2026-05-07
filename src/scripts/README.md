# 脚本编写指南

## 模块导出格式

每个脚本文件导出 `{ config, execute, onRequest?, onResponse? }`：

```javascript
module.exports = {
  config: { /* 脚本配置 */ },
  async execute(ctx) { /* 主逻辑 */ },
  onRequest(ctx, req) { /* 请求拦截（可选）*/ },
  onResponse(ctx, req, res) { /* 响应拦截（可选）*/ },
};
```

## config 选项

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `name` | string | - | 脚本显示名称 |
| `url` | string | - | 目标 URL |
| `waitUntil` | string | `'networkidle'` | 页面加载策略 (`load`/`domcontentloaded`/`networkidle`) |
| `timeout` | number | `60000` | 页面导航超时时间 (ms) |
| `collectCookies` | boolean | `true` | 是否采集 Cookie |
| `windowVars` | string[] | 内置默认值 | 采集的页面变量列表 |
| `httpFilter` | function | 全放行 | `(url) => boolean` 过滤需监听的请求 |

## context(ctx) 属性

| 属性 | 类型 | 说明 |
|------|------|------|
| `page` | Page | Playwright Page 实例 |
| `http` | HttpCollector | HTTP 请求/响应采集器 |
| `cookies` | CookieCollector | Cookie 采集器 |
| `window` | WindowCollector | 页面变量采集器 |
| `capture` | function | `(key, value)` 记录自定义指标 |
| `writer` | DataWriter | 数据/日志写入器 |
| `logger` | object | 结构化日志 `{ info, warn, error, debug }` |
| `traceId` | string | 当前执行链路 ID |
| `browser` | Browser | Playwright Browser 实例（底层浏览器操作） |
| `engineParser` | object\|null | 引擎预加载的解析器（如有），如 PolymarketParser |

## 钩子函数

- **onRequest(ctx, req)**: 每次匹配的 HTTP 请求发起时触发
- **onResponse(ctx, req, res)**: 每次匹配的 HTTP 响应收到时触发

## DataWriter 方法

| 方法 | 用途 | 写入目录 |
|------|------|----------|
| `saveJSON(name, data, subdir?)` | 保存 JSON 数据 | `data/<script>/` |
| `saveText(name, text, subdir?)` | 保存文本文件 | `data/<script>/` |
| `saveResult(data, subdir?)` | 保存带时间戳的结果 JSON（`result_<YYYYMMDD_HHmmss>.json`） | `data/<script>/` |
| `append(name, text, subdir?)` | 追加日志行 | `logs/<script>/` |
| `saveRequests(requests, subdir?)` | 保存网络请求记录 | `data/<script>/` |
| `saveCookies(cookies, subdir?)` | 保存 Cookie | `data/<script>/` |

## scripts.config.json

在 `scripts/` 目录下可配置脚本的运行参数，优先级高于脚本自身 config：

```json
{
  "脚本文件名.js": {
    "enabled": true,
    "proxy": "http://127.0.0.1:7890",
    "width": 800,
    "height": 1080
  }
}
```

## 最佳实践

### 配置分层管理

配置优先级（由低到高）：**脚本自身 config < scripts.config.json < 运行时参数**

```javascript
// 脚本自身的默认配置
config: {
  name: 'myscript',
  url: 'https://example.com',
  waitUntil: 'networkidle',
  timeout: 60000,
  collectCookies: true,
}
```

`scripts.config.json` 覆盖运行环境差异（代理、视口），运行时参数覆盖单次执行需求。三者通过 `ScraperServer._resolveJobConfig()` 合并。

### httpFilter 精准过滤

`httpFilter` 决定了哪些网络请求被捕获。设计原则：

- **只监听业务相关 API**，避免捕获图片/字体/统计等无关请求，减少内存占用
- 用 `url.includes()` 匹配域名或路径前缀，不写过于宽泛的正则

```javascript
httpFilter: (url) => {
  // 好：精确匹配业务 API
  return url.includes('/api/') || url.includes('graphql');
  // 避免：匹配所有请求
  // return true;
}
```

### 日志规范

使用 `ctx.logger` 输出**结构化 JSON 日志**，每条日志自动附带 `traceId` 和 `timestamp`：

```javascript
logger.info('用户登录成功', { uid: '12345' });
logger.warn('重试机制触发', { attempt: 3, api: 'login' });
logger.error('数据库写入失败', { error: err.message });
```

- INFO：关键业务流程节点
- WARN：潜在问题，不影响当前流程
- ERROR：需要介入处理的错误
- DEBUG：调试信息，生产环境默认关闭（需 `DEBUG=1` 环境变量）

**禁止**在日志中输出明文密码、Token、Cookie 原始值。Cookie 调试仅输出摘要（键名/长度）。

### 网络请求拦截（Route）

当需要在页面导航后访问响应体时，注册 `page.route()` 拦截并缓存响应体，避免 Playwright 自动释放内存：

```javascript
const bodies = [];
await page.route('**/api/data*', async (route) => {
  const response = await route.fetch();
  const body = await response.text();
  bodies.push({ body, ts: Date.now() });
  await route.fulfill({ response, body });
});
```

完成后及时 `page.unroute()` 取消拦截。

### 等待策略

优先使用确定性等待，避免固定超时：

```javascript
// 推荐：等待特定元素出现
await page.waitForSelector('#data-table', { state: 'visible' });

// 推荐：等待 API 响应
await page.waitForResponse(resp => resp.url().includes('/api/data'));

// 推荐：等待网络空闲
await page.waitForLoadState('networkidle');

// 仅在无法确定条件时使用固定延时
await page.waitForTimeout(2000);
```

### 数据处理流

遵循 **采集 → 清洗 → 持久化** 三阶段模式：

1. **采集阶段** ：`execute()` 内通过 `http.getAll()` 或 route 拦截获取原始数据
2. **清洗阶段** ：调用 `DataCleaner` 或专用 Parser 将原始数据转为结构化 Match 对象
3. **持久化阶段** ：调用 `writer.saveJSON()` / `saveStandardOutputs()` 写入磁盘

```javascript
async execute(ctx) {
  const { page, http, writer, logger } = ctx;
  // 1. 采集
  await page.goto(url);
  const rawData = http.getAll();
  // 2. 清洗
  const cleaner = new DataCleaner();
  cleaner.processRequests(rawData, 'myscript');
  // 3. 持久化
  writer.saveJSON('matches.json', cleaner.toJSON(), 'myscript');
}
```

### 错误处理

```javascript
async execute(ctx) {
  try {
    // 主逻辑
    await page.waitForSelector('#data-table', { timeout: 10000 });
  } catch (err) {
    ctx.logger.error('页面元素未找到', { error: err.message });
    // 优雅降级：返回部分结果而非崩溃
    return { success: false, error: err.message };
  }
}
```

- 关键操作必须 try/catch
- 非核心功能失败时提供降级方案
- 外部调用设置超时

### 模块职责单一

- **config**：声明式配置，不含逻辑
- **execute(ctx)**：编排采集主流程
- **onRequest(ctx, req)**：辅助日志/监控，不处理核心业务
- **onResponse(ctx, req, res)**：辅助日志/监控，或处理小规模实时数据

避免在 onRequest/onResponse 中执行重量级操作。

### 使用 saveStandardOutputs 统一写盘

```javascript
const { saveStandardOutputs } = require('../utils/script-utils');

saveStandardOutputs(writer, 'myscript', {
  result,           // 运行结果对象，自动存为 <name>_result.json
  resultName: 'myscript_result.json',  // 可选，默认 '<subdir>_result.json'
  cookies: cookies, // Cookie 列表，存为 cookies.json
  requests: reqs,   // 请求列表，存为 requests/ 子目录
});
```
