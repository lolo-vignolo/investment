export type Regime = 'TREND' | 'RANGE' | 'HIGH_VOL' | 'UNKNOWN';

export type DailyLevels = {
  prev_high: number | null;
  prev_low: number | null;
  prev_close: number | null;
  today_open: number | null;
  gap_pct: number | null;
};

export type MarketContext15m = {
  timeframe: '15m';
  as_of_ts: string;
  price: number;

  ema20: number;
  ema50: number;
  atr14: number;
  atr_pct: number;

  vwap: number | null;
  dist_to_vwap_pct: number | null;

  rvol20: number | null;
  dollar_volume_last: number | null;

  daily: DailyLevels;

  regime: Regime;

  data_health: {
    missing_volume_candles: number;
    missing_candles: number;
    expected_limit: number | null;
    candles_received: number;
  };
};
