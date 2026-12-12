"""Export 5m bars + lagged open interest from the TITAN archive on D: for tester/liq-check.mts.
Binary per coin: int32 n, uint32 minutes[n], float32 open, high, low, close, volume, taker_buy, oi (each [n]).
oi[i] = open interest at the START of bar i (metrics row of the previous window), so nothing looks ahead.
Usage: <venv-parquet python> -I tester/liq-export.py
"""
import sys
import numpy as np
import pyarrow.parquet as pq
import pyarrow.compute as pc

COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'LTC', 'BCH', 'NEAR',
         'ATOM', 'UNI', 'FIL', 'SUI', 'APT', 'ARB', 'OP']
FROM = 1669852800000  # 2022-12-01
TO = 1793491200000    # 2026-11-01
ROOT = 'D:/TITAN/RESEARCH/normalized'
M5 = 300000

for c in COINS:
    s = c + 'USDT'
    k = pq.read_table(f'{ROOT}/klines_1m/{s}.parquet', columns=['open_time', 'open', 'high', 'low', 'close', 'volume', 'taker_buy_volume'])
    k = k.filter(pc.and_(pc.greater_equal(k['open_time'], FROM), pc.less(k['open_time'], TO)))
    t = k['open_time'].to_numpy()
    order = np.argsort(t, kind='stable')
    t = t[order]
    t, first = np.unique(t, return_index=True)
    cols = {n: k[n].to_numpy()[order][first] for n in ['open', 'high', 'low', 'close', 'volume', 'taker_buy_volume']}
    b = (t // M5) * M5
    starts = np.flatnonzero(np.r_[True, b[1:] != b[:-1]])
    ends = np.r_[starts[1:], len(b)]
    bt = b[starts]
    o = cols['open'][starts]
    cl = cols['close'][ends - 1]
    h = np.maximum.reduceat(cols['high'], starts)
    lo = np.minimum.reduceat(cols['low'], starts)
    v = np.add.reduceat(cols['volume'], starts)
    buy = np.add.reduceat(cols['taker_buy_volume'], starts)
    m = pq.read_table(f'{ROOT}/metrics_5m/{s}.parquet', columns=['create_time', 'sum_open_interest'])
    mt = m['create_time'].to_numpy()
    mo = m['sum_open_interest'].to_numpy()
    lut = dict(zip(mt.tolist(), mo.tolist()))
    oi = np.array([lut.get(int(x) - M5, 0.0) for x in bt], dtype=np.float64)
    n = len(bt)
    with open(f'tester/data/liq/titan/{s}.bin', 'wb') as f:
        np.array([n], dtype=np.int32).tofile(f)
        (bt // 60000).astype(np.uint32).tofile(f)
        for a in (o, h, lo, cl, v, buy, oi):
            a.astype(np.float32).tofile(f)
    print(s, n, 'баров', f'ОИ есть у {np.mean(oi > 0) * 100:.1f}%', file=sys.stderr, flush=True)
