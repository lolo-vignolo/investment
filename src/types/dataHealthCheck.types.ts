export interface DataHealthCheck {
  level: 'EXCELLENT' | 'GOOD' | 'ACCEPTABLE' | 'POOR' | 'CRITICAL';

  candles_received: number;
  candles_expected: number; // objetivo (limit)
  missing_candles: number;
  completeness_pct: number;

  missing_volume_candles: number; // null/undefined
  zero_volume_candles: number; // volumen = 0 (no es missing)
  missing_volume_pct: number; // missingVolume / received
  zero_volume_pct: number; // zeroVolume / received

  recent_time_gaps: number;
  warnings: string[];

  // Tradeability general (para estrategia genérica)
  can_trade: boolean;

  // Tradeability en función de si la estrategia requiere volumen
  can_trade_price_only: boolean;
  can_trade_volume_dependent: boolean;
}
