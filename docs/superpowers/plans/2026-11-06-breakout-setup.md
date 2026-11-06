# Сетап «Пробой» — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** находить по книге готовящийся пробой уровня и показывать план сделки (вход/стоп/тейк) на графике и значком в сетке.

**Architecture:** чистая функция `findBreakoutSetups` в `core/src/gerchik/breakoutSetup.ts` работает поверх свечей и уровней; `analyze` добавляет `markup.setups`. Сервер принимает `stop` и запускает `SetupScanner` по монетам скринера на ТФ сетки. Клиент рисует сетап, показывает значок и сортировку «Сетапы».

**Tech Stack:** TypeScript strict ESM, Vitest, Fastify, Vite, lightweight-charts v5.

**Spec:** `docs/superpowers/specs/2026-11-06-breakout-setup-design.md`

## Global Constraints

- Числа правил: близость ≤ 1 S; маленькие бары — каждый из 3 последних ≤ 1,5 ATR, средний из 5 ≤ 0,8 ATR; паранормальный ≥ 2 ATR среди 5; хвост к уровню < 50 %; «за» — хвост ≤ 10 %; запас хода ≥ 4 R; дневной ATR ≤ 75 % (средний за 20 дней без дней ≥ 2 ATR и ≤ 1/3 ATR); сила уровня ≥ 5; окно 30 баров; отмена — 1 ATR или закрытие дальше S от уровня.
- Вход `L ± 0,2 S`; технический стоп — экстремум 3 баров, если `0,5 S ≤ R ≤ 1,2 S`, иначе `R = S`; тейк `3 R`.
- `stopPct`: по умолчанию 0,2, допустимо 0,05–2 (вне — 0,2); localStorage `sm.setup.stop`; поле «Стоп, %», шаг 0,05.
- Подписи: `Пробой ↑`/`Пробой ↓`, `вход … · 1:3`, `сработал`; кнопка слоя «Пробой» включена по умолчанию; сортировка «Сетапы».
- Сообщения: `{ type: 'gridScan', tf, tol, stop }` (клиент→сервер), `{ type: 'setups', tf, items: { symbol, dir, status }[] }` (сервер→клиент).

## Review Focus

- Уровень пробит и пропал из выбранных, пока сетап «сработал» — сетап остаётся до стопа/тейка (тест в Task 1 `triggered setup survives the level break`).
- Новый листинг без дневок — фильтр ATR пропускается, без исключений (тест в Task 1 `no daily candles skips the ATR filter`).
- Монета выпала из скринера — сканер отпускает её ссылки и убирает из `setups` (тест в Task 3).
- Смена ТФ сетки — старые подписки сканера отпущены, значки старого ТФ не показываются (тест в Task 3 и проверка вживую).
- Цена ровно на уровне (`close = L`) — сетап допустим, вход выше уровня (тест в Task 1 `close at the level`).

---

### Task 1: Поиск сетапа

**Files:** Create `core/src/gerchik/breakoutSetup.ts`; Modify `shared/src/markup.ts` (`BreakoutSetup`, `Markup.setups`); Test `core/test/gerchik/breakoutSetup.test.ts`.

**Interfaces — Produces:** `findBreakoutSetups(candles: readonly Candle[], levels: readonly Level[], broken: readonly { level: Level; brokenTime: number }[], opts: { stopPct: number; tolPct: number; daily?: readonly Candle[]; atrPeriod: number }): BreakoutSetup[]`; `dailyAtrUsed(daily: readonly Candle[], now: number): number | null` (доля пройденного среднего хода за текущие сутки).

- [ ] Тесты (синтетика `bars()`): по одному на условия 1–9 (`setup forms on a squeeze into a strong level`, `too far from the level`, `big bars cancel`, `no approach without squeeze or 3 closer closes`, `levelling bar cancels`, `paranormal bar cancels`, `long tail toward the level cancels`, `not enough room to the next level`, `daily ATR mostly used cancels`), `technical stop within 0.5–1.2 S`, `calculated stop when technical is too wide`, `triggered when price crosses entry; dropped at stop or take`, `cancelled after moving 1 ATR away`, `one setup per side, nearest level`, `down setup mirrors up`, `triggered setup survives the level break`, `no daily candles skips the ATR filter`, `close at the level`.
- [ ] FAIL → реализация → PASS (`npx.cmd vitest run core/test/gerchik/breakoutSetup.test.ts`); коммит `feat(core): breakout setup by the book`.

### Task 2: analyze → `markup.setups`

**Files:** Modify `core/src/gerchik/findLevels.ts` (возвращает `broken`), `core/src/analyze.ts` (`ctx.stopPct`), `core/src/settings.ts`; Test `core/test/analyze.test.ts`.

- [ ] Тесты: `analyze returns setups (empty on flat data)`, `stopPct changes the setup risk`, реальные фикстуры без исключений и NaN в `setups`.
- [ ] FAIL → реализация → PASS (`npx.cmd vitest run core`); коммит `feat(core): analyze adds breakout setups`.

### Task 3: Сервер — `stop` и сканер

**Files:** Modify `shared/src/types.ts`, `server/src/api.ts`, `server/src/main.ts`; Create `server/src/setupScanner.ts`; Test `server/test/api.test.ts`, `server/test/setupScanner.test.ts`.

**Interfaces — Produces:** `clampStop(v: unknown): number`; `class SetupScanner extends EventEmitter<{ update: [{ tf; items }] }>` с `configure({ tf, tol, stop })`, `setSymbols(symbols: string[])`, `get current()`; `ApiDeps.scanner?`.

- [ ] Тесты: `stop is clamped`; `chart stop changes markup` (шпион `analyze` получает `stopPct`); сканер: `loads tf, 4h and 1d for every symbol`, `recomputes on a closed bar and emits only changes`, `releases symbols that left the list`, `changing tf releases the old pairs`; API: `gridScan configures the scanner`, `setups are sent on connect and on update`.
- [ ] FAIL → реализация → PASS (`npx.cmd vitest run server`); коммит `feat(server): stop parameter and setup scanner`.

### Task 4: График

**Files:** Modify `web/src/chart/drawables.ts` (слой `breakout`), `web/src/ui/layers.ts` (поле «Стоп, %»), `web/src/chart/chartController.ts`, `web/src/api.ts`, `web/src/main.ts`; Test `web/test/drawables.test.ts`, `web/test/chartController.test.ts`.

- [ ] Тесты: `waiting setup: entry, stop and take lines with labels`, `triggered setup label`, `setup layer is a toggle on by default`, контроллер передаёт `stop`.
- [ ] FAIL → реализация → PASS (`npx.cmd vitest run web`, `npm.cmd run typecheck`); коммит `feat(web): breakout setup on the chart`.

### Task 5: Сетка

**Files:** Modify `web/src/grid/gridOrder.ts` (`'setups'`), `web/src/grid/GridCard.ts` (значок), `web/src/grid/GridView.ts` (шлёт `gridScan`, принимает `setups`), `web/src/main.ts`; Test `web/test/gridOrder.test.ts`.

- [ ] Тесты: `setups sort puts coins with a setup first, then by volume`.
- [ ] FAIL → реализация → PASS; коммит `feat(web): breakout badges and setups sort in the grid`.

### Task 6: Завершение

- [ ] Проверка вживую (несколько монет, ТФ, «Стоп, %», значки, сортировка), полный набор тестов и типов.
- [ ] Итоговое ревью (свежий ревьюер, самая сильная модель), исправления с тестами; карта кода; Obsidian.
