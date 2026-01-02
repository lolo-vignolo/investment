import { MarketData, MarketDataProvider, Timeframe } from '../../types/market';
import { generateTrendCandles } from './generate';

const store: Record<string, Record<Timeframe, MarketData>> = {};

// Inicializa 2 símbolos: uno que debería dar señal, otro que no.
function init() {
  if (Object.keys(store).length) return;

  // AAPL: tendencia alcista clara (debería pasar Trend Stable)
  const aapl1d = generateTrendCandles({
    startPrice: 120,
    bars: 320,
    driftPerBar: 0.35,
    noise: 2.0,
    startTsISO: '2024-01-01T00:00:00Z',
    stepMinutes: 1440,
  });

  // 15m: para ahora solo contexto, generamos menos velas
  const aapl15m = generateTrendCandles({
    startPrice: aapl1d.at(-1)!.close,
    bars: 300,
    driftPerBar: 0.05,
    noise: 0.6,
    startTsISO: '2025-12-30T14:30:00Z',
    stepMinutes: 15,
  });

  const ibm1d = generateTrendCandles({
    startPrice: 150,
    bars: 320,
    driftPerBar: 0.05,
    noise: 0.9,
    startTsISO: '2024-01-01T00:00:00Z',
    stepMinutes: 1440, // 1 día
  });

  const ibm15m = generateTrendCandles({
    startPrice: ibm1d[ibm1d.length - 1].close,
    bars: 60,
    driftPerBar: 0.0,
    noise: 0.4,
    startTsISO: '2025-12-30T09:30:00Z',
    stepMinutes: 15, // 15 minutos
  });
  store['AAPL'] = {
    '1d': { symbol: 'AAPL', timeframe: '1d', candles: aapl1d },
    '15m': { symbol: 'AAPL', timeframe: '15m', candles: aapl15m },
  };

  store['IBM'] = {
    '1d': { symbol: 'IBM', timeframe: '1d', candles: ibm1d },
    '15m': { symbol: 'IBM', timeframe: '15m', candles: ibm15m },
  };
}

export class MockProvider implements MarketDataProvider {
  async getCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    limit: number;
  }): Promise<MarketData> {
    init();
    const data = store[params.symbol]?.[params.timeframe];

    if (!data) {
      const stepMinutes = params.timeframe === '15m' ? 15 : 1440;

      const candles = generateTrendCandles({
        startPrice: 100,
        bars: Math.max(params.limit, 60),
        driftPerBar: 0.05,
        noise: 0.8,
        startTsISO: '2024-01-01T00:00:00Z',
        stepMinutes,
      }).slice(-params.limit);

      return { symbol: params.symbol, timeframe: params.timeframe, candles };
    }

    return { ...data, candles: data.candles.slice(-params.limit) };
  }
}
