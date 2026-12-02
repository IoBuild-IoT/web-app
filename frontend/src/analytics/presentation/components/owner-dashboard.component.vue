<script>
// Session memory shared across visits to the dashboard (module scope survives unmounts):
// the activity feed and the humidity samples are built from live readings while the page polls.
// ponytail: session-only; persist via an Influx history endpoint if they must survive a reload.
import { ref as moduleRef } from 'vue';
const feed = moduleRef([]);
const humiditySamples = moduleRef([]);
const FEED_MAX = 30;
const HUMIDITY_MAX = 1500; // ~75 min of 3 s polls
</script>

<script setup>
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Line, Bar } from 'vue-chartjs';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Legend, Filler } from 'chart.js';
import LivePanel from './live-panel.component.vue';
import HardwareLinkBanner from '../../../devices/presentation/components/hardware-link-banner.vue';
import { useHardwareLinkStore } from '../../../devices/application/hardware-link.store.js';
import { isDeviceUp, summarizeLive } from '../../application/live-summary.js';
import { powerNowW, comfortOf, bucketKeys, bucketize, averageAt, sumAt, energyStats, diffEvents } from '../../application/unit-insights.js';
import { formatSeen } from '../../../devices/application/control-layout.js';
import { AnalyticsApi } from '../../infrastructure/analytics-api.js';
import { useAutoRefresh } from '../../../shared/application/auto-refresh.js';
import { DASHBOARD_REFRESH_MS } from '../../../shared/infrastructure/constants.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Legend, Filler);

const props = defineProps({ dashboard: { type: Object, required: true } });
const { t, locale } = useI18n();
const api = new AnalyticsApi();
const link = useHardwareLinkStore();

// ---- Devices and live state ----------------------------------------------------------
const devices = computed(() => props.dashboard?.deviceHealthStatus ?? []);
const deviceIds = computed(() => devices.value.map((d) => d.deviceId));
const live = computed(() => summarizeLive(devices.value, link.readings));
const refreshSeconds = DASHBOARD_REFRESH_MS / 1000;
const unit = computed(() => props.dashboard?.myUnitsDetails?.[0] ?? null);

const TYPE_ICON = { SmartLight: 'pi-lightbulb', AirConditioner: 'pi-sun', EdgeNode: 'pi-microchip' };
const TYPE_COLOR = { SmartLight: '#F59E0B', AirConditioner: '#3B82F6', EdgeNode: '#8B5CF6' };

// ---- KPIs -----------------------------------------------------------------------------
const power = computed(() => powerNowW(live.value));
const comfort = computed(() => comfortOf(live.value.temperature, live.value.humidity));
const alerts = computed(() => (live.value.ready ? live.value.alerts : null));

// ---- Stored telemetry (real readings saved by the API) ---------------------------------
const RANGES = { '15m': { ms: 15 * 60_000, bucket: 60_000 }, '1h': { ms: 60 * 60_000, bucket: 5 * 60_000 } };
const range = ref('15m');
const rangeOptions = computed(() => [
  { label: t('analytics.owner.range.15m'), value: '15m' },
  { label: t('analytics.owner.range.1h'), value: '1h' },
]);
const history = ref({});     // deviceId -> [{timestamp, energyKwh, temperatureC}]
const historyTo = ref(Date.now());
const historyLoaded = ref(false);

async function loadHistory() {
  if (!deviceIds.value.length) return;
  const to = Date.now();
  const from = to - RANGES[range.value].ms;
  const pairs = await Promise.all(deviceIds.value.map(async (id) => {
    try { return [id, await api.getDeviceEnergy(id, new Date(from).toISOString(), new Date(to).toISOString())]; } catch { return [id, []]; }
  }));
  history.value = Object.fromEntries(pairs);
  historyTo.value = to;
  historyLoaded.value = true;
}
watch([range, deviceIds], loadHistory, { immediate: true });
// History moves slower than the live tiles: refresh it every 15 s, only while the ESP32 reports.
useAutoRefresh(() => (link.connected ? loadHistory() : null), 15_000);

const stats = computed(() => energyStats(history.value));

const axis = computed(() => {
  const { ms, bucket } = RANGES[range.value];
  const end = Math.max(historyTo.value, link.checkedAt);
  const keys = bucketKeys(end - ms, end, bucket);
  const fmt = new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' });
  return { bucket, keys, labels: keys.map((k) => fmt.format(k)) };
});
const points = (rows, field) => (rows ?? []).map((r) => ({ at: Date.parse(r.timestamp), value: Number(r[field]) }));

