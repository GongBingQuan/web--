/**
 * 赔率格式转换工具
 *
 * 支持格式：
 *   price      — Polymarket 默认价格 (0.00 ~ 1.00)
 *   decimal    — 欧洲小数赔率 (1.00 ~ ∞)
 *   american   — 美式赔率 (±100 ~ ±∞)
 *   fractional — 英式分数赔率 (e.g. 1/4, 19/1)
 */

/**
 * 概率 → 小数赔率
 */
function probToDecimal(prob) {
  if (prob === null || prob === undefined || prob <= 0) return null;
  return parseFloat((1 / prob).toFixed(2));
}

/**
 * 概率 → 美式赔率
 */
function probToAmerican(prob) {
  if (prob === null || prob === undefined || prob <= 0) return null;
  if (prob >= 0.5) {
    return Math.round(-100 * prob / (1 - prob));
  }
  return Math.round(100 * (1 - prob) / prob);
}

/**
 * 概率 → 分数赔率（最简整数比）
 */
function probToFractional(prob) {
  if (prob === null || prob === undefined || prob <= 0) return null;
  const num = 1 - prob;
  const den = prob;
  const gcdVal = gcd(Math.round(num * 10000), Math.round(den * 10000));
  const n = Math.round(num * 10000) / gcdVal;
  const d = Math.round(den * 10000) / gcdVal;
  return `${n}/${d}`;
}

function gcd(a, b) {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) { [a, b] = [b, a % b]; }
  return a;
}

/**
 * 概率 → 百分比
 */
function probToPercent(prob) {
  if (prob === null || prob === undefined) return null;
  return parseFloat((prob * 100).toFixed(1));
}

/**
 * 根据指定格式格式化赔率
 *
 * @param {number|null} prob - Polymarket 原始价格 (0~1)
 * @param {string} format - price | decimal | american | fractional | percent
 * @returns {string} 格式化后的赔率字符串
 */
function formatOdds(prob, format = 'price') {
  if (prob === null || prob === undefined) return '-';

  switch (format) {
    case 'decimal': {
      const d = probToDecimal(prob);
      return d !== null ? d.toFixed(2) : '-';
    }
    case 'american': {
      const a = probToAmerican(prob);
      return a !== null ? (a > 0 ? `+${a}` : `${a}`) : '-';
    }
    case 'fractional': {
      const f = probToFractional(prob);
      return f !== null ? f : '-';
    }
    case 'percent': {
      const p = probToPercent(prob);
      return p !== null ? `${p}%` : '-';
    }
    case 'price':
    default:
      return prob.toFixed(3);
  }
}

const FORMAT_LABELS = {
  price: '概率',
  decimal: '小数',
  american: '美式',
  fractional: '分数',
  percent: '百分比',
};

module.exports = {
  probToDecimal,
  probToAmerican,
  probToFractional,
  probToPercent,
  formatOdds,
  FORMAT_LABELS,
};
