# Этап 1: каркас и живой график — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Монорепо, клиент Binance USDT-M (REST + WebSocket), хранилище свечей и браузерный живой график любой монеты на любом таймфрейме.

**Architecture:** npm workspaces `shared`, `server`, `web` (пакет `core` появится в этапе 2). Сервер на Fastify тянет историю по REST, держит одно WS-подключение к Binance и пересылает браузеру обновления баров по собственному WS. Браузер рисует свечи и объём в Lightweight Charts v5.

**Tech Stack:** Node.js 26, TypeScript 5.x, Fastify 5, @fastify/websocket 11, ws 8, Vite 6, lightweight-charts 5, Vitest 3, tsx.

**Spec:** `docs/superpowers/specs/2026-11-01-smart-money-scanner-design.md` (разделы 2, 3, 7 — шапка и график, 8).

## Global Constraints

- Только публичные эндпоинты Binance USDT-M: REST `https://fapi.binance.com`, WS `wss://fstream.binance.com/stream`. Никаких API-ключей.
- Порты: сервер `8787`, Vite `5173`. Vite проксирует `/api` и `/ws` на `8787`.
- Таймфреймы: `1m`, `5m`, `15m`, `1h`, `4h`, `1d`.
- Ёмкость буферов свечей: 1m — 1440, остальные — 500.
- Лимит веса REST 2400/мин; запросы приостанавливаются при использовании > 1800; при 429/418 — пауза по `Retry-After`.
- Вес `klines` по `limit`: `<100` → 1, `<500` → 2, `≤1000` → 5, `>1000` → 10. Максимум `limit` — 1500.
- Переподключение WS: задержки 1, 2, 4, 8, 16, 30, 30… с; плановое переподключение через 23 ч.
- Binance принимает не более 10 входящих сообщений в секунду на WS-подключение: SUBSCRIBE/UNSUBSCRIBE отправляются пачками не чаще раза в 200 мс.
- Время свечи внутри приложения — миллисекунды open time (UTC); в Lightweight Charts передаются секунды.
- Строгий TypeScript (`"strict": true`), ESM (`"type": "module"`).
- Git нужен для шагов коммита: если `git` не найден, сначала `winget install --id Git.Git -e`.

## Review Focus

1. **Повторное или запоздалое обновление того же бара** (Binance шлёт много апдейтов одной свечи и финальный с `x: true`) — хранилище обновляет бар на месте, не дублирует. → Task 3, тест `upsert replaces bar with same time`.
2. **Быстрое переключение монет/таймфреймов** — ответ на старый запрос не должен перерисовать новый график. → Task 6, тест `ignores stale chart response`.
3. **Неизвестная монета или таймфрейм в `/api/chart`** — ответ 400 с текстом, сервер не падает. → Task 5, тест `rejects unknown timeframe`.
4. **Обрыв Binance WS во время открытого графика** — после переподключения пропущенные бары докачиваются, клиенту уходит статус. → Task 5, тест `backfills gap after reconnect`.
5. **Binance вернул 429/418** — запросы приостанавливаются, а не повторяются в цикле. → Task 2, тест `pauses after 429 using Retry-After`.

---

