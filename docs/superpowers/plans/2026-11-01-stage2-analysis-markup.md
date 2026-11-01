# Этап 2: аналитика и разметка на графике — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Пакет `core` с алгоритмами SMC и пробоя уровней; сервер присылает разметку вместе со свечами и пересчитывает её на закрытии бара; браузер рисует слои разметки с переключателями.

**Architecture:** `core` — чистые детерминированные функции `(candles, settings) → объекты разметки`, собранные в `analyze()`. Сервер вызывает `analyze()` для рабочего и старшего таймфрейма графика. Браузер переводит разметку в примитивы Lightweight Charts v5.

**Tech Stack:** как в этапе 1; новых зависимостей нет.

**Spec:** `docs/superpowers/specs/2026-11-01-smart-money-scanner-design.md` (раздел 4, раздел 7 — слои графика, раздел 9).

**Предусловие:** этап 1 выполнен (`docs/superpowers/plans/2026-11-01-stage1-foundation-live-chart.md`), фикстуры `core/test/fixtures/real/*.json` сняты.

## Global Constraints

- Анализ только по свечам с `closed: true`; незакрытая свеча в `analyze()` отбрасывается.
- Все допуски — в долях ATR(14) по Уайлдеру на текущем таймфрейме.
- Значения по умолчанию (`DEFAULT_ANALYSIS`):
  - swing: внешняя `N = 10`, внутренняя `N = 3`;
  - пробой структуры: `breakBy: 'close'` (опция `'wick'`);
  - OB: зона `'wick'` (опция `'body'`), не более 5 непробитых на сторону;
  - FVG: минимальный размер `0.1 × ATR`;
  - EQH/EQL: допуск `0.1 × ATR`;
  - уровни: lookback 300 свечей, допуск кластера `0.25 × ATR`, минимум 3 касания;
  - поджатие: ≥ 3 последовательных swing-точки, ATR ниже, чем 20 свечей назад, расстояние ≤ `1 × ATR`;
  - пробой уровня: закрытие дальше `0.1 × ATR`, RVOL ≥ 2 (объём / SMA объёма 20 предыдущих свечей);
  - ложный пробой: возврат закрытием за уровень в течение 3 свечей;
  - Фибоначчи: 0.236, 0.382, 0.5, 0.618, 0.705, 0.786; OTE 0.62–0.79; равновесие 0.5.
- `core` не импортирует ничего, кроме `@sm/shared`. Никаких `Date.now()` и случайности.
- Время объектов — миллисекунды open time свечи.
- Индексы свечей в объектах не передаются в браузер — только время и цены.

## Review Focus

1. **Короткая история** (новый листинг, меньше 14 свечей или меньше `2N+1`) — `analyze()` возвращает пустые или частичные списки без исключений. → Task 9, тест `handles short history`.
2. **Нулевой ATR** (свечи с `high === low`, мёртвый рынок) — допуски равны 0, никаких `NaN`/`Infinity` в результатах и деления на ноль в RVOL. → Task 9, тест `no NaN on flat candles`; Task 7, тест `rvol with zero average volume is 0`.
3. **Незакрытая последняя свеча** в данных — не влияет на разметку. → Task 9, тест `ignores unclosed candle`.
4. **Добавление новой свечи** — прошлые свинги, пробои, OB и FVG не исчезают и не сдвигаются (меняется только статус и границы заполнения FVG). Уровни и Фибоначчи — текущее состояние и могут пересчитываться. → Task 9, тест `does not repaint history`.
5. **Старший таймфрейм совпадает с рабочим или младше** — сервер не считает `htfMarkup`, клиент ничего лишнего не рисует. → Task 10, тест `skips htf when not higher`.

---

### Task 1: Типы разметки, пакет `core`, ATR и хелперы тестов

**Files:**
- Modify: `package.json` (добавить `core` в `workspaces`)
- Create: `shared/src/markup.ts` (реэкспорт из `shared/src/index.ts`)
- Create: `core/package.json`, `core/tsconfig.json`, `core/src/index.ts`, `core/src/settings.ts`, `core/src/atr.ts`
- Create: `core/test/helpers.ts`
- Test: `core/test/atr.test.ts`

