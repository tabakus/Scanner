# Этап 3: скринер «в игре» — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Левая панель со списком ликвидных USDT-перпетуалов, отранжированных по баллу «в игре» (0–100), с вкладками «В игре / Вотчлист / Все»; клик открывает график монеты.

**Architecture:** Сервер держит отдельный сервис `Screener`: отбирает монеты по суточному обороту, докачивает историю, слушает минутки всех монет через общий `BinanceStream`, опрашивает открытый интерес и фандинг, раз в минуту пересчитывает метрики чистыми функциями из `core` и рассылает строки по WS. Браузер рисует таблицу слева от графика.

**Tech Stack:** как в этапах 1–2, новых зависимостей нет.

**Spec:** `docs/superpowers/specs/2026-11-01-smart-money-scanner-design.md` — раздел 5 (скринер), раздел 3.1 (эндпоинты), раздел 7 (левая панель), раздел 8 (ошибки).

**Отличие от спеки (решение по ходу проекта):** компонент «Цена у уровня» считается по **уровням пробоя** из `analyze()` на 15m (то, что сейчас рисуется на графике), а бонус +15 даётся за **поджатие-треугольник** к уровню. Вотчлист хранится в `localStorage` браузера (файл настроек появится в этапе 4).

## Сигналы сетапов в списке (требование пользователя от 2026-11-03)

В строке монеты должен «загораться» сигнал, когда на ней есть потенциальная ситуация для сделки, чтобы не просматривать графики вручную:

- **Поджатие** к горизонтальному уровню (намечается пробой) — значок `△` / `▽` (к сопротивлению / к поддержке).
- **Пробой уровня** только что произошёл (закрытие за уровнем пробоя с объёмом ≥ 2 RVOL, не дальше 3 свечей назад) — значок `⇑` / `⇓`.
- **Слом структуры** — активный сигнал из `analyze().signal`, значок `▲ A` / `▼ B` (направление и класс).
- Сетапы считаются на **15m и 1h** (у каждого значка подпись таймфрейма, например `△15m`). Для 1h при старте дополнительно докачиваются 300 свечей 1h, дальше они собираются из 15m.
- Строки с сетапами поднимаются вверх внутри вкладки; новая вкладка **«Сетапы»** показывает только монеты, где есть хотя бы один значок.
- Новый сетап кратко подсвечивает строку (2–3 с). Звук и уведомления — этап 4 (алерты по тем же событиям).

## Global Constraints

- Только публичные эндпоинты Binance USDT-M: `GET /fapi/v1/ticker/24hr` (вес 40, все монеты), `GET /fapi/v1/openInterest?symbol=` (вес 1), `GET /fapi/v1/premiumIndex` (вес 10, все монеты), `klines`.
- Отбор: `contractType = PERPETUAL`, `quoteAsset = USDT`, `status = TRADING`, суточный оборот (`quoteVolume`) **≥ $100 000 000**. Пересмотр раз в час.
- История на монету при старте: 1440 свечей 1m, 300 свечей 15m и 40 дневных (для PDH/PWH у уровней). Загрузка последовательная, лимит веса соблюдает `BinanceRest` (> 1800 — пауза до следующей минуты).
- Балл = 100 × (0.30·Объём + 0.25·Волатильность + 0.20·OI + 0.25·Уровень), каждый компонент — перцентиль 0..1 среди готовых монет.
  - Объём: перцентиль RVOL15 = объём последних 15 мин / (объём 24 ч / 96).
  - Волатильность: среднее перцентилей ATR%(14) на 5m и |Δцены за 1 ч|.
  - OI: среднее перцентилей |ΔOI 15 мин|, |ΔOI 1 ч|, |фандинг|; отсутствующие значения — перцентиль 0.
  - Уровень: перцентиль близости (−расстояние до ближайшего уровня пробоя в ATR 15m; нет уровня — 0) + 0.15 при поджатии, не больше 1.
- «В игре» — балл ≥ 70. Монета без полной истории — статус `loading`, балл `null`.
- Пересчёт: на каждой закрытой минутке (по таймеру раз в 60 с, через 2 с после начала минуты). Рассылка в браузер — не чаще раза в 2 с.
- Опрос OI — раз в минуту на монету, запросы равномерно распределены по минуте; фандинг — один запрос раз в минуту.
- Хранилище скринера — отдельный `CandleStore` с ёмкостями по умолчанию (1m — 1440, 15m — 500).

## Review Focus