// The node measures the room; fall back to any device that reports a temperature.
const climateSource = computed(() => {
  const node = devices.value.find((d) => d.type === 'EdgeNode');
  return history.value[node?.deviceId] ?? Object.values(history.value).find((rows) => rows?.some((r) => r.temperatureC > 0)) ?? [];
});

// ---- Chart styling: quiet axes, one highlighted "now" point, real ranges ------------------
const TEMP = '#EA580C';
const HUM = '#0EA5E9';
const lastIndex = (data) => data.reduce((last, v, i) => (v == null ? last : i), -1);
const nowDot = (data) => data.map((_, i) => (i === lastIndex(data) ? 3.5 : 0));
const fade = (rgb) => ({ chart }) => {
  const area = chart.chartArea;
  if (!area) return 'transparent';
  const gradient = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
  gradient.addColorStop(0, `rgba(${rgb}, 0.16)`);
  gradient.addColorStop(1, `rgba(${rgb}, 0)`);
  return gradient;
};

const climateChart = computed(() => {
  const { bucket, keys, labels } = axis.value;
  const temps = bucketize(points(climateSource.value, 'temperatureC').filter((p) => p.value > 0), bucket);
  const hums = bucketize(humiditySamples.value, bucket);
  if (!temps.size && !hums.size) return null;
  const tempData = keys.map((k) => round(averageAt(temps, k), 1));
  const datasets = [
    { label: t('analytics.owner.live.tiles.temperature'), data: tempData, borderColor: TEMP, backgroundColor: fade('234, 88, 12'), borderWidth: 2, fill: true, cubicInterpolationMode: 'monotone', spanGaps: true, pointRadius: nowDot(tempData), pointBackgroundColor: TEMP, pointBorderColor: '#fff', pointBorderWidth: 2, pointHoverRadius: 4, yAxisID: 'y' },
  ];
  // Humidity only exists for this session; no empty axis until it has data.
  if (hums.size) {
    const humData = keys.map((k) => round(averageAt(hums, k), 0));
    datasets.push({ label: t('analytics.owner.live.tiles.humidity'), data: humData, borderColor: HUM, borderWidth: 1.5, fill: false, cubicInterpolationMode: 'monotone', spanGaps: true, pointRadius: nowDot(humData), pointBackgroundColor: HUM, pointBorderColor: '#fff', pointBorderWidth: 2, pointHoverRadius: 4, yAxisID: 'y1' });
  }
  return { labels, datasets };
});

// Loads only: the node itself is a constant 0.5 W and would just add noise to every bar.
const LOADS = ['AirConditioner', 'SmartLight'];
const energySeries = computed(() => {
  const { bucket, keys } = axis.value;
  return devices.value
    .filter((d) => LOADS.includes(d.type))
    .map((d) => {
      const map = bucketize(points(history.value[d.deviceId], 'energyKwh'), bucket);
      const data = keys.map((k) => round(sumAt(map, k) * 1000, 3));
      return { name: shortName(d.deviceName), color: TYPE_COLOR[d.type], data, total: data.reduce((a, v) => a + (v ?? 0), 0) };
    });
});
const energyChart = computed(() => {
  const series = energySeries.value.filter((s) => s.total > 0);
  if (!series.length) return null;
  return {
    labels: axis.value.labels,
    datasets: series.map((s) => ({ label: s.name, data: s.data, backgroundColor: s.color, borderRadius: 3, borderSkipped: false, barPercentage: 0.7, categoryPercentage: 0.9, stack: 'wh' })),
  };
});

const tick = { color: '#9CA3AF', font: { size: 11 } };
const grid = { color: '#F1F5F9', drawTicks: false };
const tooltip = { backgroundColor: '#111827', padding: 10, cornerRadius: 8, boxWidth: 8, boxHeight: 8, boxPadding: 4, usePointStyle: true, titleFont: { size: 12, weight: '500' }, bodyFont: { size: 12 } };
const baseOptions = { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip } };
const xAxis = (limit) => ({ grid: { display: false }, border: { display: false }, ticks: { ...tick, maxTicksLimit: limit, maxRotation: 0, padding: 8 } });