**Interfaces:**
- Produces (`@sm/shared`):
  - `type Dir = 'bull'|'bear'`; `type Scope = 'external'|'internal'`
  - `interface SwingPoint { time: number; price: number; kind: 'high'|'low'; scope: Scope }`
  - `interface StructureBreak { type: 'BOS'|'CHoCH'; dir: Dir; scope: Scope; price: number; swingTime: number; breakTime: number }`
  - `interface Zone { kind: 'OB'|'FVG'; dir: Dir; top: number; bottom: number; startTime: number; status: 'active'|'tested'|'broken'|'filled'; endTime?: number }`
  - `interface LiquidityPool { kind: 'EQH'|'EQL'|'PDH'|'PDL'|'PWH'|'PWL'; price: number; times: number[]; status: 'open'|'swept'|'broken'; sweptTime?: number }`
  - `interface Level { price: number; side: 'resistance'|'support'; touches: number; strength: number; firstTime: number; lastTouchTime: number; compression: boolean; breakout?: { time: number; dir: Dir; false: boolean } }`
  - `interface FibGrid { from: { time: number; price: number }; to: { time: number; price: number }; levels: { ratio: number; price: number }[]; ote: [number, number]; equilibrium: number }`
  - `interface Markup { swings: SwingPoint[]; breaks: StructureBreak[]; orderBlocks: Zone[]; fvgs: Zone[]; liquidity: LiquidityPool[]; levels: Level[]; fib: FibGrid | null }`
- Produces (`@sm/core`):
  - `interface AnalysisSettings` с полями раздела Global Constraints; `const DEFAULT_ANALYSIS: AnalysisSettings`
  - `function atr(candles: readonly Candle[], period?: number): number[]` — длина равна длине входа; первые `period - 1` значений `NaN`; первое значение — SMA true range, дальше по Уайлдеру.
- Produces (`core/test/helpers.ts`): `bars(rows: Array<[o: number, h: number, l: number, c: number, v?: number]>, tfMs?: number): Candle[]` — `time = i × tfMs` (по умолчанию 60 000), `volume` по умолчанию 1, `closed: true`.

- [ ] **Step 1: Написать падающий тест** `atr matches wilder`: 15 свечей с известным true range (например, все `TR = 2`, затем одна с `TR = 16`) → `atr[13] === 2`, `atr[14] === (2 × 13 + 16) / 14`; `atr[0..12]` — `NaN`.
- [ ] **Step 2:** `npx vitest run core` → FAIL.
- [ ] **Step 3:** Реализовать типы, `settings.ts`, `atr.ts`, `helpers.ts`.
- [ ] **Step 4:** Тест → PASS.
- [ ] **Step 5:** Коммит `feat(core): markup types, settings, ATR`.

---

### Task 2: Swing-точки

**Files:** Create `core/src/swings.ts`; Test `core/test/swings.test.ts`

**Interfaces:**
- Produces: `function findSwings(candles: readonly Candle[], n: number, scope: Scope): (SwingPoint & { index: number })[]` — по возрастанию `index`.

Правило: high на `i` — swing high, если `high[i] > high[j]` для всех `j ∈ [i−n, i−1]` и `high[i] ≥ high[j]` для всех `j ∈ [i+1, i+n]`; нужен `i − n ≥ 0` и `i + n ≤ last`. Low — зеркально.

- [ ] **Step 1: Написать падающие тесты:**
  - `finds high and low with n=2` — ряд highs `[1,2,5,2,1,3,1]` → swing high на индексе 2; lows аналогично.
  - `requires n candles on the right` — пик на предпоследней свече не возвращается.
  - `equal highs on the right do not cancel` — `[1,5,5,1,1]`, `n=1`: swing на индексе 1, не на 2.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(core): swing points`.

---

### Task 3: BOS / CHoCH

**Files:** Create `core/src/structure.ts`; Test `core/test/structure.test.ts`

**Interfaces:**
- Consumes: `findSwings`.
- Produces: `function detectStructure(candles: readonly Candle[], swings: (SwingPoint & { index: number })[], n: number, opts: { breakBy: 'close'|'wick' }): { breaks: (StructureBreak & { swingIndex: number; breakIndex: number })[]; trend: Dir | null }`

Алгоритм: проход по свечам `i`. Swing с индексом `k` становится известен на свече `k + n` и заменяет текущий непробитый swing своего вида. На свече `i > k + n`: если `close[i]` (или `high[i]` при `'wick'`) `>` текущего swing high → пробой вверх: `CHoCH`, если `trend === 'bear'`, иначе `BOS`; `trend = 'bull'`; swing high помечается пробитым и больше не используется. Вниз — зеркально. `scope` берётся из swing-точек.

- [ ] **Step 1: Написать падающие тесты:**
  - `first break is BOS and sets trend`.
  - `break against trend is CHoCH`.
  - `break with trend is BOS`.
  - `swing is broken only once` — две свечи подряд выше swing high → один пробой.
  - `wick mode breaks on high` — тень выше, закрытие ниже: `'close'` → нет пробоя, `'wick'` → пробой.
  - `unconfirmed swing is not used` — пробой swing-точки раньше `k + n + 1` не регистрируется.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(core): BOS/CHoCH detection`.

