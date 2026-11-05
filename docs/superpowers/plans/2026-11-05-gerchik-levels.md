# Уровни по Герчику — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** заменить нынешние уровни пробоя на уровни по методике Герчика (сильные с 1d/4h + рабочие), с настраиваемым допуском касания, и рисовать их на большом графике.

**Architecture:** новый модуль `core/src/gerchik/` — ключевые точки, события уровня (касания, ложные пробои, пробой), сбор видов и силы, отбор для графика; поджатие переезжает в `core/src/squeeze.ts` и строится к выбранным уровням. `analyze` получает 1d, 4h и `tolPct`; сервер всегда грузит tf + 4h + 1d и принимает `tol`; клиент перестаёт слать `htf`, добавляет поле «Допуск, %» и рисует сильные уровни толще с подписью.

**Tech Stack:** TypeScript strict ESM, Vitest, Fastify, Vite, lightweight-charts v5.

**Spec:** `docs/superpowers/specs/2026-11-05-gerchik-levels-design.md`

## Global Constraints

- Допуск: `tolPct` по умолчанию 0.05, диапазон 0.01–0.5 (вне диапазона или не число → 0.05); абсолютный `tol = price × tolPct / 100`; почти-касание — не дошла меньше чем `3 × tol`.
- Ключевая точка — фрактал N = 2; ATR(14) ТФ-источника.
- Излом: уход ≥ 1.5 ATR; паранормальная свеча: размах ≥ 2 × ATR; лимитный: ≥ 3 касания подряд (допускается 1 свеча без касания между); исторический: ≥ 2 ключевые точки одной стороны.
- База силы: излом 4, исторический 3, зеркальный 3, лимитный 3, паранормальный 2; формула 4.4 спецификации; круглость ×1.2; максимум 10.
- Круглая цена: шаг `s = 10^(floor(log10 p) − 1)`, кратна `s`, `s/2` или `s/4` в пределах допуска.
- Отбор: сильные — до 2 над и 2 под ценой, сила ≥ 4; рабочие — до 2 над и 2 под, сила ≥ 3, в пределах 6 ATR рабочего ТФ; рабочий ближе допуска к сильному не рисуется, а даёт сильному +1 касание.
- Источники: 1m/5m/15m/1h → сильные из 1d и 4h; 4h → из 1d; 1d → сильных нет.
- Подпись сильного: `D · излом · ×3 · ЛП 2` (префикс `D` или `4h`); рабочего — без префикса. Толщина: сильный 2.5 px, рабочий 1.25 px.
- localStorage: `sm.levels.tol`. Поле «Допуск, %» в шапке рядом с «Фибо».
- Виды пишутся по-русски: `'излом' | 'исторический' | 'зеркальный' | 'лимитный' | 'паранормальный'`.

## Review Focus

- Монета с ценой меньше 0.001 (шаг цены 1e-7): допуск, круглость и подписи не ломаются (тест в Task 2: `roundness and tolerance work for sub-cent prices`).
- Пустые или короткие данные 4h/1d (новый листинг): нет сильных уровней, нет исключений (тест в Task 4: `analyze without daily or 4h candles`).
- Уровень пробит и сразу возвращён одной свечой (ложный пробой) против пробоя закрытием на 2 допусках — граница определена (тест в Task 1: `close exactly at tolerance is not a break`).
- Изменение допуска при открытом графике: подписка WS и запрос истории используют один и тот же `tol`, разметка после закрытой свечи не возвращается к 0.05 (тест в Task 5: `markup pushes keep the subscription tol`).
- Почти одинаковые 4h и 1d уровни дают один сильный уровень, а не два рядом (тест в Task 3: `4h and 1d levels within tolerance merge`).

---

### Task 1: Ключевые точки и события уровня

**Files:**
- Create: `core/src/gerchik/keyPoints.ts`, `core/src/gerchik/levelEvents.ts`
- Test: `core/test/gerchik/keyPoints.test.ts`, `core/test/gerchik/levelEvents.test.ts`

