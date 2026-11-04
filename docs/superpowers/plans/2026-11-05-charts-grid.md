# Сетка мини-графиков — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** главный экран — сетка живых мини-графиков монет скринера (9 на экран, прокрутка, 4 сортировки, общий ТФ и ТФ карточки, «⤢» открывает нынешний экран графика с таблицей).

**Architecture:** сервер получает маршрут `/api/candles` (история без разметки) и WS-сообщение `subscribeMinis` (полный набор видимых пар; сервер берёт/отпускает ссылки в `ChartFeed` по разнице наборов и шлёт `bar`/`reset`). В браузере — новый модуль `web/src/grid/`: чистая логика порядка и набора подписок (с задержкой отписки 60 с), карточка с собственным lightweight-charts, вид сетки; `main.ts` переключает экраны «Сетка» / «График».

**Tech Stack:** TypeScript strict ESM, Fastify 5 + @fastify/websocket, Vite 6, lightweight-charts v5, Vitest (окружение node, без DOM).

**Spec:** `docs/superpowers/specs/2026-11-05-charts-grid-design.md`

## Global Constraints

- Сортировки: «Топ роста» = `changePct` ↓, «Топ падения» = `changePct` ↑, «Сделки» = `trades` ↓, «Объём» = `quoteVolume` ↓ (по умолчанию).
- Таймфреймы сетки и карточки: только `1m`, `5m`, `15m`, `1h`.
- Сетка 3 колонки; карточка = (высота области − отступы) / 3, минимум 220 px; < 1100 px — 2 колонки; < 700 px — 1.
- `/api/candles`: `limit` по умолчанию 300, максимум 1500; неизвестная монета/ТФ → 400.
- `subscribeMinis`: полный набор, максимум 24 пары на соединение, лишние отбрасываются.
- Карточка вне экрана держит подписку 60 000 мс; набор отправляется не чаще раза в 300 мс; `rootMargin` наблюдателя — 1 экран вниз.
- Цифры карточки: `Объём`, `Изм`, `Вол`, `Сд` (формат `fmtCompact` / `fmtPct` из `web/src/ui/screenerRows.ts`).
- localStorage: `sm.grid` = `{ sort, tf }`. Старт всегда на сетке.
- Свои стили и подписи; без названий, логотипов и элементов чужого сервиса.

## Review Focus

- Быстрая прокрутка туда-обратно → не должно быть повторной загрузки истории в пределах 60 с (тест в Task 3).
- Монета выпала из списка скринера, пока её карточка видима → карточка удаляется и пара уходит из набора (тест в Task 3: `sync` с меньшим набором строк).
- Повтор одной и той же пары в `subscribeMinis` или пара большого графика совпадает с мини-парой → ссылки `ChartFeed` считаются отдельно, закрытие не роняет поток большого графика (тест в Task 1).
- Обрыв WS → после переподключения набор отправляется заново (тест в Task 2).
- Смена ТФ карточки, пока грузится прежняя история → устаревший ответ не перезаписывает график (проверка `seq` в Task 4, проверка вживую в Task 5).

---

### Task 1: Сервер — `/api/candles` и `subscribeMinis`

**Files:**
- Modify: `shared/src/types.ts` (тип `ClientMsg`)
- Modify: `server/src/api.ts`
- Test: `server/test/api.test.ts`

**Interfaces:**
- Produces: `ClientMsg` += `{ type: 'subscribeMinis'; pairs: { symbol: string; tf: Timeframe }[] }`; экспорт `MiniPair = { symbol: string; tf: Timeframe }` из `shared/src/types.ts`; `GET /api/candles?symbol&tf&limit` → `{ symbol, tf, candles: Candle[] }`.

