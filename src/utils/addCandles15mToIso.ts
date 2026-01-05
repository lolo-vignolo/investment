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
  //   const end = 16 * 60; // 16:00
  const end = 16 * 60; // 16:00

  return nyMin >= start && nyMin <= end;
}

export function toNyLocalIso(isoTs: string): string {
  const d = new Date(isoTs);

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);

  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';

  // en-CA -> YYYY-MM-DD
  const yyyy = get('year');
  const mm = get('month');
  const dd = get('day');
  const hh = get('hour');
  const mi = get('minute');
  const ss = get('second');

  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}`;
}
