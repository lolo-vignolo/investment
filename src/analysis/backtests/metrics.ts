import { BacktestTrade } from '../../types/backtestTypes';

export type BacktestMetrics = {
  trades: number;
  winrate: number; // 0-1
  avgR: number;
  expectancyR: number;
  profitFactor: number;
  maxDrawdownR: number;
  bestTradeR: number;
  worstTradeR: number;
  avgBarsHeld: number;
};

function round(n: number, d = 4) {
  const p = 10 ** d;
  return Math.round(n * p) / p;
}

export function computeMetrics(trades: BacktestTrade[]): BacktestMetrics {
  if (!trades.length) {
    return {
      trades: 0,
      winrate: 0,
      avgR: 0,
      expectancyR: 0,
      profitFactor: 0,
      maxDrawdownR: 0,
      bestTradeR: 0,
      worstTradeR: 0,
      avgBarsHeld: 0,
    };
  }

  const pnl = trades.map((t) => t.pnl_r);

  const wins = pnl.filter((r) => r > 0);
  const losses = pnl.filter((r) => r < 0);

  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLossAbs = Math.abs(losses.reduce((a, b) => a + b, 0));

  const winrate = wins.length / trades.length;
  const avgR = pnl.reduce((a, b) => a + b, 0) / trades.length;

  const avgWin = wins.length ? grossWin / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((a, b) => a + b, 0) / losses.length) : 0;

  const expectancyR = winrate * avgWin - (1 - winrate) * avgLoss;

  const profitFactor = grossLossAbs > 0 ? grossWin / grossLossAbs : 999;

  // equity curve in R
  let eq = 0;
  let peak = 0;
  let maxDD = 0;

  for (const r of pnl) {
    eq += r;
    if (eq > peak) peak = eq;
    const dd = peak - eq;
    if (dd > maxDD) maxDD = dd;
  }

  const avgBarsHeld = trades.reduce((a, t) => a + t.bars_held, 0) / trades.length;

  return {
    trades: trades.length,
    winrate: round(winrate),
    avgR: round(avgR),
    expectancyR: round(expectancyR),
    profitFactor: round(profitFactor),
    maxDrawdownR: round(maxDD),
    bestTradeR: round(Math.max(...pnl)),
    worstTradeR: round(Math.min(...pnl)),
    avgBarsHeld: round(avgBarsHeld, 2),
  };
}

export function groupBy<T extends string>(
  trades: BacktestTrade[],
  keyFn: (t: BacktestTrade) => T,
): Map<T, BacktestTrade[]> {
  const out = new Map<T, BacktestTrade[]>();
  for (const t of trades) {
    const k = keyFn(t);
    const arr = out.get(k) ?? [];
    arr.push(t);
    out.set(k, arr);
  }
  return out;
}