- [ ] **Step 1: Тесты** в `server/test/api.test.ts` (используя существующие `setup()`/`setupWithRest()`, `FakeStream`, `bar`):
  - `candles endpoint returns the last limit candles` — `fetchKlines` отдаёт 3 бара, `?symbol=BTCUSDT&tf=5m&limit=2` → 200, `candles.map(c => c.time)` = `[60_000, 120_000]`, в теле нет `markup`.
  - `candles endpoint defaults to 300 and caps at 1500` — `limit` не задан → длина ≤ 300; `limit=99999` → не 400.
  - `candles endpoint rejects unknown symbol or timeframe` — `NOPEUSDT` → 400, `tf=2h` → 400.
  - `subscribeMinis subscribes new pairs and streams their bars` — набор `[{BTCUSDT,5m},{ETHUSDT,1m}]` → `stream.subscribe` вызван дважды; `kline` по ETHUSDT 1m → приходит `{type:'bar', symbol:'ETHUSDT', tf:'1m'}`.
  - `replacing the set releases pairs that left` — затем набор `[{ETHUSDT,1m}]` → `stream.unsubscribe` с `btcusdt@kline_5m`.
  - `minis are capped at 24 pairs and unknown ones ignored` — отдельный `buildApi`, где `symbols()` содержит 30 символов `C0USDT…C29USDT`; набор из этих 30 пар (`1m`) + `NOPEUSDT` → `stream.subscribe` вызван 24 раза.
  - `closing the socket releases minis but not another socket's chart` — сокет A: `subscribeChart BTCUSDT 5m`; сокет B: `subscribeMinis [{BTCUSDT,5m}]`, закрыть B → `stream.unsubscribe` не вызван; закрыть A → вызван.
  - `duplicate pairs in one set take one reference` — `[{BTCUSDT,5m},{BTCUSDT,5m}]`, затем `[]` → `stream.unsubscribe` вызван ровно один раз.

- [ ] **Step 2: Запустить** `npx.cmd vitest run server/test/api.test.ts` — новые тесты FAIL.

- [ ] **Step 3: Реализация** в `server/src/api.ts`:
  - маршрут `/api/candles`: `parse(symbol, tf, undefined)`, `feed.load` → `slice(-limit)` → `feed.release`; `limit = clamp(Number(q.limit) || 300, 1, 1500)`.
  - на соединение: `minis = new Map<string, MiniPair>()` (ключ `symbol:tf`), `minisReady = new Map<string, Promise<boolean>>()`. На `subscribeMinis`: нормализовать (`toUpperCase`, валидный ТФ, `symbols().has`), убрать дубли, взять первые 24; для ушедших ключей — `release` после их `ready` (как `unsubscribe` большого графика), для новых — `feed.load` с логом при ошибке.
  - `onBar`/`onReset`: дополнительно слать `bar` (для `e.tf` пары из `minis`) и `reset` для пар из `minis`; `markup` — только для большого графика, как сейчас.
  - `close`: отпустить все `minis`.

- [ ] **Step 4: Запустить** `npx.cmd vitest run server` — PASS; `npm.cmd run typecheck` — без ошибок.

- [ ] **Step 5: Коммит** `feat(server): candles endpoint and mini-chart subscriptions`.

### Task 2: Клиентский сокет повторяет набор после переподключения

**Files:**
- Modify: `web/src/ws.ts`
- Test: `web/test/ws.test.ts`

**Interfaces:**
- Consumes: `ClientMsg` `subscribeMinis` (Task 1).
- Produces: `ServerSocket.send` запоминает последний `subscribeMinis` и шлёт его в `onopen`, как `subscribeChart`.

- [ ] **Step 1: Тест** `resends the last minis set after reconnect` — `send(subscribeMinis [{BTCUSDT,5m}])`, затем `send(subscribeMinis [])`, обрыв, переоткрытие → в `sockets[1].sent` есть последний набор (`pairs: []`), и только он.
- [ ] **Step 2:** `npx.cmd vitest run web/test/ws.test.ts` — FAIL.
- [ ] **Step 3:** поле `lastMinis: ClientMsg | null`; в `onopen` отправить `lastSubscribe`, затем `lastMinis`.
- [ ] **Step 4:** тот же запуск — PASS.
- [ ] **Step 5: Коммит** `feat(web): resend mini subscriptions on reconnect`.

### Task 3: Логика сетки — порядок и набор подписок

**Files:**
- Create: `web/src/grid/gridOrder.ts`
- Create: `web/src/grid/miniSubscriptions.ts`
- Test: `web/test/gridOrder.test.ts`, `web/test/miniSubscriptions.test.ts`

