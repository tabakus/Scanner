import type { Derivatives } from '@sm/shared';

/** Answers are reused for this long per symbol. */
export const DERIVATIVES_TTL_MS = 60_000;

/** Open interest, funding and the crowd's long/short ratio from public Binance futures endpoints. */
export class DerivativesSource {
  private readonly cache = new Map<string, { at: number; value: Promise<Derivatives> }>();

  constructor(
    private readonly json: (path: string) => Promise<unknown>,
    private readonly now: () => number = Date.now,
  ) {}

  get(symbol: string): Promise<Derivatives> {
    const hit = this.cache.get(symbol);
    if (hit && this.now() - hit.at < DERIVATIVES_TTL_MS) return hit.value;
    const value = this.load(symbol);
    this.cache.set(symbol, { at: this.now(), value });
    return value;
  }

  private async load(symbol: string): Promise<Derivatives> {
    const orNull = <T>(p: Promise<unknown>): Promise<T | null> => p.then((x) => x as T, () => null);
    const [oiHist, premium, ls] = await Promise.all([
      orNull<{ sumOpenInterestValue: string }[]>(this.json(`/futures/data/openInterestHist?symbol=${symbol}&period=1h&limit=25`)),
      orNull<{ lastFundingRate: string; nextFundingTime: number }>(this.json(`/fapi/v1/premiumIndex?symbol=${symbol}`)),
      orNull<{ longShortRatio: string }[]>(this.json(`/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=1h&limit=1`)),
    ]);
    const num = (x: string | undefined) => (x === undefined || !Number.isFinite(Number(x)) ? null : Number(x));
    const first = num(oiHist?.[0]?.sumOpenInterestValue);
    const oi = num(oiHist?.at(-1)?.sumOpenInterestValue);
    return {
      oi,
      oiChange24h: oi !== null && first ? (oi - first) / first : null,
      funding: num(premium?.lastFundingRate),
      nextFunding: premium?.nextFundingTime ? Number(premium.nextFundingTime) : null,
      lsAccounts: num(ls?.[0]?.longShortRatio),
    };
  }
}