const climateOptions = computed(() => {
  const temps = (climateChart.value?.datasets[0]?.data ?? []).filter((v) => v != null);
  // Never zoom below a 2 °C window: 0.1 °C of sensor noise must not look like a heat wave.
  const lo = temps.length ? Math.min(...temps) : 20;
  const hi = temps.length ? Math.max(...temps) : 30;
  const mid = (lo + hi) / 2;
  const half = Math.max(1, (hi - lo) / 2 + 0.5);
  return {
    ...baseOptions,
    plugins: { ...baseOptions.plugins, tooltip: { ...tooltip, callbacks: { label: (c) => ` ${c.dataset.label}: ${c.parsed.y}${c.dataset.yAxisID === 'y' ? ' °C' : ' %'}` } } },
    scales: {
      x: xAxis(6),
      y: { min: Math.floor(mid - half), max: Math.ceil(mid + half), grid, border: { display: false }, ticks: { ...tick, maxTicksLimit: 5, padding: 8, callback: (v) => `${v}°` } },
      y1: { display: (climateChart.value?.datasets.length ?? 0) > 1, position: 'right', min: 0, max: 100, grid: { display: false }, border: { display: false }, ticks: { ...tick, color: HUM, stepSize: 25, padding: 8, callback: (v) => `${v}%` } },
    },
  };
});
const energyOptions = {
  ...baseOptions,
  plugins: { ...baseOptions.plugins, tooltip: { ...tooltip, callbacks: { label: (c) => ` ${c.dataset.label}: ${c.parsed.y} Wh` } } },
  scales: {
    x: { ...xAxis(4), stacked: true },
    y: { stacked: true, beginAtZero: true, grid, border: { display: false }, ticks: { ...tick, maxTicksLimit: 4, padding: 8, callback: (v) => (v >= 1 ? `${Math.round(v)} Wh` : `${v.toFixed(2)}`) } },
  },
};

// ---- Activity feed + humidity samples from the live polling ------------------------------
watch(live, (next, prev) => {
  if (next.ready && next.humidity != null && link.connected) {
    humiditySamples.value = [...humiditySamples.value, { at: link.checkedAt, value: next.humidity }].slice(-HUMIDITY_MAX);
  }
  const events = diffEvents(prev, next).map((e) => ({ ...e, at: Date.now(), id: `${Date.now()}-${e.key}` }));
  if (events.length) feed.value = [...events.reverse(), ...feed.value].slice(0, FEED_MAX);
});

const FEED_STYLE = {
  online: ['pi-wifi', 'ok'], offline: ['pi-ban', 'alert'], motion: ['pi-eye', 'violet'],
  lightOn: ['pi-lightbulb', 'amber'], lightOff: ['pi-lightbulb', 'idle'],
  climateOn: ['pi-sun', 'info'], climateOff: ['pi-sun', 'idle'],
  alarmOn: ['pi-bell', 'alert'], alarmOff: ['pi-check-circle', 'ok'], blind: ['pi-arrows-v', 'teal'],
};
const timeFmt = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit', second: '2-digit' }));

// ---- Device list -------------------------------------------------------------------------
const seenLabel = (id) => {
  const value = formatSeen(link.readings[id]?.lastSeen, link.checkedAt);
  return value ? t(`devices.board.seen.${value.unit}`, { n: value.amount }) : '—';
};

// "Air Conditioner - Unit 101" -> "Air Conditioner": the unit is already in the page header.
const shortName = (name) => String(name ?? '').replace(/\s*-\s*Unit\s+\S+$/i, '');

function round(value, digits) {
  return value == null ? null : Number(value.toFixed(digits));
}
</script>