**Interfaces:**
- Produces:
  - `interface KeyPoint { index: number; time: number; price: number; kind: 'high' | 'low' }`
  - `findKeyPoints(candles: readonly Candle[], n = 2): KeyPoint[]` — экстремум не обновлён `n` свечами слева и справа; по времени.
  - `breakAway(candles: readonly Candle[], kp: KeyPoint, tol: number): number` — наибольший уход цены от точки (в цене) после неё, пока цена не вернулась к точке ближе `tol` (или до конца данных).
  - `tolOf(price: number, tolPct: number): number`.
  - `interface LevelEvents { touches: number[]; nearTouches: number[]; falseBreaks: number[]; brokenAt: number | null }` (индексы свечей).
  - `scanLevel(candles: readonly Candle[], from: number, price: number, side: 'resistance' | 'support', tol: number, nearMult = 3): LevelEvents` — свечи `from+1…` до пробоя включительно: пробой — закрытие дальше `tol` за уровнем; ложный пробой — экстремум дальше `tol`, закрытие не дальше `tol`; касание — экстремум в пределах `tol`; почти-касание — экстремум не дошёл меньше чем `nearMult × tol`.

- [ ] **Step 1: Тесты** (через `bars()`/`hl()` из `core/test/helpers.ts`):
  - `key points need 2 lower highs on each side`; `equal neighbouring highs are not key points`.
  - `breakAway measures the move before the price returns` — пик 110, уход до 100, возврат к 110 → 10.
  - `scanLevel counts touches, near touches and false breaks` — сопротивление 100, tol 0.05: свечи с high 100.03 (касание), 99.88 (почти), 100.2 с close 99.9 (ложный), close 100.2 (пробой, `brokenAt` = её индекс, дальше не считаем).
  - `close exactly at tolerance is not a break` — close = 100.05 при tol 0.05 → не пробой.
  - `support mirrors resistance` — те же случаи для поддержки.
- [ ] **Step 2:** `npx.cmd vitest run core/test/gerchik` — FAIL (модули отсутствуют).
- [ ] **Step 3:** реализация двух модулей.
- [ ] **Step 4:** тот же запуск — PASS.
- [ ] **Step 5: Коммит** `feat(core): Gerchik key points and level events`.

### Task 2: Виды уровней, сила, круглость

**Files:**
- Modify: `shared/src/markup.ts` (тип `Level`)
- Create: `core/src/gerchik/findLevels.ts`
- Test: `core/test/gerchik/findLevels.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `Level` (shared): добавить `kind: LevelKind; source: Timeframe; strong: boolean; falseBreaks: number; nearTouches: number; round: boolean`; удалить `breakout`; `strength` — 0–10. `type LevelKind = 'излом' | 'исторический' | 'зеркальный' | 'лимитный' | 'паранормальный'`, экспорт из shared.
  - `interface GerchikOpts { tolPct: number; fractalN: number; breakAwayAtr: number; paranormalAtr: number; nearMult: number; atrPeriod: number }`.
  - `findGerchikLevels(candles: readonly Candle[], tf: Timeframe, opts: GerchikOpts): { live: Level[]; brokenPrices: number[] }` — `live`: непробитые и зеркальные (сторона по текущей роли) после слияния кандидатов в пределах допуска (вид — с наибольшей базой, остальные виды в `tags`; события суммируются по объединённой цене через `scanLevel`); `brokenPrices` — пробитые незеркальные (для ретеста Фибо). `source = tf`, `strong = false`.
  - `isRound(price: number, tol: number): boolean`; `levelStrength(l: { kind; touches; nearTouches; falseBreaks; longTail: boolean; newExtreme: boolean; round }): number`.
- [ ] **Step 1: Тесты:**
  - по одному на вид: `trend reversal level after a 1.5 ATR move`, `move under 1.5 ATR is not a reversal`, `historical level needs two key points at one price`, `limit level needs three hits in a row without a breach`, `a breach by one tick beyond tolerance cancels a limit level`, `paranormal candle levels need confirmation`, `broken level that holds from the other side becomes mirror and flips side`.
  - `merged candidates keep the strongest kind and tag the others`.
  - `strength formula` — излом, 3 касания, 1 почти, 2 ЛП, длинный хвост, новый экстремум, круглый → `min(10, (4 + 1.5 + 0.25 + 2 + 0.5 + 0.5) × 1.2) = 10`; без круглости → 8.75.
  - `round prices` — 80000, 79500, 79750 круглые при p≈80 000; 79630 — нет; 0.0025 и 0.00125 — круглые.
  - `roundness and tolerance work for sub-cent prices` — свечи около 0.00004512: уровни находятся, цены конечные, `round` булево.
  - `broken levels are returned as brokenPrices`.
- [ ] **Step 2:** `npx.cmd vitest run core/test/gerchik` — новые FAIL.
- [ ] **Step 3:** реализация; виды строятся из `findKeyPoints` + свечей, события — `scanLevel` с `tolOf(price, tolPct)`.
- [ ] **Step 4:** PASS; `npm.cmd run typecheck` покажет ошибки потребителей `breakout` — их чинит Task 4 (до этого коммитить можно: проверка типов в Step 4 только для `shared` и `core/src/gerchik`).
- [ ] **Step 5: Коммит** `feat(core): Gerchik level kinds and strength`.

### Task 3: Отбор для графика и поджатие к уровням

**Files:**
- Create: `core/src/gerchik/selectLevels.ts`, `core/src/squeeze.ts`
- Test: `core/test/gerchik/selectLevels.test.ts`, `core/test/squeeze.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `selectLevels(price: number, atrWorking: number, strong: readonly Level[], working: readonly Level[], tolPct: number): Level[]` — правила отбора из Global Constraints; сильные помечены `strong: true`, префикс источника (`D`/`4h`) первым в `tags`; итог по цене.
  - `mergeStrong(daily: readonly Level[], h4: readonly Level[], tolPct: number): Level[]` — 4h в пределах допуска от дневного сливается в дневной (касания и ЛП суммируются, сила пересчитывается).
  - `applySqueezes(candles: readonly Candle[], atrValues: readonly number[], swings: readonly IndexedSwing[], levels: readonly Level[], opts: SqueezeOpts, tolPct: number): Level[]` — для уровня, к которому сходятся swing-точки (правила прежнего `findSqueezes`: ≥ `minTouches` касаний свингами, последнее не старше `recentBars`, сходящиеся точки, границы целы, цена в пределах `distAtr`), заполняет `compression`, `compressionPoints`, `compressionStart`. `interface SqueezeOpts { bars: number; minSwings: number; distAtr: number; recentBars: number; minTouches: number }` со значениями прежних `squeezeBars 60, squeezeMinSwings 2, squeezeDistAtr 1.5, squeezeRecentBars 20, squeezeMinTouches 3`.
