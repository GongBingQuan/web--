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
| `waitUntil` | string | `'networkidle'` | 页面加载策略 |
| `collectCookies` | boolean | `true` | 是否采集 Cookie |
| `windowVars` | string[] | 内置默认值 | 采集的页面变量列表 |
| `httpFilter` | function | 全放行 | `(url) => boolean` 过滤需监听的请求 |

## context(ctx) 属性

| 属性 | 类型 | 说明 |
|------|------|------|
| `page` | Page | Playwright Page 实例 |
| `http` | HttpCollector | HTTP 请求/响应采集器 |
| `cookies` | CookieCollector | Cookie 采集器 |
| `capture` | function | `(key, value)` 记录自定义指标 |
| `writer` | DataWriter | 数据/日志写入器 |
| `logger` | object | 结构化日志 `{ info, warn, error, debug }` |
| `traceId` | string | 当前执行链路 ID |

## 钩子函数

- **onRequest(ctx, req)**: 每次匹配的 HTTP 请求发起时触发
- **onResponse(ctx, req, res)**: 每次匹配的 HTTP 响应收到时触发

## DataWriter 方法

| 方法 | 用途 | 写入目录 |
|------|------|----------|
| `saveJSON(name, data, subdir?)` | 保存 JSON 数据 | `data/<script>/` |
| `saveText(name, text, subdir?)` | 保存文本文件 | `data/<script>/` |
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
