const strategyValidationRules: Record<
  string,
  { minCandles: number; requiresVolume: boolean; requiresPrice: boolean }
> = {
  INTRADAY_BREAKOUT: { minCandles: 80, requiresVolume: true, requiresPrice: true },
  INTRADAY_PULLBACK: { minCandles: 140, requiresVolume: false, requiresPrice: true },
  INTRADAY_TREND: { minCandles: 120, requiresVolume: true, requiresPrice: true },
  GENERIC: { minCandles: 100, requiresVolume: true, requiresPrice: false },
};

export function getStrategyValidationRules(strategyId: string) {
  return (
    strategyValidationRules[strategyId] || {
      minCandles: 50,
      requiresVolume: false,
      requiresPrice: false,
    }
  );
}