1. **Закрытие графика не должно отписывать минутки скринера** (оба используют `btcusdt@kline_1m`). → Task 1, тест `shared stream stays subscribed until last unsubscribe`.
2. **Монета выпала из отбора или делистинг** — отписка, строка исчезает. → Task 4, тест `drops symbols that leave the universe`.
3. **Ошибка запроса OI или фандинга** (429, сеть) — строка остаётся, OI-компонент считается по имеющимся данным. → Task 3, тест `missing OI counts as zero percentile`; Task 4, тест `keeps rows when OI polling fails`.
4. **Неполная история** (только что добавленная монета, обрыв во время докачки) — статус `loading`, без балла и без падений. → Task 3, тест `not enough history is loading`.
5. **Шквал обновлений** — браузер получает не больше одного сообщения `screener` за 2 с. → Task 5, тест `throttles screener broadcasts to one per 2 s`.

---

### Task 1: Подсчёт подписчиков в `BinanceStream`

**Files:** Modify `server/src/binance/stream.ts`; Test `server/test/binance/stream.test.ts`

**Interfaces:**
- Produces: `subscribe(streams)` увеличивает счётчик каждого потока, SUBSCRIBE отправляется только при переходе 0 → 1; `unsubscribe(streams)` уменьшает, UNSUBSCRIBE — только при 1 → 0. Остальное поведение без изменений.

- [ ] **Step 1: Написать падающий тест** `shared stream stays subscribed until last unsubscribe`: `subscribe(['a@kline_1m'])` дважды, `unsubscribe` один раз → после 400 мс нет UNSUBSCRIBE; второй `unsubscribe` → UNSUBSCRIBE `['a@kline_1m']`. И `subscribe` дважды → один SUBSCRIBE.
- [ ] **Step 2:** `npx vitest run server/test/binance/stream.test.ts` → FAIL.
- [ ] **Step 3:** Заменить `Set<string>` на `Map<string, number>`.
- [ ] **Step 4:** Тесты стрима и `server` → PASS.
- [ ] **Step 5:** Коммит `feat(server): ref-counted stream subscriptions`.

---

### Task 2: REST — тикеры, открытый интерес, фандинг

**Files:** Modify `server/src/binance/rest.ts`; Test `server/test/binance/rest.test.ts`

**Interfaces:**
- Produces (методы `BinanceRest`):
  - `fetchTickers24h(): Promise<{ symbol: string; quoteVolume: number; lastPrice: number }[]>` — `GET /fapi/v1/ticker/24hr`.
  - `fetchOpenInterest(symbol: string): Promise<number>` — `GET /fapi/v1/openInterest?symbol=…`, поле `openInterest`.
  - `fetchFunding(): Promise<Map<string, number>>` — `GET /fapi/v1/premiumIndex`, символ → `lastFundingRate`.

