import { IntradayStrategyId } from './dto.intraday';
import { Candle } from './market';

export type Trade = {
  symbol: string;
  strategy: string;
  entry_ts: string;
  exit_ts: string;
  entry_price: number;
  exit_price: number;
  pnl_abs: number;
  pnl_pct: number;
  r_multiple: number;
  outcome: 'WIN' | 'LOSS' | 'BREAKEVEN';
};

export type BacktestMetrics = {
  trades: number;
  win_rate: number;
  avg_r: number;
  expectancy_r: number;
  profit_factor: number;
  max_drawdown_r: number;
  sharpe_like: number;
  avg_duration_min: number;
};

export type ExecutionParams = {
  spread_bps: number;
  entry_slippage_bps: number;
  stop_slippage_bps: number;
  fees_bps: number;
};

export type BacktestParams = {
  symbol: string;
  candles15m: Candle[];
  strategies: IntradayStrategyId[];

  // ventana de evaluación
  startIndex?: number; // default: 140
  endIndex?: number; // default: candles.length - 2

  // salida
  maxBarsInTrade?: number; // default: 16 (4h)

  // ejecución realista
  execution_params: ExecutionParams;

  // filtros (opcional)
  minScore?: number; // ej. 70
};

export type BacktestTrade = {
  symbol: string;
  strategy_id: IntradayStrategyId;

  entry_ts: string;
  exit_ts: string;

  direction: 'LONG' | 'SHORT';

  entry_price: number;
  stop_price: number;
  target_price: number;

  exit_price: number;
  exit_reason: 'STOP' | 'TARGET' | 'TIMEOUT';

  rr_theoretical: number;
  rr_after_costs: number;

  pnl_r: number; // PnL en unidades R
  bars_held: number;

  score: number;

  notes?: string[];
};

export type BacktestRunResult = {
  symbol: string;
  trades: BacktestTrade[];
};
