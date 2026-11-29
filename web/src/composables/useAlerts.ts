import { computed } from "vue";
import { localDayKey, mealClusters } from "@babydiary/shared";
import type { LocalEntry } from "../db/local.ts";
import { useI18n } from "vue-i18n";


/**
 * Notes about things worth watching.
 *
 * THREE RULES this sticks to:
 *
 * 1. Observe, do not judge. The app states what the data says ("no wet nappy for
 *    9 hours") and draws no conclusions from it. It cannot make a diagnosis, so it does
 *    not pretend to.
 *
 * 2. Where possible, measure against the child's OWN history. "Usually every 3 hours"
 *    says more than a population average, and it produces fewer false alarms for a
 *    healthy child who simply runs differently.
 *
 * 3. Stay calm. No red bars, no alarm sound, no counters of missed things. The parents
 *    of a newborn are alert enough already; an app that frightens them gets deleted,
 *    rightly.
 *
 * The reference values come from common parenting literature and do not replace medical
 * assessment. The interface says so too.
 */

export type Alert = {
  id: string;
  /** `watch` = worth observing, `info` = context with nothing to do about it. */
  level: "watch" | "info";
  title: string;
  detail: string;
};

const HOUR = 60 * 60 * 1000;

export function useAlerts(
  entries: () => LocalEntry[],
  timezone: () => string,
  ageDays: () => number,
) {
  const { t } = useI18n();

  const now = () => Date.now();

  const feeds = computed(() =>
    entries()
      .filter((e) => e.type === "feed")
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  );

  /**
   * Meals, newest first — a bottle, or solids with the bottle around them.
   *
   * What "how long since she last ate" has to be measured on once solids exist. Measured
   * on bottles alone, a lunch of solids looks like a skipped feed and the note below
   * would tell the parents she has not drunk for six hours while she sits there full.
   */
  const meals = computed(() =>
    mealClusters(entries()).reverse(),
  );

  const hasSolids = computed(() => entries().some((e) => e.type === "solids"));

  const diapers = computed(() =>
    entries()
      .filter((e) => e.type === "diaper")
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  );

  /** The typical gap between two events, measured from the last 20. */
  function medianGapHours(list: readonly { startedAt: string }[]): number | null {
    const recent = list.slice(0, 20);
    if (recent.length < 5) return null;
    const gaps: number[] = [];
    for (let i = 1; i < recent.length; i++) {
      const gap = Date.parse(recent[i - 1]!.startedAt) - Date.parse(recent[i]!.startedAt);
      if (gap > 0) gaps.push(gap / HOUR);
    }
    if (gaps.length === 0) return null;
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)]!;
  }

  /**
   * Daily totals of recent days, today excluded (incomplete) — with the number of meals
   * of solids on each day.
   *
   * The solids count is what keeps the intake comparison honest once solids have
   * started: a day with a lunch of solids SHOULD have less milk than a day without, and
   * comparing the two would report a drop that is the plan working.
   */
  function dailyMl(): { ml: number; solids: number }[] {
    const tz = timezone();
    const today = localDayKey(new Date(), tz);
    const totals = new Map<string, { ml: number; solids: number }>();
    const day = (key: string) => {
      const current = totals.get(key) ?? { ml: 0, solids: 0 };
      totals.set(key, current);
      return current;
    };
    for (const feed of feeds.value) {
      if (feed.spatUp) continue;
      const key = localDayKey(feed.startedAt, tz);
      if (key === today) continue;
      day(key).ml += feed.amountMl ?? 0;
    }
    for (const entry of entries()) {
      if (entry.type !== "solids") continue;
      const key = localDayKey(entry.startedAt, tz);
      if (key === today || !totals.has(key)) continue;
      day(key).solids += 1;
    }
    return [...totals.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
  }

  const alerts = computed<Alert[]>(() => {
    const result: Alert[] = [];
    const nowMs = now();

    /* ── Nappies: the most important thing to watch ────────────────────────── */

    const lastWet = diapers.value.find((d) => d.diaper === "wet" || d.diaper === "soiled");
    if (lastWet) {
      const hours = (nowMs - Date.parse(lastWet.startedAt)) / HOUR;
      const typical = medianGapHours(diapers.value);

      // Guide value: after the first days of life, a gap of more than six hours without
      // a wet nappy is considered worth watching.
      const referenceHours = 6;
      // Her own history: three times the usual gap — what is unusual for THIS child.
      const ownHours = typical ? typical * 3 : Infinity;

      if (hours >= Math.min(referenceHours, ownHours) && ageDays() > 5) {
        result.push({
          id: "no-wet-diaper",
          level: "watch",
          title: t("alerts.noWetDiaper.title", { hours: Math.floor(hours) }),
          detail: typical
            ? t("alerts.noWetDiaper.detailTypical", { hours: typical.toFixed(1) })
            : t("alerts.noWetDiaper.detail"),
        });
      }
    }

    const tz = timezone();
    const today = localDayKey(new Date(), tz);
    const wetToday = diapers.value.filter(
      (d) => localDayKey(d.startedAt, tz) === today && d.diaper !== "empty",
    ).length;
    // Only meaningful in the evening — at nine in the morning two nappies mean nothing.
    const hourOfDay = new Date().getHours();
    if (ageDays() > 5 && hourOfDay >= 20 && wetToday < 5) {
      result.push({
        id: "few-wet-today",
        level: "watch",
        title: t("alerts.fewWetToday.title", { n: wetToday }, wetToday),
        detail: t("alerts.fewWetToday.detail"),
      });
    }

    /* ── Trinken ───────────────────────────────────────────────────────────── */

    const lastMeal = meals.value[0];
    if (lastMeal) {
      const hours = (nowMs - Date.parse(lastMeal.startedAt)) / HOUR;
      const typical = medianGapHours(meals.value);
      if (typical && hours > typical * 2.5 && hours > 5) {
        result.push({
          id: "long-since-feed",
          level: "watch",
          // "Last bottle" stops being the right word once some meals are a bowl.
          title: hasSolids.value
            ? t("alerts.longSinceMeal.title", { hours: Math.floor(hours) })
            : t("alerts.longSinceFeed.title", { hours: Math.floor(hours) }),
          detail: t("alerts.longSinceFeed.detail", { typical: typical.toFixed(1) }),
        });
      }
    }

    /*
     * Yesterday against the days before — but only against days with as many meals of
     * solids as yesterday had. Right after a meal has been replaced there are not enough
     * such days and the note stays silent; that is the correct answer, because there is
     * nothing yet to compare with. Before solids every day has zero and nothing changes.
     */
    const series = dailyMl();
    const yesterdayEntry = series[series.length - 1];
    const comparable = yesterdayEntry
      ? series.slice(-15, -1).filter((d) => d.solids === yesterdayEntry.solids).slice(-7)
      : [];
    if (yesterdayEntry && series.length >= 8 && comparable.length >= 5) {
      const yesterday = yesterdayEntry.ml;
      const baseline = comparable.map((d) => d.ml);
      const average = baseline.reduce((s, v) => s + v, 0) / baseline.length;
      if (average > 0) {
        const change = (yesterday - average) / average;
        if (change < -0.25) {
          result.push({
            id: "intake-down",
            level: "watch",
            title: t("alerts.intakeDown.title", { percent: Math.round(Math.abs(change) * 100) }),
            detail: t("alerts.intakeDown.detail", { amount: yesterday, average: Math.round(average) }),
          });
        } else if (change > 0.3) {
          result.push({
            id: "intake-up",
            level: "info",
            title: t("alerts.intakeUp.title", { percent: Math.round(change * 100) }),
            detail: t("alerts.intakeUp.detail", { amount: yesterday, average: Math.round(average) }),
          });
        }
      }
    }

    return result;
  });

  return { alerts };
}