**Interfaces:**
- Produces:
  - `type GridSort = 'gainers' | 'losers' | 'trades' | 'volume'`; `GRID_SORTS: { id: GridSort; label: string }[]` с подписями «Топ роста», «Топ падения», «Сделки», «Объём»; `GRID_TFS = ['1m','5m','15m','1h'] as const`; `type GridTf`.
  - `sortForGrid(rows: readonly ScreenerRow[], sort: GridSort): ScreenerRow[]` — новый массив, вход не меняется; при равенстве — по `symbol`.
  - `class MiniSubscriptions` в `miniSubscriptions.ts`:
    `constructor(send: (pairs: MiniPair[]) => void, opts?: { lingerMs?: number; debounceMs?: number; max?: number })` (по умолчанию 60 000 / 300 / 24);
    `setVisible(key: string, pair: MiniPair, visible: boolean): void` (ключ — символ карточки; новая пара по тому же ключу заменяет старую сразу);
    `remove(key: string): void` (сразу, без задержки);
    `clear(): void` (пустой набор сразу, для перехода на экран графика);
    `pairs(): MiniPair[]`.

- [ ] **Step 1: Тесты** `gridOrder.test.ts`: четыре сортировки на 3 строках с разными `changePct/trades/quoteVolume`; равные значения → по символу; вход не изменён.
- [ ] **Step 2: Тесты** `miniSubscriptions.test.ts` (фейковые таймеры):
  - `debounces sends to one per 300 ms` — три `setVisible(...true)` подряд → через 300 мс один вызов `send` с тремя парами.
  - `keeps a hidden card for 60 s` — видна → скрыта; через 59 999 мс пара ещё в `pairs()`; через 60 000 — нет и `send` вызван без неё.
  - `re-showing within 60 s does not resend` — скрыта и снова видна через 10 с → `send` больше не вызывался.
  - `changing a card's timeframe replaces its pair at once` — `setVisible('BTC', {BTCUSDT,5m}, true)`, затем `{BTCUSDT,1h}` → в `pairs()` только 1h.
  - `remove and clear drop pairs without delay`.
  - `caps at 24 pairs, visible ones first` — 30 видимых → `send` получает 24.
- [ ] **Step 3:** `npx.cmd vitest run web/test/gridOrder.test.ts web/test/miniSubscriptions.test.ts` — FAIL.
- [ ] **Step 4:** реализация двух модулей.
- [ ] **Step 5:** тот же запуск — PASS.
- [ ] **Step 6: Коммит** `feat(web): grid ordering and mini subscription set`.

### Task 4: Карточка мини-графика

**Files:**
- Create: `web/src/grid/MiniChart.ts`
- Create: `web/src/grid/GridCard.ts`
- Modify: `web/src/api.ts` (функция `fetchCandles`)
- Modify: `web/src/styles.css`

**Interfaces:**
- Consumes: `GridTf`, `GRID_TFS` (Task 3); `pricePrecision`, `toChartTime`, `mergeBar` из `web/src/chart/bars.ts`; `fmtCompact`, `fmtPct`.
- Produces:
  - `fetchCandles(symbol: string, tf: Timeframe, limit = 300): Promise<Candle[]>` (ошибка HTTP → throw с текстом `error`).
  - `class MiniChart { constructor(el: HTMLElement); setData(c: Candle[]): void; update(bar: Candle): void; destroy(): void }` — свечи + объём (нижние 20 %), линия последней цены (`lastValueVisible`, `priceLineVisible`), `handleScroll: false`, `handleScale: false`, перекрестие скрыто, точность по `pricePrecision`.
  - `class GridCard { readonly el: HTMLElement; readonly symbol: string; tf: GridTf; constructor(row: ScreenerRow, tf: GridTf, handlers: { onExpand(symbol: string, tf: GridTf): void; onTfChange(card: GridCard): void }); setRow(row: ScreenerRow): void; setTf(tf: GridTf): void; load(): Promise<void>; onBar(msg: Extract<ServerMsg, {type:'bar'}>): void; destroy(): void }`. `load()` хранит счётчик `seq` и игнорирует ответ, если за время загрузки ТФ сменился; состояния «загрузка…» и «ошибка загрузки · повторить» (кнопка вызывает `load()`); `onBar` применяет бар только при совпадении `symbol` и `tf`. Цифры 24 ч — четыре строки `Объём / Изм / Вол / Сд`, `Изм` окрашен по знаку.

