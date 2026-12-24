// =====================================================================
//  말로 길 찾기 — 문장에서 조건을 찾고, 조건에 맞는 길을 골라요
//
//  순서: 문장 읽기(parse) → 조건을 어긴 길 빼기(filter) → 더 나은 길이 있는 길 빼기(파레토) → 점수 매기기
//  AI 를 부르지 않아요. 낱말 규칙과 계산만 써서 서버도 비용도 들지 않고, 같은 말에는 늘 같은 답이 나와요.
//  대신 규칙에 없는 표현은 못 알아들어요 → 못 알아들은 말(unexplained)을 화면에 그대로 알려 줘요.
//
//  ※ ai-research 의 파이썬 실험 코드(algorithms/)를 그대로 옮긴 거예요. 한쪽을 고치면 다른 쪽도 고쳐요.
//    (둘이 같은 답을 내는지: ai-research/tests/test_matches_wish.py)
// =====================================================================
(function (root) {
  const re = (src, flags) => new RegExp(src, flags);
  const at = (src, s) => re(`^(?:${src})`).exec(s); // 맨 앞부터 맞는지
  const W = '[\\w가-힣]'; // 자바스크립트의 \w 에는 한글이 없어요

  // ── 1. 숫자 읽기: '천오백' → 1500, '서른다섯' → 35, '1,500' → 1500 ──
  const NATIVE = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };
  const NATIVE10 = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40, 쉰: 50, 예순: 60 };
  const SINO = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
  const SINO_U = { 십: 10, 백: 100, 천: 1000 };
  const NUM = '(?:\\d[\\d,]*(?:\\.\\d+)?(?:\\s*[만천백]\\s*\\d*)*'
    + '|(?:열|스물|스무|서른|마흔|쉰|예순)?\\s?(?:하나|한|두|둘|세|셋|네|넷|다섯|여섯|일곱|여덟|아홉)'
    + '|(?:열|스물|스무|서른|마흔|쉰|예순)'
    + '|[일이삼사오육칠팔구십백천만]+)';
  function koNumber(raw) {
    const s = raw.replace(/[\s,]/g, '');
    if (!s) return null;
    if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
    if (s in NATIVE) return NATIVE[s];
    for (const [k, v] of Object.entries(NATIVE10)) {
      if (s === k) return v;
      if (s.startsWith(k) && s.slice(k.length) in NATIVE) return v + NATIVE[s.slice(k.length)];
    }
    let total = 0; let section = 0; let digit = null; let ok = false;
    for (const tok of s.match(/\d+(?:\.\d+)?|./g) || []) {
      if (/^\d/.test(tok)) digit = Number(tok);
      else if (tok in SINO) digit = SINO[tok];
      else if (tok in SINO_U) { section += (digit === null ? 1 : digit) * SINO_U[tok]; digit = null; }
      else if (tok === '만') { total += ((section + (digit || 0)) || 1) * 10000; section = 0; digit = null; }
      else return null;
      ok = true;
    }
    return ok ? total + section + (digit || 0) : null;
  }

  const DURATION = `(?:(?<h>${NUM})\\s*시간(?:\\s*(?<half>반)|\\s*(?<m>${NUM})\\s*분)?|(?<m2>${NUM})\\s*분|(?<hh>반\\s*시간))`;
  const CLOCK = `(?<ch>${NUM})\\s*시(?!간)(?:\\s*(?:반|${NUM}\\s*분))?`;
  const MONEY = `(?<won>${NUM})\\s*원`;
  const DIST = `(?<d>${NUM})\\s*(?<u>km|킬로미터|킬로|m|미터)(?![a-z])`;
  const COUNT = `(?<c>${NUM})\\s*(?:번|회|차례)`;
  function minutesOf(g) {
    if (g.hh) return 30;
    if (g.h) {
      const h = koNumber(g.h);
      return h === null ? null : Math.trunc(h * 60 + (g.half ? 30 : g.m ? koNumber(g.m) || 0 : 0));
    }
    const v = koNumber(g.m2);
    return v === null ? null : Math.trunc(v);
  }

  // ── 2. 이동수단과 태도(싫다 / 좋다) ──
  const MODE_WORDS = {
    bicycle: '자전거|따릉이',
    bus: '(?:마을|광역|시내|직행)?버스',
    subway: '지하철|전철|\\d호선',
    walk: '걸어서|걸어\\s?가|도보로|걷기로',
    car: '자동차|자가용|승용차|차로\\s?(?=가|이동)|(?<![가-힣])차(?=[는를도]\\s)',
  };
  const NEG = '빼고|빼\\s?줘|빼\\s?고|제외|말고|싫|못\\s?[타태탈]|안\\s?[타탈]|타지\\s?(?:않|못|말)|불가|안\\s?돼|안\\s?되|'
    + '고장|무서|무섭|위험|금지|질색|도둑|무리|힘들|피하|없어|없는|없이|곤란|어려';
  const POS = '타고\\s?싶|타고\\s?갈|좋아|좋을|좋겠|좋은|선호|위주|이용하고\\s?싶|로\\s?가고\\s?싶|편해|편하|원해';
  // 폭설을 뜻하는 말. "눈이 너무 부셔"는 날씨가 아니라서, 뒤에 오다·내리다·쌓이다가 있을 때만 봐요
  const HEAVY_SNOW = `폭설|눈보라|함박눈|펑펑\\s?눈|눈이?\\s?(?:(?:진짜|정말|지금)\\s?)?(?:(?:펑펑|많이|엄청${W}{0,2}|너무|잔뜩|심하게)\\s?)+`
    + '(?:와|왔|온|올|오(?:고|네|는|니|면|던|거|잖)|내[리려렸린]|쏟아|쌓)';
  // 날씨 · 짐 · 부상처럼 자전거를 타기 어려운 상황
  const BIKE_HARD = `${HEAVY_SNOW}|비가\\s?[오와내]|비\\s?[오와]|눈이\\s?[오와내]|짐이\\s?많|짐\\s?때문|폭우|우박|소나기|태풍|빙판|`
    + '깁스|목발|휠체어|(?:팔|다리|발목|무릎)\\S?\\s?(?:\\S+\\s){0,2}?(?:다쳐|다쳤|다친|부러|삐|쓸\\s?수\\s?없)';
  const BIKE_OK_NOW = '그쳤|그친|멈췄|나았'; // "비가 왔는데 그쳤어"처럼 끝난 상황

  // ── 3. 가장 중요하게 여기는 것 ──
  const PRIORITY_WORDS = {
    carbon: '친환경|탄소|환경(?!승)|지구|온실가스|배출',
    time: '빨리|빠르게|빠른|빠르|급해|급한|서둘|서두르|시간이\\s?없|촉박|최단\\s?시간',
    cost: '아끼|아껴|싸게|싼|저렴|돈이\\s?부족|돈이\\s?없|돈을\\s?적게|가성비',
    walk: '덜\\s?걷|많이\\s?걷|오래\\s?걷|걷기\\s?싫|걷기\\s?힘|적게\\s?걷|다리가\\s?아|다리를\\s?다|발목|발이\\s?아|못\\s?걷|못\\s?걸',
    transfer: `(?:환승|갈아타${W}*)\\s?(?:횟수)?\\S{0,3}\\s?(?:적|줄|최소|덜)|덜\\s?갈아`,
  };
  const SUPER = '최대한|가장|제일|무조건|최우선|최소';
  const NOT_CARE = '상관\\s?없|신경\\s?안|안\\s?중요|괜찮|늦어져도|걸려도';
  const FILLER = `최대한|가장|제일|안에${W}*|안으로|이내${W}*|이하${W}*|넘게|요금${W}*|비용${W}*|돈[은이]?|시간[은이]?|거리는?|걷는|할래|안|`
    + `오늘${W}*|나[는도]?|저[는도]?|내가|제가|그냥|좀|조금|더|꼭|이번${W}*|평소${W}*|지금|`
    + `학교${W}*|집${W}*|회사${W}*|학원${W}*|역${W}*|도착${W}*|가[고야자면는]?|갈${W}*|가고|싶${W}*|해|해줘|줘|돼|해야|`
    + `추천${W}*|알려${W}*|길${W}*|경로${W}*|있${W}*|수|것|거|건|걸${W}*|다른|정도|쯤|으로|로|이면|했으면|`
    + `좋${W}*|괜찮${W}*|아무${W}*|부탁${W}*|찾아${W}*|하고|하[는면]${W}*|될${W}*|되${W}*|때문${W}*`;
  const COMPLEX = '(?<!까)지만|는데|대신|보다|차라리|평소|아니면|(?<=[가-힣])면\\s|거나|라도|려고|느라|아파|어서\\s|아서\\s|해서\\s|와서\\s';
  // "30분 안에", "2천원 넘으면 안 돼"처럼 그 숫자가 상한이라는 표시
  const CAP = '\\s*(?:정도|쯤)?\\s*(?:안에|안으로|안쪽|이내|이하|내로|내에|미만|까지|밖에|뿐|'
    + '(?:을|를|은|이)?\\s*(?:넘|초과)\\S*\\s*\\S{0,6}\\s*(?:안|않|싫|못|말|곤란)|'
    + '(?:을|를|은|이)?\\s*안\\s*넘|보다\\s*(?:더|비싸|오래)\\S*\\s*\\S{0,6}\\s*(?:안|싫|못|곤란))';
  const MAX_BEFORE = '최대\\s*$';

  // 문장 → { conditions, unexplained, confident }
  //  조건은 두 가지: 꼭 지킬 것(시간 · 요금 · 걷기 · 환승 상한, 뺄 수단) / 되도록 맞출 것(좋아하는 수단, 가장 중요한 것)
  function parse(text) {
    const t = String(text).normalize('NFC').trim();
    const c = {
      max_time_minutes: null, max_delay_minutes: null, max_cost_won: null, max_walk_m: null, max_walk_minutes: null,
      max_transfers: null, excluded_modes: [], preferred_modes: [], priority: 'none', needs_clarification: false,
    };
    const used = []; // 알아들은 글자 자리
    let found = false;
    const hit = (a, b) => { used.push([a, b]); found = true; };
    const after = (pos, n = 14) => t.slice(pos, pos + n);
    const before = (pos, n = 14) => t.slice(Math.max(0, pos - n), pos);
    const span = (m) => [m.index, m.index + m[0].length];

    // (1) 시각("8시 40분까지"): 언제 출발하는지 몰라서 남은 시간을 계산할 수 없어요 → 되물어요
    const clocks = [];
    for (const m of t.matchAll(re(CLOCK, 'g'))) { clocks.push(span(m)); c.needs_clarification = true; hit(...span(m)); }

    // (2) 시간(분): 걷는 시간 / 늦어도 되는 시간 / 전체 시간을 앞뒤 낱말로 구분
    for (const m of t.matchAll(re(DURATION, 'g'))) {
      const [a, b] = span(m);
      if (clocks.some(([x, y]) => x <= a && a < y)) continue;
      const v = minutesOf(m.groups);
      if (v === null) continue;
      if (at('\\s*(?:정도|쯤)?\\s*(?:까지)?(?:은|는)?\\s*(?:더\\s*(?:늦|걸)|늦어져도|늦어도|늦게|늦는)', after(b))) {
        c.max_delay_minutes = v;
        hit(a, b + at('\\s*\\S*(?:\\s*(?:늦|걸)\\S*)?', after(b))[0].length);
      } else if (/걷|걸어|도보/.test(before(a, 10)) || at('\\s*\\S{0,4}\\s*(?:만\\s*|못\\s*|안\\s*)?(?:걷|걸[어을으]|도보)', after(b))) {
        c.max_walk_minutes = v; hit(a, b);
      } else if (at(CAP, after(b, 20)) || re(MAX_BEFORE).test(before(a)) || at('\\s*(?:넘게|이상)\\s*\\S*\\s*\\S*\\s*(?:안|싫|못|곤란)', after(b, 20))) {
        c.max_time_minutes = c.max_time_minutes === null ? v : Math.min(v, c.max_time_minutes); hit(a, b);
      }
    }
    // (3) 요금
    for (const m of t.matchAll(re(MONEY, 'g'))) {
      const v = koNumber(m.groups.won); const [a, b] = span(m);
      if (v !== null && (at(CAP, after(b, 20)) || /밖에|뿐/.test(after(b)) || re(MAX_BEFORE).test(before(a)))) { c.max_cost_won = Math.trunc(v); hit(a, b); }
    }
    // (4) 걷는 거리
    for (const m of t.matchAll(re(DIST, 'gi'))) {
      const v = koNumber(m.groups.d);
      if (v !== null && /걷|걸|도보/.test(t)) { c.max_walk_m = Math.trunc(v * (/^[k킬]/i.test(m.groups.u) ? 1000 : 1)); hit(...span(m)); }
    }
    // (5) 환승 횟수
    for (const m of t.matchAll(re(`환승|갈아타${W}*|갈아탈`, 'g'))) {
      const [a, b] = span(m); const tail = after(b, 16);
      const n = re(`${COUNT}(?!에)`).exec(tail); // "한 번에 가는"의 '한 번'은 횟수 제한이 아니에요
      const neg = at('\\S{0,3}\\s*(?:거|것|건)?\\s*\\S?\\s*(?:없이|없는|없었|안\\s?하|하기\\s?싫|싫|못|말고|불가)', tail);
      if (neg && !(n && n.index < neg[0].length)) {
        c.max_transfers = 0; hit(a, b + neg[0].length);
        for (const x of t.matchAll(/한\s?번에/g)) used.push(span(x));
      } else if (n && koNumber(n.groups.c) !== null) {
        const end = n.index + n[0].length;
        c.max_transfers = at('\\s*도\\s*(?:안|하지|싫)', tail.slice(end)) ? 0 : Math.trunc(koNumber(n.groups.c));
        hit(a, b + end);
      }
    }
    const direct = /한\s?번에\s?가/.exec(t);
    if (c.max_transfers === null && direct) { c.max_transfers = 0; hit(...span(direct)); }

    // (6) 이동수단: 낱말 뒤쪽에서 싫다 / 좋다를 찾아요
    const exc = new Set(); const pre = new Set(); let unsureMode = false;
    const words = Object.entries(MODE_WORDS)
      .flatMap(([mode, rx]) => [...t.matchAll(re(rx, 'g'))].map((m) => [...span(m), mode]))
      .sort((x, y) => x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : 1));
    words.forEach(([a, b0, mode], i) => {
      // 다음 수단이 나오기 전까지만 봐요. "자전거랑 버스는 빼고"처럼 나열하면 함께 봐요
      let end = t.length; let last = b0;
      for (const [a2, b2] of words.slice(i + 1)) {
        if (!/^\s*(?:랑|이랑|과|와|하고|나|이나|,|·)\s*$/.test(t.slice(last, a2))) { end = a2; break; }
        last = b2;
      }
      const clause = t.slice(last, Math.min(end, last + 18));
      const neg = re(`(?:${NEG})(?!\\S*\\s*(?:건|것은|게)?\\s*아[니닌])`).exec(clause);
      const pos = re(POS).exec(clause);
      if (neg && (!pos || neg.index < pos.index)) { exc.add(mode); hit(a, last + neg.index + neg[0].length); }
      else if (pos || (mode === 'walk' && /좋|싶/.test(clause))) { pre.add(mode); hit(a, last + (pos ? pos.index + pos[0].length : 0)); }
      else { used.push([a, last]); unsureMode = true; }
    });
    const hard = re(BIKE_HARD).exec(t); const over = re(BIKE_OK_NOW).test(t);
    if (hard && !pre.has('bicycle') && !over) { exc.add('bicycle'); hit(...span(hard)); }
    c.excluded_modes = [...exc].sort();
    c.preferred_modes = [...pre].filter((m) => !exc.has(m)).sort();

    // (7) 가장 중요한 것: '최대한' 같은 말이 가까우면 먼저, 아니면 뒤에 나온 말 (한국어는 중심이 뒤에 와요)
    let best = null;
    for (const [name, rx] of Object.entries(PRIORITY_WORDS)) {
      for (const m of t.matchAll(re(rx, 'g'))) {
        const [a, b] = span(m); const tail = after(b, 12);
        used.push([a, b]);
        if (at('\\s*(?:길|경로)?보다', tail)) continue; // "제일 빠른 길보다 10분"은 비교 기준이에요
        if (re(NOT_CARE).test(tail) && !/더|줄/.test(tail)) continue;
        const s = re(SUPER).test(before(a, 10) + tail.slice(0, 6)) ? 2 : 0;
        if (!best || s > best.s || (s === best.s && a > best.at)) best = { s, at: a, name, span: [a, b] };
      }
    }
    const snow = re(HEAVY_SNOW).exec(t);
    if (best && !(best.name === 'transfer' && c.max_transfers !== null)) { c.priority = best.name; hit(...best.span); }
    // 폭설이면 되도록 덜 걷는 길. 금지가 아니라서 "빨리"처럼 직접 말한 것이 있으면 그걸 따라요
    else if (snow && !pre.has('walk') && !over) { c.priority = 'walk'; hit(...span(snow)); }

    // (8) "늦으면 안 돼"인데 몇 분인지 없음 → 숫자를 지어내지 않고 되물어요
    const late = /늦으면\s?안|지각/.exec(t);
    if (late) { hit(...span(late)); if (c.max_time_minutes === null) c.needs_clarification = true; }

    // 얼마나 알아들었는지
    const unexplained = [];
    for (const w of t.matchAll(/\S+/g)) {
      const [a, b] = span(w); const word = w[0].replace(/[.,!?~…]/g, '');
      if (!word || used.some(([x, y]) => x < b && a < y) || re(`^(?:${FILLER})$`).test(word)) continue;
      unexplained.push(word);
    }
    const cues = re(COMPLEX).test(t);
    const turn = /(?<!까)지만|평소|대신|차라리|아니면|보다\s/.test(t);
    const confident = !(unsureMode || unexplained.length >= 2 || (unexplained.length && cues) || turn || (unexplained.length && !found));
    return { conditions: c, unexplained, confident };
  }

  // ── 조건을 어긴 길 빼기 ──
  //  값을 모르는 길(예: 요금 미상)은 '지켰다'고 치지 않고 unknown 으로 따로 둬요
  const WALK_M_PER_MIN = 75; // 앱의 걷기 속도 4.5km/h
  function walkLimit(c) {
    const l = [c.max_walk_m, c.max_walk_minutes === null ? null : c.max_walk_minutes * WALK_M_PER_MIN].filter((v) => v !== null);
    return l.length ? Math.min(...l) : null;
  }
  function checkRoute(r, c, cap) {
    const limits = [['minutes', c.max_time_minutes], ['minutes', cap], ['fare_won', c.max_cost_won], ['walk_m', walkLimit(c)], ['transfers', c.max_transfers]];
    const broken = limits.filter(([k, max]) => max !== null && r[k] !== null && r[k] > max + 1e-9).map(([k]) => k)
      .concat(c.excluded_modes.filter((m) => r.modes.includes(m)));
    const unknown = limits.filter(([k, max]) => max !== null && r[k] === null).map(([k]) => k);
    return { status: broken.length ? 'violated' : unknown.length ? 'unknown' : 'ok', why: [...new Set(broken.length ? broken : unknown)] };
  }
  function filterRoutes(routes, c) {
    let cap = null;
    if (c.max_delay_minutes !== null) { // "10분 늦어도 돼" = 다른 조건을 지키는 길 중 가장 빠른 길 + 10분
      const usable = routes.filter((r) => checkRoute(r, c, null).status !== 'violated').map((r) => r.minutes);
      if (usable.length) cap = Math.min(...usable) + c.max_delay_minutes;
    }
    const checks = Object.fromEntries(routes.map((r) => [r.route_id, checkRoute(r, c, cap)]));
    return { ok: routes.filter((r) => checks[r.route_id].status === 'ok'), checks };
  }

  // ── 파레토: 시간 · 탄소 · 요금 · 걷기 · 환승이 모두 같거나 더 나은 다른 길이 있으면 고를 이유가 없어요 ──
  function dominates(a, b, prefer) {
    let better = false;
    for (const k of ['minutes', 'emission_g', 'fare_won', 'walk_m', 'transfers']) {
      if (a[k] === null || b[k] === null || a[k] > b[k] + 1e-9) return false;
      if (a[k] < b[k] - 1e-9) better = true;
    }
    if (prefer(a) !== prefer(b)) { if (!prefer(a)) return false; better = true; }
    return better;
  }

  // ── 점수: 탄소 50 · 시간 30 · 요금 10 · 선호 10. 가장 중요하다고 말한 것이 있으면 그걸 80으로 올려요 ──
  const BASE = { C: 50, T: 30, P: 10, U: 10 };
  const TERM = { carbon: 'C', time: 'T', cost: 'P', walk: 'U', transfer: 'U' };
  function weightsFor(priority) {
    const term = TERM[priority];
    if (!term) return BASE;
    return Object.fromEntries(Object.entries(BASE).map(([k, v]) => [k, k === term ? 80 : (v * 20) / (100 - BASE[term])]));
  }
  // 후보 중 가장 좋은 값 1, 가장 나쁜 값 0 (모두 같으면 1)
  function normalize(values) {
    const known = values.filter((v) => v !== null);
    const lo = Math.min(...known); const hi = Math.max(...known);
    return values.map((v) => (v === null ? null : hi - lo < 1e-9 ? 1 : (hi - v) / (hi - lo)));
  }
  function scoreRoutes(routes, c) {
    const col = (k) => normalize(routes.map((r) => r[k]));
    const C = col('emission_g'); const T = col('minutes'); const P = col('fare_won'); const walk = col('walk_m'); const trans = col('transfers');
    const w = weightsFor(c.priority);
    return routes.map((r, i) => {
      const parts = [];
      if (c.preferred_modes.length) parts.push(c.preferred_modes.some((m) => r.modes.includes(m)) ? 1 : 0);
      if (c.priority === 'walk') parts.push(walk[i]);
      if (c.priority === 'transfer') parts.push(trans[i]);
      const U = !parts.length ? 1 : parts.includes(null) ? null : parts.reduce((a, b) => a + b, 0) / parts.length;
      const known = Object.entries({ C: C[i], T: T[i], P: P[i], U }).filter(([, v]) => v !== null);
      const sum = known.reduce((s, [k]) => s + w[k], 0); // 모르는 값은 빼고 남은 가중치로 100점을 만들어요
      return {
        route_id: r.route_id, minutes: r.minutes,
        score: sum ? (known.reduce((s, [k, v]) => s + w[k] * v, 0) / sum) * 100 : -1,
        // 가장 중요하다는 값을 모르는 길은 뒤로 (주차비를 모르는 길을 '제일 싼 길'이라고 하지 않게)
        blind: !!TERM[c.priority] && !known.some(([k]) => k === TERM[c.priority]),
      };
    }).sort((a, b) => a.blind - b.blind || b.score - a.score || a.minutes - b.minutes || (a.route_id < b.route_id ? -1 : 1));
  }

  // 길 목록 + 조건 → { picks: 추천 순서(맨 앞이 추천), worse: 더 나은 길이 있어 뺀 길 수, checks: 길마다 지켰는지 }
  //  길 하나의 모양: { route_id, minutes, emission_g, fare_won, walk_m, transfers, modes } (모르는 값은 null)
  function recommend(routes, c) {
    const { ok, checks } = filterRoutes(routes, c);
    const prefer = (r) => c.preferred_modes.some((m) => r.modes.includes(m));
    const front = new Set(ok.filter((b) => !ok.some((a) => a !== b && dominates(a, b, prefer))).map((r) => r.route_id));
    const scores = scoreRoutes(ok, c);
    return { picks: scores.filter((s) => front.has(s.route_id)), worse: ok.length - front.size, checks, scores };
  }

  const api = { parse, recommend, walkLimit };
  if (typeof module !== 'undefined') module.exports = api; // 테스트용 (node)
  else root.PureunWish = api;
}(typeof window !== 'undefined' ? window : globalThis));
