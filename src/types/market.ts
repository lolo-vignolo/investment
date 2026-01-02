export type Timeframe = "1d" | "15m";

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

export interface MarketDataProvider {
  getCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    limit: number;
  }): Promise<MarketData>;
}