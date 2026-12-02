import { describe, it, expect } from 'vitest';
import { powerNowW, comfortOf, bucketKeys, bucketize, averageAt, energyStats, diffEvents } from '../../src/analytics/application/unit-insights.js';

// Convergent Testing G0: owner dashboard insights derived from real ESP32 data.

const live = (extra = {}) => ({ ready: true, online: 3, presence: false, light: false, climate: false, alarm: false, blindDeg: 0, ...extra });

describe('powerNowW', () => {
  it('mirrors the firmware estimate from the relay states', () => {
    expect(powerNowW(live())).toBe(1.5);
    expect(powerNowW(live({ light: true, climate: true }))).toBe(1210.5);
    expect(powerNowW(live({ online: 0 }))).toBeNull();
    expect(powerNowW({ ready: false })).toBeNull();
  });
});

describe('comfortOf', () => {
  it('rates temperature first, then humidity', () => {
    expect(comfortOf(null, 50)).toBeNull();
    expect(comfortOf(28, 50)).toBe('hot');
    expect(comfortOf(17, 50)).toBe('cold');
    expect(comfortOf(24, 75)).toBe('humid');
    expect(comfortOf(24, 20)).toBe('dry');
    expect(comfortOf(24, 50)).toBe('ok');
  });
});

describe('buckets', () => {
  it('covers the whole range and averages per bucket', () => {
    expect(bucketKeys(0, 180_000, 60_000)).toEqual([0, 60_000, 120_000, 180_000]);
    const map = bucketize([{ at: 1_000, value: 20 }, { at: 2_000, value: 22 }, { at: 70_000, value: null }], 60_000);
    expect(averageAt(map, 0)).toBe(21);
    expect(averageAt(map, 60_000)).toBeNull();
  });
});

describe('energyStats', () => {
  it('totals kWh and projects a month from the covered span', () => {
    const stats = energyStats({ 16: [{ timestamp: '2026-12-01T10:00:00Z', energyKwh: 0.5 }], 17: [{ timestamp: '2026-12-01T11:00:00Z', energyKwh: 0.5 }] });
    expect(stats.kwh).toBe(1);
    expect(stats.monthlyKwh).toBe(720);
    expect(stats.monthlyCost).toBeCloseTo(576);
    expect(energyStats({})).toBeNull();
  });
});

describe('diffEvents', () => {
  it('reports only real changes', () => {
    expect(diffEvents(live(), live())).toEqual([]);
    expect(diffEvents(null, live())).toEqual([]);
    expect(diffEvents(live(), live({ presence: true, light: true, blindDeg: 90 })).map((e) => e.key)).toEqual(['motion', 'lightOn', 'blind']);
    expect(diffEvents(live({ alarm: true }), live({ alarm: false, climate: true })).map((e) => e.key)).toEqual(['climateOn', 'alarmOff']);
    expect(diffEvents(live(), live({ online: 0, light: null, presence: null })).map((e) => e.key)).toEqual(['offline']);
  });
});