---

### Task 4: Order Blocks

**Files:** Create `core/src/orderBlocks.ts`; Test `core/test/orderBlocks.test.ts`

**Interfaces:**
- Consumes: результат `detectStructure`.
- Produces: `function findOrderBlocks(candles: readonly Candle[], breaks: (StructureBreak & { swingIndex: number; breakIndex: number })[], opts: { zone: 'wick'|'body'; maxPerSide: number }): Zone[]`
- Produces (общий хелпер, `core/src/impulse.ts`): `function impulseOrigin(candles: readonly Candle[], b: { dir: Dir; swingIndex: number; breakIndex: number }): number` — для бычьего пробоя индекс минимального low на `[swingIndex, breakIndex]`, для медвежьего — максимального high. Используется и в Task 8.

Выбор блока: на отрезке `[origin, breakIndex]` последняя свеча с `close < open` (для бычьего) или `close > open` (для медвежьего); если нет — свеча `origin`. `startTime` — время этой свечи. Статус после `breakIndex`: бычий — `tested`, когда `low ≤ top`; `broken`, когда `close < bottom` (`endTime` = время свечи). Медвежий — зеркально. В результат — не более `maxPerSide` непробитых на сторону (самые свежие) плюс пробитые не возвращаются.

- [ ] **Step 1: Написать падающие тесты:**
  - `picks last bearish candle before bullish break`.
  - `falls back to origin candle when no opposite candle`.
  - `body zone uses open/close`.
  - `marks tested then broken` — пробитый блок отсутствует в результате.
  - `keeps at most 5 per side`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(core): order blocks`.

---

### Task 5: FVG

**Files:** Create `core/src/fvg.ts`; Test `core/test/fvg.test.ts`

**Interfaces:**
- Produces: `function findFvgs(candles: readonly Candle[], atrValues: number[], opts: { minAtr: number }): Zone[]`

На `i ≥ 2`: бычий, если `low[i] > high[i−2]` и `low[i] − high[i−2] ≥ minAtr × atr[i]` (при `atr[i]` = `NaN` разрыв пропускается); зона `top = low[i]`, `bottom = high[i−2]`, `startTime = time[i−1]`. Далее для `j > i`: если `low[j] < top` → `top = max(bottom, low[j])`, статус `tested`; если `low[j] ≤ bottom` → `filled`, `endTime`. Медвежий — зеркально. Заполненные не возвращаются.

- [ ] **Step 1: Написать падающие тесты:** `detects bullish gap`, `detects bearish gap`, `skips gap smaller than 0.1 ATR`, `partial fill shrinks zone`, `full fill removes zone`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(core): fair value gaps`.

---

### Task 6: Ликвидность

**Files:** Create `core/src/liquidity.ts`; Test `core/test/liquidity.test.ts`

**Interfaces:**
- Produces: `function findLiquidity(candles: readonly Candle[], swings: (SwingPoint & { index: number })[], atrValues: number[], opts: { eqTolAtr: number; tfMs: number }): LiquidityPool[]`

