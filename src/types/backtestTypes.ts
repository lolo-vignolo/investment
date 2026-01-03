import { Candle } from '../types/market';
import { IntradayStrategyId } from './intraday/dto.intraday';

export type Side = 'LONG' | 'SHORT';

export type BacktestTrade = {
  symbol: string;
  strategy_id: IntradayStrategyId;

  side: Side;

  entry_ts: string;
  entry_price: number;

  stop_price: number;
  target_price: number;

  exit_ts: string;
  exit_price: number;

  outcome: 'WIN' | 'LOSS' | 'FLAT';
  r_multiple: number; // profit / risk
  pnl_abs: number;

  meta?: {
    score?: number;
    rr?: number;
    rr_after_costs?: number;
    gap_filter_applied?: boolean;
  };
};
export type BacktestRunParams = {
  symbols: string[];
  strategies: readonly IntradayStrategyId[];
  timeframe: '15m';

  execution_params?: {
    spread_bps?: number;
    entry_slippage_bps?: number;
    stop_slippage_bps?: number;
    fees_bps?: number;
  };

  capital_usd: number;
  risk_budget_pct: number;

  max_trades_per_day?: number;
  max_loss_r_per_day?: number;
  cooldown_candles_after_stop?: number;

  from_ts?: string;
  to_ts?: string;
};

export type BacktestRunResult = {
  params: BacktestRunParams;
  trades: BacktestTrade[];
  equity_curve: Array<{ ts: string; equity: number; dd_pct: number }>;
};
