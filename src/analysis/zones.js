// The clocks of other places.

const MINUTE = 60_000;
const formats = new Map();
/** How far the clock of a zone is from UTC at a moment. */
export function shiftOf(zone, t) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }));
  const part = Object.fromEntries(formats.get(zone).formatToParts(t).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute) - Math.floor(t / MINUTE) * MINUTE;
}