- **EQH:** соседние по времени swing high `a`, `b` (внутренние и внешние вместе, дубликаты по индексу убрать) с `|pa − pb| ≤ eqTolAtr × atr[b]` и без свечи между ними с `high > max(pa, pb)`. Цена пула — `max(pa, pb)`; цепочка из 3+ равных точек — один пул. EQL — зеркально.
- **PDH/PDL:** хай/лоу предыдущего UTC-дня относительно последней свечи; только при `tfMs < 86 400 000`. **PWH/PWL:** предыдущая неделя (с понедельника UTC); при `tfMs < 604 800 000`.
- **Статус** по свечам после формирования пула: верхний пул — `swept`, если `high > price` и `close ≤ price` (`sweptTime`); `broken`, если `close > price`. Нижний — зеркально. `broken` не возвращаются.

- [ ] **Step 1: Написать падающие тесты:** `groups equal highs within tolerance`, `does not group when higher high between`, `previous day high/low from 1h candles`, `marks sweep on wick and close back inside`, `drops broken pool`, `no daily pools on 1d timeframe`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(core): liquidity pools and sweeps`.

---

### Task 7: Пробойные уровни, поджатие, пробой

**Files:** Create `core/src/levels.ts`, `core/src/rvol.ts`; Test `core/test/levels.test.ts`

**Interfaces:**
- Produces:
  - `function rvol(candles: readonly Candle[], i: number, period: number): number` — `volume[i] / SMA(volume[i−period..i−1])`; `0`, если истории меньше `period` или среднее равно 0.
  - `function findLevels(candles: readonly Candle[], internalSwings: (SwingPoint & { index: number })[], atrValues: number[], opts: LevelOpts): Level[]`, где `LevelOpts = { lookback; tolAtr; minTouches; compressionSwings; compressionAtrBars; compressionDistAtr; breakoutAtr; breakoutRvol; rvolPeriod; falseBreakBars }`

Алгоритм:
1. Взять внутренние swing-точки с `index ≥ last − lookback`; `tol = tolAtr × atr[last]`.
2. Отсортировать по цене; жадно собирать кластеры: точка входит в кластер, пока `price − clusterMin ≤ tol`. Кластер с `≥ minTouches` точек — уровень; цена — медиана.
3. `side`: `resistance`, если цена уровня `>` `close[last]`, иначе `support`. `strength = touches × max(0.1, 1 − (last − lastTouchIndex) / lookback)`.
4. Поджатие (сопротивление): последние `compressionSwings` swing low после `firstTime` уровня строго растут, `atr[last] < atr[last − compressionAtrBars]`, `0 ≤ price − close[last] ≤ compressionDistAtr × atr[last]`. Поддержка — swing high строго падают, расстояние зеркально.
5. Пробой: первая свеча `j > lastTouchIndex` с `close[j] > price + breakoutAtr × atr[j]` (вверх) или `< price − …` (вниз) и `rvol(j) ≥ breakoutRvol`. `false = true`, если в следующие `falseBreakBars` свечей закрытие вернулось за `price`. После пробоя `side` определяется по направлению пробоя: сломанное сопротивление становится поддержкой.
6. Результат отсортирован по `strength` по убыванию.

- [ ] **Step 1: Написать падающие тесты:**
  - `clusters three touches into one level`.
  - `ignores cluster with two touches`.
  - `ignores swings outside lookback`.
  - `detects compression under resistance`.
  - `no compression when lows not rising`.
  - `breakout requires rvol 2` — пробой при RVOL 1.5 не регистрируется, при 2.5 — регистрируется.
  - `false breakout when close returns within 3 bars`.
  - `rvol with zero average volume is 0`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(core): breakout levels and compression`.

---

### Task 8: Фибоначчи

**Files:** Create `core/src/fib.ts`; Test `core/test/fib.test.ts`

**Interfaces:**
- Consumes: `impulseOrigin` (Task 4), внешние пробои из `detectStructure`.
- Produces: `function buildFib(candles: readonly Candle[], externalBreaks: (StructureBreak & { swingIndex: number; breakIndex: number })[], ratios: number[], ote: [number, number]): FibGrid | null`

Последний внешний пробой; `from` — свеча `impulseOrigin` (её low для бычьего, high для медвежьего); `to` — экстремум от `breakIndex` до последней свечи (max high для бычьего). Уровень коррекции: `to.price − (to.price − from.price) × ratio`. `equilibrium` — уровень 0.5. Нет внешних пробоев — `null`.