- [ ] **Step 1:** реализовать `fetchCandles`, `MiniChart`, `GridCard` и стили карточки (`.grid-card`, заголовок, кнопки ТФ, «⤢» с `title="Увеличить"`, блок цифр поверх графика, состояния).
- [ ] **Step 2:** `npm.cmd run typecheck` — без ошибок; `npx.cmd vitest run` — всё PASS.
- [ ] **Step 3: Коммит** `feat(web): mini chart card`.

### Task 5: Экран сетки и переключение экранов

**Files:**
- Create: `web/src/grid/GridView.ts`
- Modify: `web/src/main.ts`, `web/src/ui/header.ts`, `web/index.html`, `web/src/styles.css`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `class GridView { constructor(el: HTMLElement, deps: { send(pairs: MiniPair[]): void; onExpand(symbol: string, tf: GridTf): void }); setRows(rows: ScreenerRow[]): void; onBar(msg): void; onReset(symbol: string, tf: Timeframe): void; setStatus(s: ConnStatus | 'server_down'): void; show(): void; hide(): void; reloadVisible(): void }`; `Header` получает `onGrid()` и кнопку «← Сетка».

- [ ] **Step 1:** `GridView`: панель (кнопки `GRID_SORTS`, кнопки `GRID_TFS`, «Монет N», статус), сетка CSS grid по Global Constraints, карточки в `Map<symbol, GridCard>`; `setRows` — создать/удалить/обновить карточки и переставить DOM-узлы по `sortForGrid` без пересоздания; `IntersectionObserver` (`rootMargin: '0px 0px 100% 0px'`) → `MiniSubscriptions.setVisible`; первая загрузка истории карточки — при первом появлении в зоне; `hide()` → `subscriptions.clear()` и запоминание `scrollTop`; `show()` → восстановление прокрутки и пересчёт видимости; сохранение `{sort, tf}` в `sm.grid`.
- [ ] **Step 2:** `index.html`: контейнер `#grid` рядом с `#body`; `main.ts`: старт на сетке (большой график не открывается, `unsubscribeChart`), `onExpand` → скрыть сетку, показать `#body`, `open(symbol, tf)`; `Header.onGrid` → `unsubscribeChart`, скрыть `#body`, `grid.show()`; маршрутизация `screener` → и таблица, и сетка; `bar`/`reset` → сетке, когда она видна, иначе контроллеру графика; `onReconnect` → `grid.reloadVisible()` или перезагрузка графика.
- [ ] **Step 3:** `npm.cmd run typecheck` и `npx.cmd vitest run` — PASS.
- [ ] **Step 4: Проверка вживую** (dev-сервер уже запущен, Vite перезагрузит страницу) во встроенном браузере на 1920×1080: 9 карточек на экран; прокрутка подгружает следующие; свечи обновляются; 4 сортировки переставляют карточки без мигания; общий ТФ сбрасывает карточки; ТФ карточки меняет только её; быстрая смена ТФ карточки не оставляет график чужого ТФ; «⤢» открывает график с таблицей на нужной монете и ТФ; «← Сетка» возвращает на прежнюю прокрутку; ширина 900 px — 2 колонки, 375 px — 1; ошибок в консоли нет. Скриншот.
- [ ] **Step 5: Коммит** `feat(web): charts grid screen`.

### Task 6: Завершение

- [ ] **Step 1:** `npx.cmd vitest run` и `npm.cmd run typecheck` — всё зелёное.
- [ ] **Step 2:** обновить карту кода: `GRAPHIFY_BACKEND=none graphify update .`.
- [ ] **Step 3:** итоговое ревью ветки (свежий ревьюер на самой сильной модели), исправить замечания, коммит.
- [ ] **Step 4:** заметка сессии в Obsidian и обновление `Smart Money.md`.