<template>
  <div class="owner-dashboard">
    <header class="od-head">
      <div>
        <h2 class="od-title">{{ $t('analytics.owner.title') }}</h2>
        <p class="od-sub">
          <template v-if="unit">{{ $t('analytics.owner.unitLine', { room: unit.roomNumber || unit.unitId, floor: unit.floor, project: unit.projectName }) }}</template>
          <template v-else>{{ $t('analytics.owner.subtitle') }}</template>
        </p>
      </div>
    </header>

    <HardwareLinkBanner :device-ids="deviceIds" />
    <LivePanel :summary="live" :seconds="refreshSeconds" />

    <!-- KPIs computed from the live relay states and the stored readings -->
    <div class="stats-grid">
      <div class="kpi">
        <span class="kpi__icon kpi__icon--amber"><i class="pi pi-bolt" /></span>
        <span class="kpi__label">{{ $t('analytics.owner.kpi.power') }}</span>
        <strong class="kpi__value">{{ power == null ? '—' : power >= 100 ? `${Math.round(power)} W` : `${power.toFixed(1)} W` }}</strong>
        <span class="kpi__hint">{{ $t('analytics.owner.kpi.powerHint') }}</span>
      </div>
      <div class="kpi">
        <span class="kpi__icon kpi__icon--violet"><i class="pi pi-chart-bar" /></span>
        <span class="kpi__label">{{ $t('analytics.owner.kpi.energy', { range: $t(`analytics.owner.range.${range}`) }) }}</span>
        <strong class="kpi__value">{{ stats ? `${(stats.kwh * 1000).toFixed(1)} Wh` : '—' }}</strong>
        <span class="kpi__hint">{{ stats ? `S/ ${stats.cost.toFixed(2)}` : $t('analytics.owner.kpi.noReadings') }}</span>
      </div>
      <div class="kpi">
        <span class="kpi__icon kpi__icon--green"><i class="pi pi-wallet" /></span>
        <span class="kpi__label">{{ $t('analytics.owner.kpi.monthly') }}</span>
        <strong class="kpi__value">{{ stats?.monthlyCost != null ? `S/ ${stats.monthlyCost.toFixed(2)}` : '—' }}</strong>
        <span class="kpi__hint">{{ stats?.monthlyKwh != null ? $t('analytics.owner.kpi.monthlyHint', { kwh: Math.round(stats.monthlyKwh) }) : $t('analytics.owner.kpi.noReadings') }}</span>
      </div>
      <div class="kpi" :class="{ 'kpi--warn': comfort && comfort !== 'ok' }">
        <span class="kpi__icon kpi__icon--blue"><i class="pi pi-face-smile" /></span>
        <span class="kpi__label">{{ $t('analytics.owner.kpi.comfort') }}</span>
        <strong class="kpi__value">{{ comfort ? $t(`analytics.owner.comfort.${comfort}`) : '—' }}</strong>
        <span class="kpi__hint">{{ $t('analytics.owner.kpi.comfortHint') }}</span>
      </div>
      <div class="kpi" :class="{ 'kpi--alert': alerts > 0 }">
        <span class="kpi__icon kpi__icon--red"><i class="pi pi-bell" /></span>
        <span class="kpi__label">{{ $t('analytics.owner.kpi.alerts') }}</span>
        <strong class="kpi__value">{{ alerts ?? '—' }}</strong>
        <span class="kpi__hint">{{ live.alarm ? $t('analytics.owner.kpi.alarmActive') : $t('analytics.owner.kpi.alertsHint') }}</span>
      </div>
    </div>

    <!-- Trends -->
    <div class="od-toolbar">
      <h3 class="od-section">{{ $t('analytics.owner.trends') }}</h3>
      <pv-select-button v-model="range" :options="rangeOptions" option-label="label" option-value="value" :allow-empty="false" />
    </div>
    <div class="charts-grid">
      <section class="card">
        <h4 class="card__title"><i class="pi pi-chart-line" /> {{ $t('analytics.owner.charts.climate') }}</h4>
        <p class="card__sub">{{ $t('analytics.owner.charts.climateSub') }}</p>
        <ul class="legend">
          <li><span class="legend__dot" :style="{ background: TEMP }" />{{ $t('analytics.owner.live.tiles.temperature') }} <strong>{{ live.temperature == null ? '—' : `${live.temperature.toFixed(1)} °C` }}</strong></li>
          <li v-if="(climateChart?.datasets.length ?? 0) > 1"><span class="legend__dot" :style="{ background: HUM }" />{{ $t('analytics.owner.live.tiles.humidity') }} <strong>{{ live.humidity == null ? '—' : `${Math.round(live.humidity)} %` }}</strong></li>
        </ul>
        <div class="chart-wrapper">
          <Line v-if="climateChart" :data="climateChart" :options="climateOptions" />
          <p v-else class="no-data">{{ historyLoaded ? $t('analytics.owner.noData.trend') : $t('devices.telemetry.loading') }}</p>
        </div>
      </section>
      <section class="card">
        <h4 class="card__title"><i class="pi pi-bolt" /> {{ $t('analytics.owner.charts.energy') }}</h4>
        <p class="card__sub">{{ $t('analytics.owner.charts.energySub') }}</p>
        <ul class="legend">
          <li v-for="item in energySeries" :key="item.name"><span class="legend__dot" :style="{ background: item.color }" />{{ item.name }} <strong>{{ item.total >= 1 ? item.total.toFixed(1) : item.total.toFixed(2) }} Wh</strong></li>
        </ul>
        <div class="chart-wrapper">
          <Bar v-if="energyChart" :data="energyChart" :options="energyOptions" />
          <p v-else class="no-data">{{ historyLoaded ? $t('analytics.owner.noData.trend') : $t('devices.telemetry.loading') }}</p>
        </div>
      </section>
    </div>

    <div class="bottom-grid">
      <!-- Activity: what the ESP32 did while this page was open -->
      <section class="card">
        <h4 class="card__title"><i class="pi pi-history" /> {{ $t('analytics.owner.feed.title') }}</h4>
        <p class="card__sub">{{ $t('analytics.owner.feed.subtitle') }}</p>
        <ol v-if="feed.length" class="feed">
          <li v-for="item in feed" :key="item.id" class="feed__item" :class="`feed__item--${FEED_STYLE[item.key][1]}`">
            <span class="feed__icon"><i class="pi" :class="FEED_STYLE[item.key][0]" /></span>
            <span class="feed__text">{{ $t(`analytics.owner.feed.events.${item.key}`, { percent: item.percent }) }}</span>
            <time class="feed__time">{{ timeFmt.format(item.at) }}</time>
          </li>
        </ol>
        <p v-else class="no-data no-data--block">{{ $t('analytics.owner.feed.empty') }}</p>
      </section>

      <!-- Devices -->
      <section class="card">
        <h4 class="card__title"><i class="pi pi-sitemap" /> {{ $t('analytics.owner.devicesTitle') }}</h4>
        <p class="card__sub">{{ $t('analytics.owner.devicesSub') }}</p>
        <ul class="devices">
          <li v-for="d in devices" :key="d.deviceId" class="dev">
            <span class="dev__icon" :style="{ color: TYPE_COLOR[d.type] }"><i class="pi" :class="TYPE_ICON[d.type] ?? 'pi-box'" /></span>
            <span class="dev__body">
              <strong class="dev__name">{{ shortName(d.deviceName) }}</strong>
              <span class="dev__meta">#{{ d.deviceId }} · {{ seenLabel(d.deviceId) }}</span>
            </span>
            <span class="dev__status" :class="isDeviceUp(link.readings[d.deviceId]) ? 'dev__status--on' : 'dev__status--off'">
              {{ isDeviceUp(link.readings[d.deviceId]) ? $t('analytics.owner.device.online') : $t('analytics.owner.device.offline') }}
            </span>
          </li>
        </ul>
        <p v-if="!devices.length" class="no-data no-data--block">{{ $t('analytics.owner.noData.deviceHealth') }}</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.owner-dashboard { padding: 1.5rem; max-width: 100%; }
