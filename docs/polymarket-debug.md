# Polymarket 赔率解析调试手册

## 架构背景

Polymarket 足球赛事数据的完整链路：

```
SSR HTML (__NEXT_DATA__)
 ├── dehydratedState.queries[]   → React Query 快照（联赛列表、赛事ID）
 ├── initialState (zlib 压缩)    → Redux state（赛事详情、市场、赔率价格）
 └── collectionPageSchemaData    → SEO JSON-LD（赛事清单、队名）

CLOB API (运行时)
 ├── clob.polymarket.com/books?token_ids           → 订单簿（bids/asks）
 └── clob.polymarket.com/last-trades-prices        → 最新成交价

WebSocket (实时)
 ├── sports-api.polymarket.com/ws                   → 比分更新
 ├── ws-live-data.polymarket.com/                   → 交易记录
 └── ws-subscriptions-frontend-clob.../ws/market    → 订单簿实时更新
```

**关键发现**：赔率不需要等 WS 实时推送，SSR 的 Redux state 中已包含所有市场的最新 `outcomePrices`。

---

## Redux State 结构（解压后）

顶层键（`Object.keys(state)`）：

| 键 | 结构 | 说明 |
|---|---|---|
| `status` | `string` | `"success"` |
| `sportSlug` | `string` | `"soccer"` |
| `games` | `object` | 键 = 赛事 slug, 值 = 比赛状态、时间 |
| `events` | `object` | **核心** — 赛事详情，含 markets 数组 |
| `teams` | `object` | 键 = 赛事 slug, 值 = 主客队信息 |
| `marketsSections` | `object` | 键 = 赛事 slug, 值 = 市场分区配置 |

### events[slug].markets[] 关键字段

```json
{
  "id": "2082097",
  "question": "Will Liverpool FC win on 2026-05-09?",
  "outcomePrices": ["0.525", "0.475"],     // ← YES/NO 价格
  "negRiskSportsMarketType": "home",        // ← home/draw/away
  "clobTokenIds": [
    "315248371628531069149...",              // ← 与 CLOB API 关联的 token ID
    "107244654557114018123..."
  ],
  "bestBid": 0.52,
  "bestAsk": 0.53,
  "lastTradePrice": 0.53
}
```

### 赔率转换公式

```
赔率 = 1 / outcomePrices[0]  (YES 价格)
反赔率 = 1 / 赔率
```

示例：`outcomePrices[0] = "0.525"` → `1 / 0.525 = 1.90`

---

## 常用调试方法

### 1. 保存 Redux state 结构到文件

在 `injectCLOBPrices()` 中插入：

```javascript
const fs = require('fs');
const debugPath = require('path').join('data', 'polymarket', '_debug_state.json');
fs.writeFileSync(debugPath, JSON.stringify({
  topKeys: Object.keys(state).slice(0, 30),
  sampleEvent: state.events[Object.keys(state.events)[0]],
}, null, 2));
```

### 2. 检查 eventSlugMap 匹配情况

```javascript
const eventSlugs = Object.keys(state.events);
const matchSlugs = Object.keys(parser._eventSlugMap);
const matched = matchSlugs.filter(s => eventSlugs.includes(s));
console.log({ totalEvents: eventSlugs.length, totalMatches: matchSlugs.length, matched: matched.length });
```

### 3. 解压 initialState 到 JSON 文件

```javascript
const parser = new PolymarketParser();
const state = parser._decompressState(compressedString);
require('fs').writeFileSync('debug.json', JSON.stringify(state, null, 2));
```

### 4. 搜索嵌套对象中的关键字段

```javascript
parser._searchState(state, '', (obj, path) => {
  if (obj.outcomeTokenIds) {
    console.log(path, '→ outcomeTokenIds:', obj.outcomeTokenIds);
  }
});
```

### 5. 查看 CLOB 完整响应

保存一次完整的 `requests_*.json`，从中提取 `clob.polymarket.com` 的请求体（body）和响应体（responseBody）。

---

## 已知数据特征

| 特征 | 说明 |
|---|---|
| 赔率精度 | `outcomePrices` 是 strings，需 `parseFloat` |
| 价格范围 | 0.01 ~ 0.99，代表 YES 概率 |
| NegRisk 市场 | `negRisk = true`，赔率=1/YES价格，直接对应胜/平/负 |
| 2-outcome 市场 | outcomePrices = [yes, no]，negRiskSportsMarketType 指明 home/draw/away |
| 比赛匹配键 | `events` 和 `_eventSlugMap` 都用 赛事 slug（如 `epl-liv-che-2026-05-09`） |
| initialState 压缩 | zlib 序列化后 base64（URL-safe），首字节特征 `0x78, 0x9C` |

---

## 常见问题排查

### Q: 赔率全是 null
- 检查 `injectCLOBPrices()` 是否在 `parseSSRData()` **之后**调用
- 检查 SSR 中 `initialState` 是否存在且长度 > 100
- 解压后检查 `state.events` 是否存在
- 检查 `_eventSlugMap` 的 key 与 `events` 的 key 是否匹配
- 注意：`injectCLOBPrices` 依赖的 `eventSlugMap` 是由 `parseSSRData` 填充的，如果 SSR 数据结构变化导致 `parseSSRData` 返回空数组，就不会有匹配

### Q: 解压 initialState 失败
- 确认压缩算法：尝试 zlib（先），失败后尝试 LZ-String
- 检查 base64 填充：URL-safe base64 需转回标准 base64（`-`→`+`，`_`→`/`），再补 `=` 填充

### Q: 赔率不准
- `outcomePrices[0]` 是 YES 价格，但 NegRisk 市场直接对应球队胜负
- 使用 `negRiskSportsMarketType` 判断是 home/draw/away
- 浮点数精度误差正常，`parseFloat((1 / price).toFixed(2))` 已做处理