- [ ] **Step 1: Тесты:**
  - `two strong and two working per side, nearest first`; `strong below strength 4 and working below 3 are dropped`; `working level further than 6 ATR is dropped`;
  - `working level near a strong one is folded into it` — сильный получает +1 касание, рабочего нет в выдаче;
  - `4h and 1d levels within tolerance merge`;
  - `squeeze attaches to the level the swings converge on`; `no squeeze when a wick pierced the level`; `XRP 4h regression: no squeeze after price undercut the rising lows` (фикстура `XRPUSDT-4h.json`, перенести из `analyze.test.ts`).
- [ ] **Step 2:** FAIL. **Step 3:** реализация (логику треугольника перенести из `breakoutLevels.ts`, горизонталь — цена уровня, допуск — `tolOf`). **Step 4:** PASS.
- [ ] **Step 5: Коммит** `feat(core): level selection and squeezes on Gerchik levels`.

### Task 4: `analyze` на новых уровнях, удаление старых модулей

**Files:**
- Modify: `core/src/analyze.ts`, `core/src/settings.ts`, `core/src/fib.ts` (только `findRetest` принимает `number[]`)
- Delete: `core/src/breakoutLevels.ts`, `core/src/keyLevels.ts`, `core/src/levels.ts`, `core/src/rvol.ts` и тесты `breakoutLevels`, `keyLevels`, `levels`
- Test: `core/test/analyze.test.ts`, `core/test/fib.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `analyze(candles, tf, s = DEFAULT_ANALYSIS, ctx: { daily?: readonly Candle[]; h4?: readonly Candle[]; tolPct?: number } = {}): Markup`; `DEFAULT_ANALYSIS.gerchik: Omit<GerchikOpts, 'tolPct'> & { tolPct: number }` = `{ tolPct: 0.05, fractalN: 2, breakAwayAtr: 1.5, paranormalAtr: 2, nearMult: 3, atrPeriod: 14 }`, `DEFAULT_ANALYSIS.squeeze: SqueezeOpts`; удалить `levels`, `breakoutLevels`. `findRetest(fib, prices: readonly number[])`.
- Источники по Global Constraints: сильные = `mergeStrong(daily → findGerchikLevels(…,'1d'), h4 → findGerchikLevels(…,'4h'))` с учётом ТФ графика (на 4h — только 1d; на 1d — нет).
- [ ] **Step 1: Тесты** в `analyze.test.ts`: `levels come from 1d, 4h and the working timeframe` (рабочий 15m, синтетические 1d/4h с явным изломом → в выдаче `strong` с `tags[0] === 'D'`); `4h chart takes strong levels from 1d only`; `analyze without daily or 4h candles` (нет сильных, без исключений); `tolPct changes touch counts`; сохранить `ignores unclosed candle`, `does not repaint history`, `smoke on real fixtures`, `no NaN on flat candles`. Убрать тесты, завязанные на `breakout`, `PDH` и старые уровни.
- [ ] **Step 2:** FAIL. **Step 3:** переписать `analyze`, удалить старые модули. **Step 4:** `npx.cmd vitest run core` и `npm.cmd run typecheck` — core PASS (ошибки server/web чинят Tasks 5–6).
- [ ] **Step 5: Коммит** `feat(core): analyze builds Gerchik levels; remove old level modules`.

### Task 5: Сервер — 1d + 4h и допуск

**Files:**
- Modify: `shared/src/types.ts` (`subscribeChart { symbol; tf; tol?: number }`, без `htf`), `shared/src/timeframe.ts` (удалить `autoHtf`, если больше не используется), `server/src/api.ts`
- Test: `server/test/api.test.ts`

**Interfaces:**
- Produces: `GET /api/chart?symbol&tf&tol` → `{ symbol, tf, candles, markup }`; `clampTol(v: unknown): number` в `server/src/api.ts` (экспорт для теста); пары графика `[tf, '4h', '1d']` без повторов, для 1d → `['1d']`, для 4h → `['4h','1d']`.
- [ ] **Step 1: Тесты:** `chart loads tf, 4h and 1d` (15m → `['15m','4h','1d']`); `4h and 1d charts do not load twice`; `tol is clamped` (`clampTol('abc') = 0.05`, `clampTol(0.001) = 0.05`, `clampTol(0.2) = 0.2`, `clampTol(1) = 0.05`); `markup pushes keep the subscription tol` (subscribeChart с `tol: 0.3` → `markup` после закрытой свечи посчитан с 0.3: проверить через шпион `analyze`-обёртки или через разное число касаний на синтетике). Убрать тесты про `htf`.
- [ ] **Step 2:** FAIL. **Step 3:** реализация. **Step 4:** `npx.cmd vitest run server` — PASS.
- [ ] **Step 5: Коммит** `feat(server): charts use 4h and 1d levels with a tolerance parameter`.

### Task 6: Клиент — допуск, подписи и толщина уровней

**Files:**
- Modify: `web/src/api.ts`, `web/src/chart/chartController.ts`, `web/src/main.ts`, `web/src/ui/layers.ts` (поле допуска), `web/src/chart/drawables.ts`, `web/src/styles.css`
- Test: `web/test/drawables.test.ts`, `web/test/chartController.test.ts`

**Interfaces:**
- Consumes: Task 5 (`tol`), shared `Level`.
- Produces: `fetchChart(symbol, tf, tol)`; `ChartController.openChart(symbol, tf)` с `deps.tol(): number`; `loadTol(): number` / `renderTolControl(el, onChange(tol: number))` в `web/src/ui/layers.ts` (поле `type=number`, min 0.01, max 0.5, step 0.01, сохранение в `sm.levels.tol`, при изменении — переоткрыть текущий график); `levelLabel(l: Level): string`.
- [ ] **Step 1: Тесты** `drawables.test.ts`: `strong level label and width` (`D · излом · ×3 · ЛП 2`, ширина 2.5); `working level label has no timeframe prefix and is thinner` (1.25); `tooltip lists kind, source, touches, near touches, false breaks and strength`; `false breaks are omitted from the label when zero`. `chartController.test.ts`: запросы и подписка получают `tol` из `deps.tol()`.
- [ ] **Step 2:** FAIL. **Step 3:** реализация. **Step 4:** `npx.cmd vitest run` и `npm.cmd run typecheck` — всё PASS.
- [ ] **Step 5: Проверка вживую** (после изменений перезапуск dev-сервера не нужен, кроме случая из памяти про переключение веток): BTC, ETH, 2–3 альткоина на 5m/15m/1h/4h — сильные уровни толстые с `D`/`4h`, рабочие тонкие; подсказка; поле допуска 0.05 → 0.2 меняет уровни; поджатие, `$$`, Фибо на месте; ошибок в консоли нет. Скриншот.
- [ ] **Step 6: Коммит** `feat(web): Gerchik level labels and tolerance control`.

### Task 7: Завершение

- [ ] `npx.cmd vitest run`, `npm.cmd run typecheck` — зелёные.
- [ ] Обновить раздел 4 исходной спецификации ссылкой на новую; `GRAPHIFY_BACKEND=none graphify update .`.
- [ ] Итоговое ревью ветки (свежий ревьюер на самой сильной модели), исправления с тестами, коммит.
- [ ] Заметка сессии в Obsidian и обновление `Smart Money.md`.
