<script setup lang="ts">
import { computed } from "vue";
import { calendarDateLabel, shortDateLabel } from "@babydiary/shared";
import type { SolidsCell, SolidsRow, SolidsStats } from "../../composables/useSolidsStats.ts";
import { useSolidsAmount } from "../../i18n/format.ts";
import { useI18n } from "vue-i18n";

/**
 * Solids: a row per meal of the day, a bar per day.
 *
 * Read top to bottom it is the feeding plan as it actually happened — the midday row
 * fills first, the evening row starts a month later. Read left to right within a row it
 * is the introduction: three spoons, five, twelve, then the bars turn dark when the
 * amount is counted in portions instead.
 *
 * Plain HTML and CSS, like the medicine grid and the nappy heatmap: thirty little bars
 * in four rows are a layout problem, not a plotting problem. The bars are hidden from
 * screen readers and replaced by one sentence per row.
 */
const props = defineProps<{ stats: SolidsStats }>();

const { t } = useI18n();
const amount = useSolidsAmount();

/**
 * Bar height as a share of the row.
 *
 * Spoons are scaled to the most spoons on any day, across ALL rows, so a short evening
 * bar next to a tall midday one means what it looks like. Portions fill the row at one
 * whole portion. The two scales are not comparable, and the colour says which is which.
 */
function height(cell: SolidsCell): number {
  if (cell.meals.length === 0) return 0;
  if (cell.refused) return 0.3;
  if (cell.portions !== null) return Math.max(0.15, Math.min(1, cell.portions));
  if (cell.spoons !== null && props.stats.maxSpoons > 0) {
    return Math.max(0.12, cell.spoons / props.stats.maxSpoons);
  }
  // Given, but nobody said how much.
  return 0.3;
}

function kind(cell: SolidsCell): string {
  if (cell.meals.length === 0) return "empty";
  if (cell.refused) return "refused";
  return cell.portions !== null ? "portions" : "spoons";
}

function cellTitle(cell: SolidsCell): string {
  const date = calendarDateLabel(cell.day);
  if (cell.meals.length === 0) return t("charts.solidsNothing", { date });
  const detail = cell.meals
    .map((m) =>
      [m.label, amount(m.solidsAmount, m.solidsUnit), m.acceptance && t(`solids.acceptanceDescribe.${m.acceptance}`)]
        .filter(Boolean)
        .join(", "),
    )
    .join("; ");
  return t("charts.solidsCell", { date, detail });
}

const summary = (row: SolidsRow) =>
  t("charts.solidsRowSummary", {
    meal: t(`solids.meal.${row.slot}`),
    days: row.days,
    total: row.cells.length,
    date: calendarDateLabel(row.firstDay),
  });

const hasPortions = computed(() =>
  props.stats.rows.some((r) => r.cells.some((c) => c.portions !== null)),
);
const hasRefused = computed(() => props.stats.rows.some((r) => r.cells.some((c) => c.refused)));

function dishMeta(dish: SolidsStats["dishes"][number]): string {
  const parts = [
    dish.count === 1
      ? t("charts.solidsDishMetaOne", { date: calendarDateLabel(dish.firstDay) })
      : t("charts.solidsDishMeta", { n: dish.count, date: calendarDateLabel(dish.firstDay) }),
  ];
  if (dish.source) parts.push(t(`solids.sourceLabel.${dish.source}`));
  if (!dish.onList) parts.push(t("charts.solidsNotOnList"));
  return parts.join(" · ");
}

/** Only once somebody has said how it went — "0 liked · 0 so-so · 0 refused" says nothing. */
function acceptanceLine(dish: SolidsStats["dishes"][number]): string | null {
  if (dish.liked + dish.okay + dish.refused === 0) return null;
  return t("charts.solidsAcceptance", { liked: dish.liked, okay: dish.okay, refused: dish.refused });
}
</script>

<template>
  <div class="solids-chart">
    <div v-for="row in stats.rows" :key="row.slot" class="row">
      <p class="row__name">
        {{ $t(`solids.meal.${row.slot}`) }}
        <span class="row__meta">{{ $t("charts.solidsSince", { date: shortDateLabel(row.firstDay) }) }}</span>
      </p>
      <p class="visually-hidden">{{ summary(row) }}</p>
      <div class="row__bars" :style="{ '--cols': row.cells.length }" aria-hidden="true">
        <span
          v-for="cell in row.cells"
          :key="cell.day"
          class="bar"
          :class="`bar--${kind(cell)}`"
          :style="{ '--h': height(cell) }"
          :title="cellTitle(cell)"
        />
      </div>
    </div>

    <ul class="legend">
      <li><span class="legend__swatch bar--spoons" />{{ $t("charts.solidsLegendSpoons") }}</li>
      <li v-if="hasPortions"><span class="legend__swatch bar--portions" />{{ $t("charts.solidsLegendPortions") }}</li>
      <li v-if="hasRefused"><span class="legend__swatch bar--refused" />{{ $t("charts.solidsLegendRefused") }}</li>
    </ul>

    <!-- The number that says whether a meal has really been taken over. -->
    <p v-for="topUp in stats.topUps" :key="topUp.slot" class="note">
      {{
        $t(topUp.nowMl === 0 ? "charts.solidsTopUpNone" : "charts.solidsTopUp", {
          meal: $t(`solids.mealInSentence.${topUp.slot}`),
          start: topUp.startMl,
          now: topUp.nowMl,
        })
      }}
    </p>

    <template v-if="stats.dishes.length">
      <h3 class="dishes__title">{{ $t("charts.solidsDishes") }}</h3>
      <ul class="dishes">
        <li v-for="dish in stats.dishes" :key="dish.name" class="dish">
          <span class="dish__name">{{ dish.name }}</span>
          <span class="dish__meta">{{ dishMeta(dish) }}</span>
          <span v-if="acceptanceLine(dish)" class="dish__meta">{{ acceptanceLine(dish) }}</span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.solids-chart {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}

.row__name {
  margin: 0 0 0.3rem;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.4rem;
  font-weight: 600;
}

.row__meta {
  font-size: 0.75rem;
  font-weight: 400;
  color: var(--bm-ink-soft);
}

.row__bars {
  display: grid;
  grid-template-columns: repeat(var(--cols), 1fr);
  align-items: end;
  gap: 2px;
  height: 2.5rem;
  border-bottom: 1px solid var(--bm-chart-grid);
}

.bar {
  height: calc(var(--h) * 100%);
  border-radius: 2px 2px 0 0;
}

.bar--empty {
  height: 2px;
  background: var(--bm-chart-grid);
}

.bar--spoons {
  background: color-mix(in srgb, var(--bm-chart-solids) 55%, transparent);
}

.bar--portions {
  background: var(--bm-chart-solids);
}

/* Nothing went in: an outline where a bar would be. */
.bar--refused {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--bm-chart-solids);
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem 1rem;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.75rem;
  color: var(--bm-ink-soft);
}

.legend li {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.legend__swatch {
  width: 0.75rem;
  height: 0.75rem;
  border-radius: 2px;
}

.note {
  margin: 0;
  font-size: 0.875rem;
  line-height: 1.45;
  color: var(--bm-ink-soft);
}

.dishes__title {
  margin: 0.3rem 0 0;
  font-size: 0.95rem;
}

.dishes {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
}

.dish {
  display: flex;
  flex-direction: column;
  padding: 0.5rem 0;
  border-top: 1px solid var(--bm-hairline);
}

.dish__name {
  font-weight: 600;
}

.dish__meta {
  font-size: 0.8125rem;
  color: var(--bm-ink-soft);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
