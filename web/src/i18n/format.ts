import { useI18n } from "vue-i18n";
import {
  calendarDateLabel,
  elapsedSince,
  getDisplayLocale,
  localDayKey,
  shortDateLabel,
  portionGlyph,
  type Elapsed,
  type MedicineUnit,
  type SolidsUnit,
} from "@babydiary/shared";

/**
 * Put elapsed time into words — the words come from the language files.
 *
 * `elapsedSince` deliberately returns only numbers and a unit; only here does that
 * become a sentence. That way not a single phrasing sits in the shared module the server
 * also uses.
 */
export function useElapsed() {
  const { t } = useI18n();

  function format(elapsed: Elapsed): string {
    switch (elapsed.unit) {
      case "now":
        return t("time.now");
      case "minutes":
        return t("time.minutes", { n: elapsed.minutes });
      case "hours":
        return t("time.hours", { n: elapsed.hours });
      case "hoursMinutes":
        return t("time.hoursMinutes", { h: elapsed.hours, m: elapsed.minutes });
      case "days":
        return t("time.days", { n: elapsed.days }, elapsed.days);
    }
  }

  return {
    /** Straight from a timestamp: "2 h 15 min ago". */
    since: (iso: string, now?: Date) => format(elapsedSince(iso, now)),
    format,
  };
}

/**
 * A dose as "2 drops", "half a pill", "5 ml" — or nothing at all.
 *
 * Nothing at all is a real case and not an error: a medicine may be set up without a
 * dose, and the entries that came over from the old vitamin D and drops flags have none
 * because those flags never recorded one. Everywhere a dose is shown it is therefore
 * optional, and the caller drops the line rather than printing "null drops".
 *
 * The number goes through Intl, so a half pill reads "0,5" in German and "0.5" in
 * English without a replace() anywhere.
 */
export function useDose() {
  const { t } = useI18n();

  return (amount: number | null, unit: MedicineUnit | null): string | null => {
    if (amount === null || unit === null) return null;
    const n = new Intl.NumberFormat(getDisplayLocale(), { maximumFractionDigits: 2 }).format(
      amount,
    );
    // Only exactly one is singular. Handing 0.5 to the plural rules would be asking a
    // question they were never written to answer — half a pill is "0,5 pills".
    return t(`medicine.unit.${unit}`, { n }, amount === 1 ? 1 : 2);
  };
}

/**
 * Weight and length as the language writes them: "7,4 kg" and "66,5 cm" in German,
 * "7.4 kg" and "66.5 cm" in English.
 *
 * `toFixed` wrote "7.400 kg" into the German history — a full stop where German has its
 * thousands separator, so the line read as seven tonnes. Trailing zeros go too: a scale
 * that shows 7.4 was not claiming a precision of grams.
 */
export function useMeasurement() {
  const number = (value: number, digits: number) =>
    new Intl.NumberFormat(getDisplayLocale(), { maximumFractionDigits: digits }).format(value);

  return {
    kg: (grams: number) => `${number(grams / 1000, 3)} kg`,
    cm: (mm: number) => `${number(mm / 10, 1)} cm`,
    cmNumber: (mm: number) => number(mm / 10, 1),
  };
}

/**
 * An amount of solids as "6 spoons", "¾ portion", "full portion", "1½ portions" — or
 * nothing at all when nobody said.
 *
 * Portions are written as fractions, not decimals: "0,75 Portionen" is what a
 * spreadsheet says, "¾ Portion" is what a parent says.
 */
export function useSolidsAmount() {
  const { t } = useI18n();

  return (amount: number | null, unit: SolidsUnit | null): string | null => {
    if (amount === null || unit === null) return null;
    if (unit === "spoons") return t("solids.unit.spoons", { n: amount }, amount === 1 ? 1 : 2);
    if (amount === 1) return t("solids.portionFull");
    return t(amount < 1 ? "solids.portion" : "solids.portions", { n: portionGlyph(amount) });
  };
}

/**
 * The days a period covers: "27 Sept – 30 Sept 2026", or "since 27 Sept" while it runs.
 *
 * Through the local day, not the raw timestamp: a holiday that starts at half past eleven
 * at night starts that evening, not the next morning. The year appears once, on the end —
 * the same shape the history's week picker uses.
 */
export function usePeriodRange() {
  const { t } = useI18n();

  return (startedAt: string, endedAt: string | null, timezone: string): string => {
    const from = localDayKey(startedAt, timezone);
    if (!endedAt) return t("period.since", { date: calendarDateLabel(from) });

    const to = localDayKey(endedAt, timezone);
    // A holiday that begins and ends on one day is a day, not a span.
    if (from === to) return calendarDateLabel(from);
    return t("period.range", { from: shortDateLabel(from), to: calendarDateLabel(to) });
  };
}

/** A duration in minutes as "3 h 20 min" — without "ago". */
export function useDuration() {
  const { t } = useI18n();

  return (minutes: number): string => {
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    if (!h) return t("duration.minutes", { n: m });
    return m ? t("duration.hoursMinutes", { h, m }) : t("duration.hours", { n: h });
  };
}
