import { MarketContext15m } from '../../types/intraday/intradayContext';

export type TimeFilterResult = {
  ok: boolean;
  failed_reasons: string[];
};

function getNyMinutesSinceMidnight(isoTs: string): number {
  const d = new Date(isoTs);

  // Convierte a hora NY usando Intl (maneja DST automáticamente)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);

  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);

  return hh * 60 + mm;
}

export function applyTimeAndGapFilters15m(ctx: MarketContext15m): TimeFilterResult {
  const failed: string[] = [];

  const nyMin = getNyMinutesSinceMidnight(ctx.as_of_ts);

  /**
   * Por qué evitamos esos horarios (resumen, sin ruido)
    Open (primeros 30 min): spreads altos, fills malos, volatilidad errática, muchas trampas y reversals.
    Lunch (mediodía): baja liquidez y volumen → falsos breakouts, price action “random”.
    Close (últimos 30 min): rebalanceos, closing auctions, swings violentos → stops saltan fácil y te saca “ruido”
   */

  // Market regular session NY: 09:30–16:00
  // Evitar:
  // - Open: 09:30–10:00
  // - Lunch: 12:00–13:00
  // - Close: 15:30–16:00

  const OPEN_AVOID_START = 9 * 60 + 30; // 09:30
  const OPEN_AVOID_END = 10 * 60 + 0; // 10:00

  const LUNCH_AVOID_START = 12 * 60 + 0; // 12:00
  const LUNCH_AVOID_END = 13 * 60 + 0; // 13:00

  const CLOSE_AVOID_START = 15 * 60 + 30; // 15:30
  const CLOSE_AVOID_END = 16 * 60 + 0; // 16:00

  if (nyMin >= OPEN_AVOID_START && nyMin < OPEN_AVOID_END) failed.push('TIME_FILTER: AVOID_OPEN');
  if (nyMin >= LUNCH_AVOID_START && nyMin < LUNCH_AVOID_END)
    failed.push('TIME_FILTER: AVOID_LUNCH');
  if (nyMin >= CLOSE_AVOID_START && nyMin < CLOSE_AVOID_END)
    failed.push('TIME_FILTER: AVOID_CLOSE');

  // --- GAP FILTER ---
  const gap = ctx.daily?.gap_pct;
  const GAP_MAX = 0.03; // 3% (ajustable)

  if (gap != null && Math.abs(gap) > GAP_MAX) {
    failed.push(`GAP_FILTER: GAP_TOO_BIG (> ${(GAP_MAX * 100).toFixed(1)}%)`);
  }

  return { ok: failed.length === 0, failed_reasons: failed };
}