.od-head { margin-bottom: 1.25rem; }
.od-title { margin: 0 0 0.25rem; font-size: 1.75rem; font-weight: 600; color: #111827; }
.od-sub { margin: 0; color: #6b7280; }

.stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 0.875rem; margin-bottom: 1.75rem; }
.kpi { display: grid; grid-template-columns: auto 1fr; grid-template-rows: auto auto auto; column-gap: 0.75rem; align-items: center; padding: 1rem; background: #fff; border: 1px solid #e5e7eb; border-radius: 1rem; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05); }
.kpi__icon { grid-row: 1 / span 3; display: grid; place-items: center; width: 2.75rem; height: 2.75rem; border-radius: 0.75rem; background: #f3f4f6; color: #6b7280; font-size: 1.125rem; }
.kpi__label { font-size: 0.75rem; font-weight: 500; color: #6b7280; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.kpi__value { font-size: 1.375rem; font-weight: 600; color: #111827; line-height: 1.25; font-variant-numeric: tabular-nums; }
.kpi__hint { font-size: 0.75rem; color: #9ca3af; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.kpi__icon--amber { background: #fef3c7; color: #d97706; }
.kpi__icon--violet { background: #ede9fe; color: #7c3aed; }
.kpi__icon--green { background: #d1fae5; color: #059669; }
.kpi__icon--blue { background: #dbeafe; color: #2563eb; }
.kpi__icon--red { background: #fee2e2; color: #dc2626; }
.kpi--warn { border-color: #fcd34d; }
.kpi--warn .kpi__icon { background: #fffbeb; color: #b45309; }
.kpi--alert .kpi__icon { background: #fee2e2; color: #b91c1c; }
.kpi--alert { border-color: #fca5a5; background: #fef2f2; }
.kpi--alert .kpi__value { color: #b91c1c; }

.od-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; margin-bottom: 0.875rem; }
.od-section { margin: 0; font-size: 1.125rem; font-weight: 600; color: #111827; }

.charts-grid, .bottom-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 1.25rem; margin-bottom: 1.25rem; }
.card { padding: 1.25rem; background: #fff; border: 1px solid #e5e7eb; border-radius: 1rem; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05); min-width: 0; }
.card__title { display: flex; align-items: center; gap: 0.5rem; margin: 0; font-size: 1rem; font-weight: 600; color: #111827; }
.card__title .pi { color: #6b7280; }
.card__sub { margin: 0.125rem 0 1rem; font-size: 0.78rem; color: #6b7280; }
.chart-wrapper { position: relative; height: 280px; }
.legend { display: flex; flex-wrap: wrap; gap: 0.5rem 1.25rem; list-style: none; margin: -0.25rem 0 1rem; padding: 0; font-size: 0.8rem; color: #6b7280; }
.legend li { display: inline-flex; align-items: center; gap: 0.4rem; }
.legend strong { color: #111827; font-weight: 600; font-variant-numeric: tabular-nums; }
.legend__dot { width: 0.5rem; height: 0.5rem; border-radius: 50%; }

.no-data { color: #9ca3af; font-size: 0.85rem; text-align: center; }
.chart-wrapper .no-data { position: absolute; inset: 50% 0 auto; transform: translateY(-50%); margin: 0; }
.no-data--block { padding: 2rem 0; margin: 0; }

.feed { list-style: none; margin: 0; padding: 0; max-height: 300px; overflow-y: auto; }
.feed__item { --fg: #6b7280; --bg: #f3f4f6; display: flex; align-items: center; gap: 0.75rem; padding: 0.55rem 0; border-bottom: 1px solid #f3f4f6; }
.feed__item:last-child { border-bottom: none; }
.feed__icon { flex: none; display: grid; place-items: center; width: 2rem; height: 2rem; border-radius: 0.6rem; background: var(--bg); color: var(--fg); }
.feed__text { flex: 1; font-size: 0.875rem; font-weight: 600; color: #111827; }
.feed__time { font-size: 0.75rem; color: #9ca3af; font-variant-numeric: tabular-nums; }
.feed__item--ok { --fg: #047857; --bg: #ecfdf5; }
.feed__item--alert { --fg: #b91c1c; --bg: #fef2f2; }
.feed__item--violet { --fg: #6d28d9; --bg: #f5f3ff; }
.feed__item--amber { --fg: #b45309; --bg: #fffbeb; }
.feed__item--info { --fg: #1d4ed8; --bg: #eff6ff; }
.feed__item--teal { --fg: #0f766e; --bg: #f0fdfa; }

.devices { list-style: none; margin: 0; padding: 0; }
.dev { display: flex; align-items: center; gap: 0.75rem; padding: 0.65rem 0; border-bottom: 1px solid #f3f4f6; }
.dev:last-child { border-bottom: none; }
.dev__icon { flex: none; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: 0.65rem; background: #f9fafb; font-size: 1.05rem; }
.dev__body { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.dev__name { font-size: 0.875rem; color: #111827; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dev__meta { font-size: 0.75rem; color: #9ca3af; }
.dev__status { padding: 0.2rem 0.65rem; border-radius: 999px; font-size: 0.72rem; font-weight: 700; }
.dev__status--on { background: #d1fae5; color: #065f46; }
.dev__status--off { background: #fee2e2; color: #991b1b; }

@media (max-width: 1024px) {
  .charts-grid, .bottom-grid { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .owner-dashboard { padding: 1rem; }
}
</style>