### Task 1: Каркас монорепо и пакет `shared`

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.gitignore`, `vitest.workspace.ts`
- Create: `shared/package.json`, `shared/tsconfig.json`, `shared/src/index.ts`, `shared/src/types.ts`, `shared/src/timeframe.ts`
- Test: `shared/test/timeframe.test.ts`

**Interfaces:**
- Produces (`shared`, импорт `@sm/shared`):
  - `type Timeframe = '1m'|'5m'|'15m'|'1h'|'4h'|'1d'`; `const TIMEFRAMES: readonly Timeframe[]`
  - `interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number; closed: boolean }`
  - `function tfToMs(tf: Timeframe): number`; `function isTimeframe(x: unknown): x is Timeframe`
  - `type ConnStatus = 'online'|'reconnecting'|'binance_down'|'rate_limited'`
  - Сообщения WS сервер → браузер: `type ServerMsg = { type: 'bar'; symbol: string; tf: Timeframe; candle: Candle } | { type: 'status'; status: ConnStatus }`
  - Браузер → сервер: `type ClientMsg = { type: 'subscribeChart'; symbol: string; tf: Timeframe } | { type: 'unsubscribeChart' }`

- [ ] **Step 1:** Проверить `git --version`; при отсутствии установить Git. `git init`, `.gitignore`: `node_modules`, `dist`, `data`, `logs`.
- [ ] **Step 2:** Корневой `package.json`: `"private": true`, `"type": "module"`, `"workspaces": ["shared","server","web"]` (`core` добавляется в этапе 2), скрипты `test: vitest run`, `dev: concurrently "npm run dev -w server" "npm run dev -w web"`. Dev-зависимости: `typescript`, `vitest`, `concurrently`, `tsx`, `@types/node`.
- [ ] **Step 3: Написать падающий тест** `shared/test/timeframe.test.ts`:

```ts
test('tfToMs', () => {
  expect(tfToMs('1m')).toBe(60_000);
  expect(tfToMs('15m')).toBe(900_000);
  expect(tfToMs('1d')).toBe(86_400_000);
});
test('isTimeframe', () => {
  expect(isTimeframe('4h')).toBe(true);
  expect(isTimeframe('2h')).toBe(false);
});
```

- [ ] **Step 4:** `npx vitest run shared` → FAIL (модуль не найден).
- [ ] **Step 5:** Реализовать `shared/src/types.ts`, `shared/src/timeframe.ts`, реэкспорт из `index.ts`. Пакет `@sm/shared` экспортирует исходники TS напрямую (`"exports": "./src/index.ts"`).
- [ ] **Step 6:** `npx vitest run shared` → PASS.
- [ ] **Step 7:** Коммит `chore: scaffold monorepo and shared types`.

---

### Task 2: REST-клиент Binance с учётом веса

**Files:**
- Create: `server/package.json`, `server/tsconfig.json`, `server/src/binance/rest.ts`
- Test: `server/test/binance/rest.test.ts`

**Interfaces:**
- Consumes: `Candle`, `Timeframe` из `@sm/shared`.
- Produces:
  - `class BinanceRest { constructor(opts?: { fetch?: typeof fetch; now?: () => number; baseUrl?: string }) }`
  - `fetchKlines(symbol: string, tf: Timeframe, opts?: { limit?: number; startTime?: number; endTime?: number }): Promise<Candle[]>` — `limit` по умолчанию 500.
  - `get usedWeight(): number`; `get pausedUntil(): number` (0, если не на паузе)
  - `class RateLimitError extends Error { retryAt: number }`
  - `function klinesWeight(limit: number): number`

Свечи из REST: `closed = closeTime < now()`. Элементы массива Binance — строки, парсить `Number`.

- [ ] **Step 1: Написать падающие тесты** (фейковый `fetch` возвращает `Response`):
  - `parses kline arrays` — ответ `[[1700000000000,"1.0","2.0","0.5","1.5","100",1700000059999,...]]` → `[{ time: 1700000000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 100, closed: true }]`; URL содержит `/fapi/v1/klines?symbol=BTCUSDT&interval=15m&limit=500`.
  - `tracks used weight from header` — заголовок `x-mbx-used-weight-1m: 1234` → `usedWeight === 1234`.
  - `waits when weight above 1800` — после ответа с весом 1850 следующий вызов не делает запрос до начала следующей минуты (фейковые таймеры).
  - `pauses after 429 using Retry-After` — ответ 429, `Retry-After: 30` → бросает `RateLimitError`, `pausedUntil === now + 30_000`; повторный вызов до этого времени бросает сразу без `fetch`.
  - `klinesWeight` — `99→1`, `100→2`, `500→5`, `1000→5`, `1500→10`.
- [ ] **Step 2:** `npx vitest run server/test/binance/rest.test.ts` → FAIL.
- [ ] **Step 3:** Реализовать `server/src/binance/rest.ts`.
- [ ] **Step 4:** Тесты → PASS.
- [ ] **Step 5:** Коммит `feat(server): binance REST client with weight tracking`.

---

### Task 3: Хранилище свечей

**Files:**
- Create: `server/src/store/candleStore.ts`
- Test: `server/test/store/candleStore.test.ts`

**Interfaces:**
- Produces:
  - `class CandleStore { constructor(capacity?: Partial<Record<Timeframe, number>>) }` — по умолчанию 1m: 1440, остальные 500.
  - `upsert(symbol: string, tf: Timeframe, c: Candle): { gap: boolean }` — `gap = true`, если `c.time > last.time + tfToMs(tf)`.
  - `setHistory(symbol: string, tf: Timeframe, candles: Candle[]): void`
  - `get(symbol: string, tf: Timeframe): readonly Candle[]`
  - `last(symbol: string, tf: Timeframe): Candle | undefined`

- [ ] **Step 1: Написать падающие тесты:**
  - `upsert replaces bar with same time` — два upsert с одинаковым `time` → длина 1, значения второго.
  - `ignores bar older than last` — upsert с `time < last.time` не меняет буфер.
  - `reports gap` — 1m: бары 0 и 180_000 → второй upsert возвращает `{ gap: true }`.
  - `trims to capacity` — ёмкость 3, 5 баров → остаются последние 3.
  - `setHistory replaces and trims`.
- [ ] **Step 2:** Тесты → FAIL.
- [ ] **Step 3:** Реализовать (массив на ключ `symbol:tf`, обрезка с начала).
- [ ] **Step 4:** Тесты → PASS.
- [ ] **Step 5:** Коммит `feat(server): candle store`.

---

### Task 4: WS-поток Binance с переподключением

**Files:**
- Create: `server/src/binance/stream.ts`
- Test: `server/test/binance/stream.test.ts`

**Interfaces:**
- Consumes: `Candle`, `Timeframe`.
- Produces:
  - `type KlineEvent = { symbol: string; tf: Timeframe; candle: Candle }`
  - `class BinanceStream extends EventEmitter` — события `'kline'(KlineEvent)`, `'open'()`, `'reconnected'()`, `'down'()`.
  - `constructor(opts?: { url?: string; createSocket?: (url: string) => WebSocketLike; timers?: { setTimeout; clearTimeout } })`, где `WebSocketLike` — подмножество `ws` (`send`, `close`, `on('open'|'message'|'close'|'error')`).
  - `subscribe(streams: string[]): void`, `unsubscribe(streams: string[]): void` — имена вида `btcusdt@kline_15m`; `function klineStream(symbol: string, tf: Timeframe): string`.
  - `start(): void`, `stop(): void`

Поведение: подписки хранятся в Set и восстанавливаются после переподключения; SUBSCRIBE пачкой (до 200 имён) не чаще раза в 200 мс; задержки переподключения 1, 2, 4, 8, 16, 30 с, сброс после успешного `open`; плановое закрытие и переподключение через 23 ч; `'down'` после 3 неудачных попыток подряд. Парсинг: `{ stream, data: { s, k: { t, o, h, l, c, v, x, i } } }` → `KlineEvent` (`closed = k.x`).

- [ ] **Step 1: Написать падающие тесты** (фейковый сокет, `vi.useFakeTimers()`):
  - `parses kline message` → событие с `symbol: 'BTCUSDT'`, `tf: '1m'`, `closed: true`.
  - `batches subscribe messages` — 3 вызова `subscribe` подряд → одно `send` с тремя `params` после 200 мс.
  - `reconnects with backoff` — закрытия сокета → новые сокеты создаются через 1000, 2000, 4000 мс.
  - `resubscribes after reconnect` — после переподключения отправлен SUBSCRIBE со всеми текущими потоками, эмитится `'reconnected'`.
  - `planned reconnect after 23h`.
  - `emits down after 3 failures`.
- [ ] **Step 2:** Тесты → FAIL.
- [ ] **Step 3:** Реализовать.
- [ ] **Step 4:** Тесты → PASS.
- [ ] **Step 5:** Коммит `feat(server): binance kline stream with reconnect`.

---

### Task 5: API сервера и фид графика

**Files:**
- Create: `server/src/chartFeed.ts`, `server/src/api.ts`, `server/src/main.ts`
- Test: `server/test/api.test.ts`, `server/test/chartFeed.test.ts`

**Interfaces:**
- Consumes: `BinanceRest`, `BinanceStream`, `klineStream`, `CandleStore`, `ServerMsg`, `ClientMsg`, `isTimeframe`.
- Produces:
  - `class ChartFeed extends EventEmitter` — `constructor(deps: { rest: Pick<BinanceRest,'fetchKlines'>; stream: Pick<BinanceStream,'subscribe'|'unsubscribe'|'on'>; store: CandleStore })`
    - `load(symbol: string, tf: Timeframe): Promise<Candle[]>` — `fetchKlines(limit 1500)` → `store.setHistory` → `stream.subscribe`.
    - `release(symbol: string, tf: Timeframe): void` — счётчик ссылок; отписка при нуле.
    - событие `'bar'(KlineEvent)` для загруженных пар; при `gap` или `'reconnected'` докачивает `fetchKlines({ startTime: last.time })` и эмитит недостающие бары.
  - `function buildApi(deps: { feed: ChartFeed; status: () => ConnStatus; symbols: () => Set<string> }): FastifyInstance`
    - `GET /api/chart?symbol=BTCUSDT&tf=15m` → `200 { symbol, tf, candles: Candle[] }`; 400 `{ error }` для неизвестного таймфрейма или символа не из `symbols()`.
    - `GET /ws` — WebSocket: `ClientMsg` → подписка на фид, рассылка `ServerMsg`; при смене статуса — `{ type: 'status' }`.
  - Логи: логгер Fastify (pino) пишет в консоль и в `logs/server.log` через `pino-roll` (ротация раз в сутки, хранить 7 файлов).
  - `main.ts`: загрузка `exchangeInfo` (символы `contractType === 'PERPETUAL'`, `quoteAsset === 'USDT'`, `status === 'TRADING'`) → запуск стрима → `listen(8787)`. Метод `fetchSymbols(): Promise<string[]>` добавить в `BinanceRest` с тестом `filters perpetual USDT trading symbols`.

- [ ] **Step 1: Написать падающие тесты** (`fastify.inject`, фейковые rest/stream):
  - `returns candles for chart` — `GET /api/chart?symbol=BTCUSDT&tf=15m` → 200, `candles.length` равен ответу фейкового rest.
  - `rejects unknown timeframe` — `tf=2h` → 400, `error` содержит `timeframe`.
  - `rejects unknown symbol` → 400.
  - `ChartFeed emits bars for loaded pair only`.
  - `release unsubscribes at zero refs`.
  - `backfills gap after reconnect` — после `'reconnected'` вызывается `fetchKlines` с `startTime` последнего бара, недостающие бары эмитятся по порядку.
- [ ] **Step 2:** Тесты → FAIL.
- [ ] **Step 3:** Реализовать `chartFeed.ts`, `api.ts`, `fetchSymbols`, `main.ts`; скрипт `server` `dev: tsx watch src/main.ts`.
- [ ] **Step 4:** Тесты → PASS.
- [ ] **Step 5:** Ручная проверка: `npm run dev -w server`, `curl "http://localhost:8787/api/chart?symbol=BTCUSDT&tf=5m"` → JSON со свечами.
- [ ] **Step 6:** Коммит `feat(server): chart API and live feed`.

---

### Task 6: Браузерный живой график

**Files:**
- Create: `web/package.json`, `web/vite.config.ts`, `web/index.html`, `web/src/main.ts`, `web/src/styles.css`
- Create: `web/src/api.ts`, `web/src/ws.ts`, `web/src/chart/ChartView.ts`, `web/src/chart/bars.ts`, `web/src/ui/header.ts`
- Test: `web/test/bars.test.ts`, `web/test/chartController.test.ts`

**Interfaces:**
- Consumes: `GET /api/chart`, `/ws`, `ServerMsg`, `ClientMsg`, `Candle`, `TIMEFRAMES`.
- Produces:
  - `bars.ts`: `mergeBar(candles: Candle[], bar: Candle): Candle[]` (замена последнего при равном `time`, добавление при большем, игнор при меньшем); `toChartTime(ms: number): UTCTimestamp`.
  - `ws.ts`: `class ServerSocket` — автопереподключение (1, 2, 4… 30 с), повторная отправка последнего `subscribeChart` после переподключения, `onMessage(cb)`.
  - `ChartView`: `constructor(el: HTMLElement)`, `setData(candles: Candle[])`, `update(bar: Candle)` — свечи `CandlestickSeries` + объём `HistogramSeries` на отдельной шкале снизу (20% высоты).
  - `chartController`: `openChart(symbol, tf)` — увеличивает счётчик запроса; ответ применяется, только если номер запроса последний.
  - `header.ts`: поле символа, кнопки таймфреймов, индикатор `ConnStatus` (`online` — зелёный, `reconnecting` — жёлтый, `binance_down`/`rate_limited` — красный).
  - Последние символ и таймфрейм — в `localStorage` (обёрнуто в try/catch); по умолчанию `BTCUSDT`, `15m`.
  - Тёмная тема: фон `#0b0e11`, свечи `#26a69a` / `#ef5350`.

