// Pure helpers for the owner dashboard. Everything here is derived from REAL ESP32 data:
// the live summary (live-summary.js) and the stored telemetry (GET /devices/{id}/energy).
import { blindPercent } from '../../devices/application/control-layout.js';

// Same watts the firmware uses to estimate energy (publicarTodo): light 10 W, climate 1200 W,
// anything idle 0.5 W. ponytail: estimate, replace with a PZEM-004T reading when one is wired.
export const WATTS = { light: 10, climate: 1200, idle: 0.5 };
// ponytail: flat Lima residential tariff (S/ per kWh); make it configurable if billing matters.
export const TARIFF_PEN_PER_KWH = 0.8;

// Power the unit draws right now, from what the relays are really doing.
export function powerNowW(summary) {
  if (!summary?.ready || !summary.online) return null;
  const idle = summary.online * WATTS.idle;
  return idle + (summary.light ? WATTS.light - WATTS.idle : 0) + (summary.climate ? WATTS.climate - WATTS.idle : 0);
}

// Comfort verdict from the node's temperature and humidity.
export function comfortOf(temperature, humidity) {
  if (temperature == null) return null;
  if (temperature > 26) return 'hot';
  if (temperature < 19) return 'cold';
  if (humidity != null && humidity > 70) return 'humid';
  if (humidity != null && humidity < 30) return 'dry';
  return 'ok';
}

// Uniform time buckets from `from` to `to`, so the chart axis has no holes.
export function bucketKeys(from, to, bucketMs) {
  const keys = [];
  for (let k = Math.floor(from / bucketMs) * bucketMs; k <= to; k += bucketMs) keys.push(k);
  return keys;
}

// [{at, value}] -> Map(bucket -> {sum, count})
export function bucketize(points, bucketMs) {
  const map = new Map();
  for (const { at, value } of points) {
    if (value == null || !Number.isFinite(value)) continue;
    const key = Math.floor(at / bucketMs) * bucketMs;
    const cell = map.get(key) ?? { sum: 0, count: 0 };
    cell.sum += value;
    cell.count += 1;
    map.set(key, cell);
  }
  return map;
}

export const averageAt = (map, key) => {
  const cell = map.get(key);
  return cell?.count ? cell.sum / cell.count : null;
};
export const sumAt = (map, key) => map.get(key)?.sum ?? 0;

// Energy stats over the stored readings of every device: total kWh and a monthly projection
// based on the time span actually covered by data.
export function energyStats(readingsByDevice) {
  const all = Object.values(readingsByDevice ?? {}).flat();
  if (!all.length) return null;
  const kwh = all.reduce((total, reading) => total + (Number(reading.energyKwh) || 0), 0);
  const times = all.map((reading) => Date.parse(reading.timestamp)).filter(Number.isFinite);
  const hours = (Math.max(...times) - Math.min(...times)) / 3_600_000;
  const monthlyKwh = hours > 0.01 ? (kwh / hours) * 24 * 30 : null;
  return {
    kwh,
    cost: kwh * TARIFF_PEN_PER_KWH,
    monthlyKwh,
    monthlyCost: monthlyKwh == null ? null : monthlyKwh * TARIFF_PEN_PER_KWH,
  };
}

// What changed between two live summaries, as feed events. Unknown values (null) never fire.
export function diffEvents(prev, next) {
  if (!prev?.ready || !next?.ready) return [];
  const events = [];
  const flip = (field, on, off) => {
    if (prev[field] == null || next[field] == null || prev[field] === next[field]) return;
    events.push({ key: next[field] ? on : off });
  };
  if (prev.online > 0 && next.online === 0) events.push({ key: 'offline' });
  if (prev.online === 0 && next.online > 0) events.push({ key: 'online' });
  if (prev.presence === false && next.presence === true) events.push({ key: 'motion' });
  flip('light', 'lightOn', 'lightOff');
  flip('climate', 'climateOn', 'climateOff');
  flip('alarm', 'alarmOn', 'alarmOff');
  if (prev.blindDeg != null && next.blindDeg != null && Math.abs(prev.blindDeg - next.blindDeg) >= 5) {
    events.push({ key: 'blind', percent: blindPercent(next.blindDeg) });
  }
  return events;
}
