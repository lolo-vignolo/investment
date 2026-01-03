type IntradayKeyLevels = {
  entry_reference: number | null;
  invalidation_level: number | null;
  target_level: number | null;
  support?: number | null;
  resistance?: number | null;

  units: 'PRICE';
};

export type IntradayEvalResult = {
  ok: boolean;
  failed_reasons: string[];
  key_levels: IntradayKeyLevels;
  evidence?: any;
  direction: 'LONG' | 'SHORT';
};