- [ ] **Step 1: Написать падающие тесты:** `bullish grid from origin low to highest high` (from 100, to 200 → 0.618 = 138.2, `ote` = `[138, 121]` в ценах, equilibrium 150), `bearish grid mirrored`, `null without external break`, `extends to new extreme after break`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(core): fibonacci grid`.

Примечание: в `FibGrid.ote` хранятся **цены** границ зоны OTE, а не коэффициенты.

---

### Task 9: `analyze()` и проверки на реальных данных

**Files:** Create `core/src/analyze.ts` (экспорт из `core/src/index.ts`); Test `core/test/analyze.test.ts`

**Interfaces:**
- Produces: `function analyze(candles: readonly Candle[], tf: Timeframe, settings?: AnalysisSettings): Markup` — отбрасывает незакрытые свечи; вызывает `atr`, `findSwings` (внешние и внутренние), `detectStructure` для обоих уровней, `findOrderBlocks` (оба уровня, объединённый список), `findFvgs`, `findLiquidity`, `findLevels`, `buildFib`; убирает служебные поля `index`/`swingIndex`/`breakIndex`.

- [ ] **Step 1: Написать падающие тесты:**
  - `handles short history` — 0, 5 и 20 свечей → без исключений, `fib === null`, массивы определены.
  - `no NaN on flat candles` — 300 свечей с `high === low === 100` → `JSON.stringify(markup)` не содержит `null` в числовых полях; рекурсивная проверка всех чисел на `Number.isFinite`.
  - `ignores unclosed candle` — результат на `[...c, unclosed]` равен результату на `c`.
  - `does not repaint history` — на реальной фикстуре `BTCUSDT-15m` для каждого `n` из `[800, 900, 1000]`: каждый swing и break из `analyze(c[0..n])` присутствует в `analyze(c[0..n+50])` с тем же `time`/`price`/`type`; каждый OB и FVG из первого либо присутствует во втором с тем же `startTime`, `dir`, `bottom` (бычий) / `top` (медвежий), либо отсутствует, потому что перешёл в `broken`/`filled`.
  - `smoke on real fixtures` — для всех файлов `core/test/fixtures/real/*.json`: без исключений, `breaks.length > 0`, `levels.length > 0`, все числа конечны, время в `[first.time, last.time]`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS (`npx vitest run core`).
- [ ] **Step 5:** Коммит `feat(core): analyze pipeline`.

---

### Task 10: Разметка в API сервера

**Files:**
- Modify: `shared/src/types.ts` (сообщения), `server/src/api.ts`, `server/src/chartFeed.ts`
- Test: `server/test/api.test.ts`

**Interfaces:**
- Consumes: `analyze`, `Markup`, `ChartFeed` (этап 1).
- Produces:
  - `GET /api/chart?symbol&tf&htf` → `{ symbol, tf, candles, markup: Markup, htf?: Timeframe, htfMarkup?: Markup }`; `htf` необязателен.
  - `ClientMsg.subscribeChart` получает `htf?: Timeframe`.
  - Новый `ServerMsg`: `{ type: 'markup'; symbol: string; tf: Timeframe; markup: Markup; htfMarkup?: Markup }` — отправляется после каждого закрытого бара рабочего или старшего таймфрейма.
  - `function isHigherTf(htf: Timeframe, tf: Timeframe): boolean` в `shared/src/timeframe.ts`.

- [ ] **Step 1: Написать падающие тесты:**
  - `returns markup with candles`.
  - `returns htf markup when htf is higher` — `tf=5m&htf=1h` → `htfMarkup` определён; фид загружал обе пары.
  - `skips htf when not higher` — `tf=1h&htf=15m` и `tf=1h&htf=1h` → `htfMarkup` отсутствует, второй загрузки нет.
  - `pushes markup on closed bar only` — незакрытый бар → только `bar`; закрытый → `bar` и `markup`.
  - `isHigherTf('1h','15m') === true`, `isHigherTf('15m','15m') === false`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(server): markup in chart API`.

---

### Task 11: Слои разметки в браузере

**Files:**
- Create: `web/src/chart/drawables.ts`, `web/src/chart/primitives/RectPrimitive.ts`, `web/src/chart/primitives/SegmentPrimitive.ts`, `web/src/chart/overlay.ts`, `web/src/ui/layers.ts`
- Modify: `web/src/chart/ChartView.ts`, `web/src/main.ts`, `web/src/ui/header.ts`
- Test: `web/test/drawables.test.ts`

**Interfaces:**
- Consumes: `Markup`, `ServerMsg.markup`, `GET /api/chart` с `htf`.
- Produces:
  - `type LayerId = 'levels'|'structure'|'ob'|'fvg'|'liquidity'|'fib'`
  - `type Drawable = { kind: 'rect'; t1: number; t2: number | null; top: number; bottom: number; color: string; label?: string } | { kind: 'segment'; t1: number; t2: number | null; price: number; color: string; dash?: boolean; width?: number; label?: string } | { kind: 'marker'; time: number; position: 'above'|'below'; text: string; color: string }`; `t2 = null` — до правого края.
  - У каждого варианта `Drawable` есть поле `tooltip: string` — тип, время образования (локальное время), статус, например `'OB bull · 12:45 · tested'`.
  - `function markupToDrawables(m: Markup, layers: ReadonlySet<LayerId>, opts: { htf: boolean }): Drawable[]`
  - `function hitTest(d: readonly Drawable[], time: number, price: number, pricePerPixel: number): Drawable | undefined` — `rect` попадает, если точка внутри; `segment` — если `time` в диапазоне и `|price − d.price| ≤ 4 × pricePerPixel`; при нескольких — последний в списке. Подсказка показывается по `chart.subscribeCrosshairMove`.
  - `class Overlay { constructor(series: ISeriesApi<'Candlestick'>); render(d: Drawable[]): void }` — прямоугольники и отрезки через `attachPrimitive`, маркеры через `createSeriesMarkers`.
  - Переключатели слоёв и выбор старшего таймфрейма в шапке; состояние в `localStorage` (try/catch); по умолчанию все слои включены, `htf = '1h'`.

Правила отрисовки (цвета для тёмной темы):

| Объект | Drawable |
|---|---|
| Level | `segment` от `firstTime` до края, `width = 1 + min(touches, 5) / 2`, цвет сопротивления `#ef9a9a`, поддержки `#80cbc4`, `label = '×' + touches`; при `compression` — дополнительный `rect` высотой `0.1%` цены (штриховка-полоса) у уровня; пробой — `marker` `'⇑'`/`'⇓'`, ложный — `'✕'` |
| StructureBreak | `segment` от `swingTime` до `breakTime`, `dash` для внутренней структуры, `label` = `'BOS'`/`'CHoCH'` |
| OB | `rect` от `startTime` до `endTime ?? null`; бычий `rgba(38,166,154,0.25)`, медвежий `rgba(239,83,80,0.25)`; `tested` — прозрачность 0.12 |
| FVG | `rect`; бычий `rgba(66,165,245,0.2)`, медвежий `rgba(255,167,38,0.2)` |
| Liquidity | `segment` `dash` от `times[0]` до `sweptTime ?? null`, `label` = `kind`; снятие — `marker` `'$'` |
| Fib | `segment` на каждый уровень от `from.time` до края с `label` коэффициента; `rect` OTE `rgba(255,213,79,0.12)` |
| HTF | те же объекты для уровней, OB и FVG с прозрачностью × 0.5 и префиксом `label` `'HTF '` |

- [ ] **Step 1: Написать падающие тесты:**
  - `maps order block to rect with end`.
  - `omits disabled layers`.
  - `level width grows with touches and caps at 5`.
  - `htf drawables are prefixed and only for levels/ob/fvg`.
  - `sweep produces marker`.
  - `hitTest finds rect under cursor`, `hitTest finds segment within 4 px`, `hitTest returns undefined outside`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать `drawables.ts`, затем примитивы, `Overlay`, переключатели → **Step 4:** PASS.
- [ ] **Step 5:** Ручная проверка: `npm run dev`, BTCUSDT 15m при `htf = 1h` — видны уровни с числом касаний, BOS/CHoCH, OB, FVG, пулы ликвидности, сетка Фибоначчи; каждый переключатель скрывает свой слой; после перезагрузки страницы слои сохраняются; на закрытии свечи разметка обновляется без мерцания графика.
- [ ] **Step 6:** Коммит `feat(web): markup layers on chart`.
