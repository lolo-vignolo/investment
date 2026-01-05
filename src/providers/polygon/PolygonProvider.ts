import { MarketDataProvider, MarketData, Timeframe } from '../../types/market';
import { DateTime } from 'luxon';
type PolygonAgg = {
  t: number; // timestamp ms
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
};

type PolygonAggsResponse = {
  status: 'OK' | 'ERROR';
  ticker?: string;
  results?: PolygonAgg[];
  queryCount?: number;
  resultsCount?: number;
  adjusted?: boolean;
  request_id?: string;
  error?: string;
};

function toISO(ms: number) {
  return new Date(ms).toISOString();
}

function yyyyMmDd(d: Date) {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function subDaysUTC(date: Date, days: number) {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() - days);
  return d;
}

function timeframeToPolygon(tf: Timeframe): { multiplier: number; timespan: 'minute' | 'day' } {
  if (tf === '15m') return { multiplier: 15, timespan: 'minute' };
  return { multiplier: 1, timespan: 'day' };
}

function daysForLimit(tf: Timeframe, limit: number) {
  // Polygon range endpoint pide from/to. Para no quedarnos cortos:
  // - 1d: limit ~ 320 => pedimos 450 días
  // - 15m: limit ~ 200 => pedimos 7 días (sobran velas)
  if (tf === '1d') return Math.max(450, Math.ceil(limit * 1.5));
  // 15m: 26 velas/día aprox (6.5h). 200 velas ~ 8 días de mercado
  return 14;
}

export class PolygonProvider implements MarketDataProvider {
  private apiKey: string;
  private baseUrl: string;

  // rate limit simple: 5 req / 60s
  private readonly maxPerWindow = 5;
  private readonly windowMs = 60_000;
  private requestTimestamps: number[] = [];

  constructor(opts?: { apiKey?: string; baseUrl?: string }) {
    this.apiKey = opts?.apiKey ?? process.env.POLYGON_API_KEY ?? '';
    this.baseUrl = opts?.baseUrl ?? process.env.POLYGON_BASE_URL ?? 'https://api.polygon.io';
    if (!this.apiKey) throw new Error('POLYGON_API_KEY missing');
  }

  private async throttle(): Promise<void> {
    const now = Date.now();
    // limpiamos timestamps fuera de ventana
    this.requestTimestamps = this.requestTimestamps.filter((t) => now - t < this.windowMs);

    if (this.requestTimestamps.length < this.maxPerWindow) {
      this.requestTimestamps.push(now);
      return;
    }

    // esperamos hasta que salga el más viejo
    const oldest = this.requestTimestamps[0];
    const waitMs = this.windowMs - (now - oldest) + 50; // +50ms buffer

    await new Promise((r) => setTimeout(r, waitMs));

    // reintentar
    return this.throttle();
  }

  async getCandles(params: {
    symbol: string;
    timeframe: Timeframe;
    limit: number;
    from_ts?: string;
    to_ts?: string;
  }): Promise<MarketData> {
    await this.throttle();

    const { symbol, timeframe, limit, from_ts, to_ts } = params;
    //adapter for request
    const { multiplier, timespan } = timeframeToPolygon(timeframe);

    // const toDate = to_ts ? new Date(to_ts) : subDaysUTC(new Date(), 1);
    const toDate = to_ts
      ? new Date(to_ts)
      : timeframe === '15m'
        ? subDaysUTC(new Date(), 0)
        : subDaysUTC(new Date(), 1);

    const fromDate = from_ts
      ? new Date(from_ts)
      : subDaysUTC(toDate, daysForLimit(timeframe, limit));

    // const from = yyyyMmDd(fromDate);
    // const to = yyyyMmDd(toDate);

    const from = '2025-11-21';
    const to = '2025-12-30';

    const startMs = DateTime.fromISO(`${from}T11:00:00`, { zone: 'America/New_York' }).toMillis();

    const endMs = DateTime.fromISO(`${to}T15:00:00`, { zone: 'America/New_York' }).toMillis();
    console.log({ from, to });

    const url =
      `${this.baseUrl}/v2/aggs/ticker/${encodeURIComponent(symbol)}` +
      `/range/${multiplier}/${timespan}/${from}/${to}` +
      `?adjusted=true&sort=asc&limit=50000&apiKey=${this.apiKey}`;

    const res = await fetch(url);

    if (!res.ok) {
      const text = await res.text().catch(() => '');

      throw new Error(`Polygon HTTP ${res.status} for ${symbol} ${timeframe}. ${text}`);
    }

    const json = (await res.json()) as PolygonAggsResponse;
    if (json.status !== 'OK') {
      throw new Error(`Polygon error for ${symbol} ${timeframe}: ${json.error ?? 'unknown error'}`);
    }

    const results = json.results ?? [];
    console.log('lastCandel', toISO(results[results.length - 1].t));

    const candles = results
      .map((r) => ({
        ts: toISO(r.t),
        open: r.o,
        high: r.h,
        low: r.l,
        close: r.c,
        volume: r.v ?? undefined,
      }))
      .sort((a, b) => a.ts.localeCompare(b.ts));

    const sliced = candles.length > limit ? candles.slice(-limit) : candles;

    return { symbol, timeframe, candles: sliced };
  }

  async getMarketSummary(symbol: string): Promise<any> {
    await this.throttle();

    const url =
      `${this.baseUrl}/v2/snapshot/locale/us/markets/stocks/tickers/` +
      `${encodeURIComponent(symbol)}?apiKey=${this.apiKey}`;

    const res = await fetch(url);

    if (!res.ok) {
      const text = await res.text().catch(() => '');

      throw new Error(`Polygon HTTP ${res.status} for market summary ${symbol}. ${text}`);
    }

    const json = await res.json();
    return json;
  }
}
