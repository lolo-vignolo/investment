export type TimeframeSwing = '1d' | '15m';
export type StrategyIdSwing = 'TREND_STABLE' | 'PULLBACK_TREND' | 'BREAKOUT_CONFIRMED';
export type StrategyResult = 'SIGNAL' | 'NO_SIGNAL' | 'ERROR';

export interface SwingRunRequest {
  symbols: string[];
  strategies: StrategyIdSwing[];
  timeframes?: { primary?: '1d'; secondary?: '15m' }; // opcional, default 1d/15m
  as_of?: { mode: 'LATEST' };
  options?: {
    include_evidence?: boolean;
    include_failed_reasons?: boolean;
    max_signals_per_symbol?: number;
  };
}

export interface SwingSignal {
  signal_id: string;
  strategy_id: StrategyIdSwing;
  strategy_version: string;
  symbol: string;
  exchange?: 'NYSE' | 'NASDAQ' | 'UNKNOWN';
  detected_at: string;
  primary_timeframe: '1d' | '15m';
  status: 'ACTIVE';

  summary: string;
  conditions_met: string[];
  risk_notes: string[];

  key_levels: {
    reference_level: number | null;
    invalidation_level: number | null;
    support: number | null;
    resistance: number | null;
    units: 'PRICE';
  };

  evidence?: unknown;
}

export interface SwingSymbolReport {
  symbol: string;
  processed: boolean;
  strategies_evaluated: Array<{
    strategy_id: StrategyIdSwing;
    result: StrategyResult;
    signal_id?: string;
    failed_reasons?: string[];
  }>;
  data_health?: {
    provider: 'mock' | 'polygon';
    missing_candles_1d?: number;
    missing_candles_15m?: number;
  };
}

export interface SwingRunResponse {
  run_id: string;
  as_of: { mode: 'LATEST'; resolved_at: string };
  universe: { symbols_requested: number; symbols_processed: number };
  signals: SwingSignal[];
  per_symbol: SwingSymbolReport[];
  errors: Array<{ symbol?: string; type: string; message: string }>;
}
