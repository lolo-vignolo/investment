export function addCandles15mToIso(isoTs: string, candles: number): string {
  const ms = new Date(isoTs).getTime();
  return new Date(ms + candles * 15 * 60 * 1000).toISOString();
}

function getNyParts(isoTs: string) {
  const d = new Date(isoTs);

  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(d);

  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';

  return { weekday, nyMin: hh * 60 + mm };
}

// RTH: 09:30–16:00 NY (Mon-Fri)
export function isRth15m(isoTs: string): boolean {
  const { weekday, nyMin } = getNyParts(isoTs);

  const isWeekday = weekday !== 'Sat' && weekday !== 'Sun';
  if (!isWeekday) return false;

  const start = 9 * 60 + 30; // 09:30
  const end = 16 * 60; // 16:00

  return nyMin >= start && nyMin <= end;
}
