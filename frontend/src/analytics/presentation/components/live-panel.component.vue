<script setup>
// "Live prototype status": what the owner's real devices are doing right now.
// Pure view over a summary from live-summary.js; the parent keeps it fresh.
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { blindPercent } from '../../../devices/application/control-layout.js';

const props = defineProps({
  summary: { type: Object, required: true },
  seconds: { type: Number, default: 5 },
});
const { t } = useI18n();

const dash = '—';
const yesNo = (value, yes, no) => (value === null || value === undefined ? dash : t(`analytics.owner.live.values.${value ? yes : no}`));

const tiles = computed(() => {
  const s = props.summary;
  const ready = s.ready;
  const tone = (value, onTone) => (!ready || value === null || value === undefined ? 'muted' : onTone);
  // Color only where it means something: a device missing, an alarm, a relay or the PIR active.
  const onlineTone = !ready ? 'muted' : s.online === s.total ? 'idle' : s.online === 0 ? 'alert' : 'warn';
  return [
    { id: 'online', color: '#059669', icon: 'pi-wifi', tone: onlineTone, value: ready ? `${s.online} / ${s.total}` : dash },
    { id: 'temperature', color: '#EA580C', icon: 'pi-chart-line', tone: tone(s.temperature, 'idle'), value: s.temperature == null ? dash : `${s.temperature.toFixed(1)} °C` },
    { id: 'humidity', color: '#0284C7', icon: 'pi-cloud', tone: tone(s.humidity, 'idle'), value: s.humidity == null ? dash : `${Math.round(s.humidity)} %` },
    { id: 'presence', color: '#7C3AED', icon: 'pi-eye', tone: tone(s.presence, s.presence ? 'violet' : 'idle'), value: yesNo(s.presence, 'detected', 'noMotion') },
    { id: 'light', color: '#D97706', icon: 'pi-lightbulb', tone: tone(s.light, s.light ? 'amber' : 'idle'), value: yesNo(s.light, 'lit', 'off') },
    { id: 'climate', color: '#2563EB', icon: 'pi-sync', tone: tone(s.climate, s.climate ? 'info' : 'idle'), value: yesNo(s.climate, 'running', 'idle') },
    { id: 'blind', color: '#0D9488', icon: 'pi-arrows-v', tone: tone(s.blindDeg, 'idle'), value: s.blindDeg == null ? dash : `${Math.round(s.blindDeg)}° · ${blindPercent(s.blindDeg)} %` },
    { id: 'alarm', color: '#DC2626', icon: 'pi-bell', tone: tone(s.alarm, s.alarm ? 'alert' : 'idle'), value: yesNo(s.alarm, 'alarm', 'normal') },
  ];
});

const allSilent = computed(() => props.summary.ready && props.summary.online === 0);
</script>

<template>
  <section class="live" aria-live="polite" data-testid="live-panel">
    <header class="live__head">
      <div>
        <h3 class="live__title">{{ t('analytics.owner.live.title') }}</h3>
        <p class="live__sub">{{ t('analytics.owner.live.subtitle', { seconds }) }}</p>
      </div>
      <p class="live__badge" :class="{ 'live__badge--off': allSilent }">
        <span class="live__dot" aria-hidden="true" />{{ t(allSilent ? 'analytics.owner.live.pausedBadge' : 'analytics.owner.live.liveBadge') }}
      </p>
    </header>

    <div class="live__grid">
      <div v-for="tile in tiles" :key="tile.id" class="tile" :class="`tile--${tile.tone}`" :data-tile="tile.id">
        <div class="tile__icon" :style="{ '--ic': tile.color }" aria-hidden="true"><i class="pi" :class="tile.icon" /></div>
        <div class="tile__body">
          <span class="tile__label">{{ t(`analytics.owner.live.tiles.${tile.id}`) }}</span>
          <strong class="tile__value">{{ tile.value }}</strong>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.live { padding: 1.25rem; margin-bottom: 1.5rem; background: #fff; border: 1px solid #e5e7eb; border-radius: 1rem; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06); }
.live__head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; margin-bottom: 1rem; }
.live__title { margin: 0; font-size: 1.125rem; font-weight: 600; color: #111827; }
.live__sub { margin: 0.125rem 0 0; font-size: 0.82rem; color: #6b7280; }
.live__badge { display: inline-flex; align-items: center; gap: 0.5rem; margin: 0; padding: 0.25rem 0.75rem; border-radius: 999px; background: #d1fae5; color: #047857; font-size: 0.8rem; font-weight: 700; }
.live__badge--off { background: #fee2e2; color: #b91c1c; }
.live__dot { width: 0.55rem; height: 0.55rem; border-radius: 50%; background: currentColor; animation: pulse 1.6s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.25; } }
@media (prefers-reduced-motion: reduce) { .live__dot { animation: none; } }

.live__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(11.5rem, 1fr)); gap: 0.75rem; }
.tile { --fg: #6b7280; --bg: #f9fafb; display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem 0.875rem; background: var(--bg); border-radius: 0.875rem; }
.tile__icon { flex: none; display: grid; place-items: center; width: 2.25rem; height: 2.25rem; border-radius: 0.625rem; background: color-mix(in srgb, var(--ic) 12%, #fff); color: var(--ic); font-size: 1.05rem; }
.tile__body { display: flex; flex-direction: column; min-width: 0; }
.tile__label { font-size: 0.75rem; font-weight: 500; color: #6b7280; }
.tile__value { font-size: 1.125rem; font-weight: 600; color: #111827; line-height: 1.25; font-variant-numeric: tabular-nums; }
.tile--info { --fg: #1d4ed8; --bg: #eff6ff; }
.tile--violet { --fg: #6d28d9; --bg: #f5f3ff; }
.tile--amber { --fg: #b45309; --bg: #fffbeb; }
.tile--warn { --fg: #b45309; --bg: #fffbeb; }
.tile--alert { --fg: #b91c1c; --bg: #fef2f2; }
.tile--alert .tile__value { color: #b91c1c; }
.tile--muted .tile__value { color: #9ca3af; }
</style>
