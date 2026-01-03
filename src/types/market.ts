export type Timeframe = '1d' | '15m';

export interface Candle {
  ts: string; // ISO
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface MarketData {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
}

export interface MarketSummary {
  symbol: string;
  name: string;
  market: string;
  locale: string;
  primary_exchange: string;
  type: string;
}

export interface MarketDataProvider {
  getCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    limit: number;
    from_ts?: string;
    to_ts?: string;
  }): Promise<MarketData>;
  getMarketSummary(symbol: string): Promise<MarketSummary>;
}
