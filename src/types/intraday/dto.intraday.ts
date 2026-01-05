import { DataHealthCheck } from '../dataHealthCheck.types';

export type TimeframeIntraday = '15m';
export type IntradayStrategyId = 'INTRADAY_TREND' | 'INTRADAY_PULLBACK' | 'INTRADAY_BREAKOUT';

export type SetupState = 'VALID' | 'INCOMPLETE' | 'INVALID';
export type RrBucket = 'LOW' | 'OK' | 'GOOD';

export interface IntradayRunRequest {
  symbols: string[];
  strategies: IntradayStrategyId[];
  timeframe?: '15m'; // default 15m
  as_of?: { mode: 'LATEST' };
  options?: {
    include_evidence?: boolean;
    include_failed_reasons?: boolean;

    // solo tuyo
    capital_usd?: number;
    risk_budget_pct?: number;

    risk_controls?: {
      max_trades_per_day?: number;
      max_loss_r_per_day?: number;
      cooldown_candles_after_stop?: number;
    };
  };
}

export type IntradayAssessment = {
  version: 'v1.0';
  timeframe: '15m'; // ✅ renombrado
  as_of_candle_ts: string;
  as_of_candle_ts_ny: string;
  direction: TradeDirection;

  action: {
    price_to_buy: number;
    take_profit_price: number;
    stop_loss_price: number;
  };

  entry: {
    last_price: number;
    ema20_15m?: number;
    ema50_15m?: number;
    dist_to_ema20_pct?: number;
    dist_to_ema50_pct?: number;
    dist_to_resistance_pct?: number;
    dist_to_support_pct?: number;
  };

  risk: {
    invalidation_level: number;
    stop_distance_abs: number;
    stop_distance_pct: number;
  };

  reward: {
    target_level: number;
    target_distance_abs: number;
    target_distance_pct: number;
    target_source: 'RESISTANCE' | 'SWING' | 'RANGE_EXT' | 'TARGET_LEVEL' | 'UNKNOWN';
  };

  rr: {
    rr_ratio: number;
    rr_bucket: RrBucket;
  };

  verdict: {
    setup_state: SetupState;
    reason_codes: string[];
    notes: string[];
  };

  sizing_hint?: {
    capital_usd: number;
    risk_budget_pct: number;
    max_loss_usd: number;
    qty_estimate: number;
    assumptions: string[];
  };

  execution?: {
    spread_bps: number; // ej: 2 = 0.02%
    entry_slippage_bps: number; // ej: 3 = 0.03%
    stop_slippage_bps: number; // ej: 5 = 0.05%
    fees_bps: number; // ej: 1 = 0.01%
    entry_price_estimate: number;
    stop_fill_estimate: number;
    target_fill_estimate: number;
  };

  rr_after_costs?: {
    rr_ratio: number;
    rr_bucket: RrBucket;
  };
};

export type TradeabilityScore = {
  total: number; // 0-100
  components: { location: number; room: number; risk: number };
  normalization: {
    min_stop_pct: number;
    max_stop_pct: number;
    min_room_pct: number;
    max_dist_ema20_pct: number;
  };
};

export interface IntradaySignal {
  intraday_signal_id: string;
  strategy_id: IntradayStrategyId;
  strategy_version: string;

  symbol: string;
  exchange?: 'NYSE' | 'NASDAQ' | 'UNKNOWN';

  detected_at: string;
  timeframe: '15m';
  status: 'ACTIVE';

  summary: string;

  key_levels: {
    entry_reference: number | null;
    invalidation_level: number | null;
    target_level: number | null;
    units: 'PRICE';
  };

  assessment?: IntradayAssessment;
  score: TradeabilityScore;

  // ✅ Agregamos el snapshot de contexto para debug
  context_snapshot?: {
    vwap: number | null;
    dist_to_vwap_pct: number | null;
    rvol20: number | null;
    atr_pct: number;
    regime: 'TREND' | 'RANGE' | 'HIGH_VOL' | 'UNKNOWN';
  };
  evidence?: unknown;
}

export interface IntradayRunResponse {
  run_id: string;
  as_of: { mode: 'LATEST'; resolved_at: string };
  universe: { symbols_requested: number; symbols_processed: number };
  intraday_signals: IntradaySignal[];
  per_symbol: Array<{
    symbol: string;
    processed: boolean;
    strategies_evaluated: Array<{
      strategy_id: IntradayStrategyId;
      result: 'SIGNAL' | 'NO_SIGNAL' | 'ERROR';
      intraday_signal_id?: string;
      failed_reasons?: string[];
    }>;
    data_health?: {
      provider: 'mock' | 'polygon';
      level?: DataHealthCheck['level'];
      completeness_pct?: number;
      warnings?: string[];
      missing_candles_15m?: number;
      missing_volume_candles_15m?: number;
      missing_volume_pct?: number;
    };
  }>;
  errors: Array<{ symbol?: string; type: string; message: string }>;
}

export type TradeDirection = 'LONG' | 'SHORT';
