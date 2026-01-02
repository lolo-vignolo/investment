import { Candle } from '../../types/market';

export function generateTrendCandles(params: {
  startPrice: number;
  bars: number; // antes: days
  driftPerBar: number;
  noise: number;
  startTsISO: string;
  stepMinutes: number; // NEW
}): Candle[] {
  const { startPrice, bars, driftPerBar, noise, startTsISO, stepMinutes } = params;

  const candles: Candle[] = [];
  let price = startPrice;
  let ts = new Date(startTsISO);

  for (let i = 0; i < bars; i++) {
    const rnd = (Math.random() - 0.5) * 2; // [-1, 1]
    const move = driftPerBar + rnd * noise;

    const open = price;
    const close = Math.max(1, price + move);
    const high = Math.max(open, close) + Math.abs(rnd) * (noise * 0.6);
    const low = Math.min(open, close) - Math.abs(rnd) * (noise * 0.6);

    candles.push({
      ts: ts.toISOString(),
      open: round(open),
      high: round(high),
      low: round(low),
      close: round(close),
      volume: 1_000_000 + Math.floor(Math.random() * 500_000),
    });

    price = close;
    ts = new Date(ts.getTime() + stepMinutes * 60 * 1000); // NEW
  }

  return candles;
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}