- [ ] **Step 1: Написать падающие тесты:**
  - `mergeBar replaces last bar with same time`, `mergeBar appends newer bar`, `mergeBar ignores older bar`.
  - `ignores stale chart response` — два `openChart` подряд, первый промис резолвится последним → в `ChartView.setData` попадают данные второго.
- [ ] **Step 2:** Тесты → FAIL.
- [ ] **Step 3:** Реализовать файлы; `vite.config.ts` с proxy `/api` и `/ws` (`ws: true`) на `http://localhost:8787`.
- [ ] **Step 4:** Тесты → PASS.
- [ ] **Step 5:** Ручная проверка: `npm run dev` → `http://localhost:5173`, BTCUSDT 1m обновляется в реальном времени; переключение 15m/1h догружает историю; остановка сервера → индикатор жёлтый, запуск → снова зелёный, график продолжает обновляться.
- [ ] **Step 6:** Коммит `feat(web): live chart`.

---

### Task 7: Скрипт снимка реальных данных

**Files:**
- Create: `server/scripts/snapshot.ts`
- Test: нет (утилита разработки; проверяется запуском)

**Interfaces:**
- Consumes: `BinanceRest.fetchKlines`.
- Produces: `npm run snapshot -w server -- BTCUSDT 15m 1500` → файл `core/test/fixtures/real/BTCUSDT-15m.json` (массив `Candle`, только `closed: true`). Используется в этапе 2.

- [ ] **Step 1:** Реализовать скрипт (аргументы: символ, таймфрейм, лимит; создать папку при отсутствии).
- [ ] **Step 2:** Запустить для `BTCUSDT 15m 1500`, `ETHUSDT 5m 1500`, `SOLUSDT 1h 1000` → три файла, в каждом ожидаемое число свечей.
- [ ] **Step 3:** Коммит `chore: real market snapshot script and fixtures`.
