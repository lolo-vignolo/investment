export function addCandles15mToIso(isoTs: string, candles: number): string {
  const ms = new Date(isoTs).getTime();
  return new Date(ms + candles * 15 * 60 * 1000).toISOString();
}
