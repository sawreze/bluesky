// 말로 길 찾기(wish.js) 검사 — 실행: node test/wish.test.cjs
const assert = require('assert');
const { parse, recommend } = require('../wish.js');
const cond = (t) => Object.fromEntries(Object.entries(parse(t).conditions).filter(([, v]) => v !== null && v !== false && v !== 'none' && !(Array.isArray(v) && !v.length)));

assert.deepStrictEqual(cond('환승 없이 갈래'), { max_transfers: 0 });
assert.deepStrictEqual(cond('10분 늦어도 탄소 적게'), { max_delay_minutes: 10, priority: 'carbon' });
assert.deepStrictEqual(cond('자전거는 빼고 이천원 안 넘게'), { max_cost_won: 2000, excluded_modes: ['bicycle'] });
assert.deepStrictEqual(cond('눈이 펑펑 와'), { excluded_modes: ['bicycle'], priority: 'walk' });
assert.deepStrictEqual(cond('눈이 너무 부셔'), {}); // 날씨가 아니에요
assert.deepStrictEqual(cond('8시까지 가야 해'), { needs_clarification: true }); // 숫자를 지어내지 않고 되물어요
assert.deepStrictEqual(parse('유모차를 끌고 가').unexplained, ['유모차를', '끌고']);

const R = (route_id, minutes, emission_g, fare_won, walk_m, transfers, modes) => ({ route_id, minutes, emission_g, fare_won, walk_m, transfers, modes });
const routes = [
  R('지하철', 49, 77, 1950, 349, 2, ['bus', 'subway']),
  R('느린 지하철', 51, 80, 1950, 350, 2, ['bus', 'subway']), // 모든 면에서 '지하철'보다 못해요
  R('버스', 68, 496, 1500, 770, 0, ['bus']),
  R('차', 42, 507, null, 36, 2, ['car', 'subway']), // 요금을 몰라요
];
const best = (t) => { const r = recommend(routes, parse(t).conditions); return r.picks.length ? r.picks[0].route_id : null; };
assert.strictEqual(best('환승 없이 갈래'), '버스');
assert.strictEqual(best('탄소 적게'), '지하철');
assert.strictEqual(best('제일 싸게'), '버스'); // 요금을 모르는 차를 '제일 싼 길'이라고 하지 않아요
assert.strictEqual(best('환승 없이 30분 안에'), null); // 조건을 몰래 바꾸지 않아요
assert.strictEqual(recommend(routes, parse('2천원 이하').conditions).checks['차'].status, 'unknown');
assert.strictEqual(recommend(routes, parse('자동차 빼고').conditions).worse, 1);
console.log('wish.js 검사 통과');