- [ ] **Step 1: Написать падающие тесты:** `fetchTickers24h parses numbers`, `fetchOpenInterest returns the open interest`, `fetchFunding maps symbol to rate` (фейковый `fetch` проверяет URL и отдаёт строки чисел, как Binance).
- [ ] **Step 2:** FAIL → **Step 3:** реализовать через существующий приватный `get` → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(server): tickers, open interest and funding endpoints`.

---

### Task 3: Метрики и балл (`core`)

**Files:** Create `core/src/screener.ts` (экспорт из `core/src/index.ts`), `shared/src/screener.ts` (экспорт из `shared/src/index.ts`); Test `core/test/screener.test.ts`

**Interfaces:**
- Produces (`@sm/shared`):
  - `interface ScreenerLevel { price: number; side: 'resistance' | 'support'; distAtr: number; squeeze: boolean; tags: string[] }`
  - `interface ScreenerRow { symbol: string; status: 'loading' | 'ready'; score: number | null; inPlay: boolean; price: number; rvol15: number | null; chg1h: number | null; atrPct5m: number | null; oiChg15: number | null; oiChg1h: number | null; funding: number | null; level: ScreenerLevel | null; setups: Setup[] }`
  - `interface Setup { kind: 'squeeze' | 'breakout' | 'break'; tf: '15m' | '1h'; dir: 'bull' | 'bear'; grade?: 'A' | 'B'; price: number; time: number }` — `price`: уровень (поджатие, пробой) или цена слома; `time`: время события.
  - `function detectSetups(markup: Markup, tf: '15m' | '1h', candles: readonly Candle[]): Setup[]` — из уровней с `compression`, из уровней с `breakout` (не ложный, не старше 3 свечей), из `markup.signal`.
- Produces (`@sm/core`):
  - `function aggregate(candles: readonly Candle[], tfMs: number): Candle[]` — группировка по `floor(time / tfMs) * tfMs`; бакет `closed`, только если закрыта его последняя минутка и она последняя в бакете.
  - `interface MetricsInput { symbol: string; m1: readonly Candle[]; m15: readonly Candle[]; oi: readonly { time: number; value: number }[]; funding: number | null; daily?: readonly Candle[] }`
  - `function computeMetrics(input: MetricsInput): ScreenerRow` — `loading`, если закрытых 1m < 1400 или 15m < 100; иначе RVOL15 = объём последних 15 закрытых минуток / (объём всех закрытых минуток / (их число / 15)), Δцены 1 ч (`close / close 60 минут назад − 1`), ATR%(14) на 5m из `aggregate(m1, 300 000)`, ΔOI 15 мин и 1 ч из ближайших к `now − 15 мин` / `now − 60 мин` отсчётов (`null`, если нет), фандинг, ближайший уровень пробоя из `analyze(m15, '15m', undefined, { daily })` (`distAtr` по ATR 15m). Поле `score: null`, `inPlay: false` — их ставит `scoreUniverse`.
  - `function percentileRanks(values: (number | null)[]): number[]` — см. правило в тесте Task 3; `null` → 0, единственное значение → 1.
  - `function scoreUniverse(rows: ScreenerRow[]): ScreenerRow[]` — формула из Global Constraints для строк `ready`; `inPlay = score >= 70`; `loading` без изменений.

- [ ] **Step 1: Написать падающие тесты:**
  - `aggregate builds 5m candles` — 10 минуток → 2 свечи, OHLC и сумма объёма верные; незаконченный бакет `closed: false`.
  - `not enough history is loading` — 100 минуток → `status: 'loading'`, `score: null`.
  - `rvol15 compares the last 15 minutes with the 24h average` — 1440 закрытых минуток объёмом 1, последние 15 объёмом 4 → `expect(row.rvol15).toBeCloseTo(60 / (1485 / 96), 6)`.
  - `chg1h from the close 60 minutes ago`.
  - `oi changes from samples 15 and 60 minutes back`; `missing OI counts as zero percentile` (в `scoreUniverse` строка с `oiChg* = null` получает OI-компонент 0).
  - `percentileRanks` — правило `(меньших + 0.5 × равных других) / (n − 1)`: `[1, 2, 3] → [0, 0.5, 1]`, `[5, 5] → [0.5, 0.5]`, `[7] → [1]`, `[null, 2] → [0, 1]` (`null` не участвует в сравнении и получает 0).
  - `scoreUniverse weights components and flags in-play` — монета, лучшая по всем компонентам, получает 100 и `inPlay`; худшая — 0.
  - `squeeze adds 0.15 to the level component, capped at 1`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** `npx vitest run core` → PASS.
- [ ] **Step 5:** Коммит `feat(core): screener metrics and in-play score`.

---

### Task 4: Сервис `Screener`

**Files:** Create `server/src/screener.ts`; Test `server/test/screener.test.ts`

**Interfaces:**
- Consumes: Task 1–3; `CandleStore`, `klineStream`.
- Produces (дополнение к сигналам сетапов): на каждом пересчёте `analyze()` для 15m и 1h каждой готовой монеты → `row.setups = [...detectSetups(m15), ...detectSetups(m1h)]`; тест `flags squeeze, breakout and structure-break setups`.
- Produces:
  - `class Screener extends EventEmitter<{ update: [ScreenerRow[]]; error: [unknown] }>`
  - `constructor(deps: { rest: Pick<BinanceRest, 'fetchSymbols' | 'fetchTickers24h' | 'fetchKlines' | 'fetchOpenInterest' | 'fetchFunding'>; stream: Pick<BinanceStream, 'subscribe' | 'unsubscribe' | 'on'>; store?: CandleStore; minQuoteVolume?: number; now?: () => number })`
  - `start(): Promise<void>` — отбор → подписка на `kline_1m` всех монет → последовательная докачка 1m (1440) и 15m (300) и дневок (40) → таймеры.
  - `stop(): void`; `get rows(): ScreenerRow[]` — последние посчитанные строки, отсортированы по баллу (сначала `ready`).
  - Внутри: `refreshUniverse()` раз в час (новые — подписка и докачка, ушедшие — отписка и удаление строки); на каждой `kline` 1m — upsert в 1m и обновление текущего 15m-бакета через `aggregate`; таймер пересчёта раз в минуту; опрос OI с шагом `60 000 / n` мс по кругу, история OI на монету — 61 отсчёт; фандинг раз в минуту. Ошибки опросов — событие `error`, данные просто не обновляются.

- [ ] **Step 1: Написать падающие тесты** (фейковые rest/stream, `vi.useFakeTimers()`):
  - `selects liquid USDT perpetuals by quote volume` — тикеры с оборотом 120 млн и 60 млн → в `rows` только первый (порог $100 млн).
  - `subscribes to 1m klines and backfills history`.
  - `recomputes and emits rows every minute` — после 62 с событие `update`, строка `ready` с баллом.
  - `keeps rows when OI polling fails` — `fetchOpenInterest` бросает → строки есть, `oiChg1h: null`.
  - `drops symbols that leave the universe` — через час тикер ушёл → `unsubscribe(['xxxusdt@kline_1m'])`, строки нет.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS.
- [ ] **Step 5:** Коммит `feat(server): screener service`.

---

### Task 5: API скринера

**Files:** Modify `shared/src/types.ts`, `server/src/api.ts`, `server/src/main.ts`; Test `server/test/api.test.ts`

**Interfaces:**
- Consumes: `Screener` (`rows`, событие `update`).
- Produces:
  - `ApiDeps.screener?: Pick<Screener, 'rows' | 'on' | 'off'>`
  - `GET /api/screener` → `{ rows: ScreenerRow[] }`.
  - `ServerMsg` + `{ type: 'screener'; rows: ScreenerRow[] }` — отправляется при подключении и на `update`, но не чаще раза в 2 с на сокет (последнее значение отправляется в конце окна).
  - `main.ts`: `new Screener({ rest, stream })`, `start()` без `await` (сервер стартует сразу, таблица заполняется по мере докачки), ошибки — в лог.

- [ ] **Step 1: Написать падающие тесты:** `returns screener rows`; `sends rows on connect`; `throttles screener broadcasts to one per 2 s` (5 событий `update` подряд → одно сообщение сразу и одно, с последними строками, через 2 с).
- [ ] **Step 2:** FAIL → **Step 3:** реализовать → **Step 4:** PASS (`npx vitest run server`).
- [ ] **Step 5:** Коммит `feat(server): screener API`.

---

### Task 6: Панель скринера в браузере

**Files:** Create `web/src/ui/screener.ts`, `web/src/ui/screenerRows.ts`; Modify `web/index.html`, `web/src/styles.css`, `web/src/main.ts`, `web/src/api.ts`; Test `web/test/screenerRows.test.ts`

**Interfaces:**
- Consumes: `GET /api/screener`, `ServerMsg.screener`, `ScreenerRow`.
- Produces:
  - `type ScreenerTab = 'inPlay' | 'setups' | 'watchlist' | 'all'` — вкладка `setups` показывает строки с непустым `setups`; во всех вкладках строки с сетапами выше остальных. Значки сетапов в колонке «Сетап» (`△15m`, `⇑1h`, `▲A 15m`), подсветка строки 2.5 с при появлении нового сетапа. Тесты: `setups tab shows rows with setups`, `rows with setups come first`.; `type SortKey = 'score' | 'rvol15' | 'chg1h' | 'oiChg1h' | 'symbol'`
  - `function visibleRows(rows: ScreenerRow[], tab: ScreenerTab, watchlist: ReadonlySet<string>, sort: { key: SortKey; desc: boolean }): ScreenerRow[]` — фильтр вкладки, сортировка; `null` и `loading` всегда внизу.
  - `class ScreenerPanel { constructor(el: HTMLElement, handlers: { onOpen(symbol: string): void }); setRows(rows: ScreenerRow[]): void; setActive(symbol: string): void }` — вкладки «В игре (N) / Вотчлист / Все», таблица: ★, монета, балл (цвет: ≥70 зелёный), RVOL, Δ1ч, ΔOI 1ч, значок поджатия ▲/▼ у монет с поджатием, «загрузка…» для `loading`; клик по заголовку — сортировка; клик по строке — `onOpen`; ★ — вотчлист в `localStorage` (`sm.watchlist`, try/catch).
  - Разметка: `#app` → шапка сверху, ниже `#body` = `#screener` (280 px, своя прокрутка) + `#chart`. На ширине < 700 px панель скрывается кнопкой «☰» в шапке.

- [ ] **Step 1: Написать падающие тесты:** `in-play tab shows score >= 70 only`, `watchlist tab shows starred symbols`, `sorts by key and keeps loading rows last`, `sorts by symbol ascending`.
- [ ] **Step 2:** FAIL → **Step 3:** реализовать `screenerRows.ts`, затем панель и разметку; `main.ts`: начальный `GET /api/screener`, `msg.type === 'screener'` → `setRows`, `onOpen` → `open(symbol, текущий tf)`, `setActive` при открытии графика → **Step 4:** PASS, `npm run typecheck` чистый.
- [ ] **Step 5: Ручная проверка:** `npm.cmd run dev` → слева таблица заполняется в течение 2–3 минут; вкладка «В игре» показывает монеты с баллом ≥ 70; клик открывает график; ★ сохраняется после перезагрузки; значок поджатия совпадает с клином на графике монеты (15m).
- [ ] **Step 6:** Коммит `feat(web): screener panel`.
