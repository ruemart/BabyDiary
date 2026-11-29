import webpush from "web-push";
import {
  localParts,
  mealEvents,
  portionGlyph,
  predictNext,
  solidsDueAt,
  type SolidsDue,
} from "@babydiary/shared";
import { config } from "./config.ts";
import type { Db } from "./db.ts";
import type { Store } from "./db.ts";

/**
 * A reminder when the next bottle might be due.
 *
 * The expected moment does NOT come from a table but from the child's own rhythm: the
 * median of recent gaps. A population average would be worthless here — every child has
 * their own pace, and it shifts over the months anyway.
 *
 * Median rather than mean, because a single long night tips the mean and the reminder
 * would then be systematically late.
 */

export type PushSubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
  device_name: string;
  lead_minutes: number;
  /** This device's language for the notification texts. */
  locale: string;
  quiet_from_hour: number | null;
  quiet_to_hour: number | null;
  last_notified_for: string | null;
  failures: number;
};

/** From this many failures on, a subscription counts as dead and is removed. */
const MAX_FAILURES = 5;

/** Weniger Mahlzeiten ergeben keinen belastbaren Rhythmus. */
const MIN_FEEDS_FOR_RHYTHM = 5;

export function isPushConfigured(): boolean {
  return !!config.vapidPublicKey && !!config.vapidPrivateKey;
}

/**
 * Set the keys up on the first send, not on import.
 *
 * A module that reads secrets on load and configures a library as a side effect cannot
 * be tested without standing up the whole environment — even though the actual logic
 * here (rhythm, quiet hours, due times) is pure arithmetic without any secret at all.
 * The test run uncovered exactly that.
 */
let vapidReady = false;

function ensureVapid(): void {
  if (vapidReady || !isPushConfigured()) return;
  webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
  vapidReady = true;
}

export function createPushStore(db: Db) {
  const upsert = db.prepare(`
    INSERT INTO push_subscriptions (
      endpoint, p256dh, auth, device_name, lead_minutes, locale,
      quiet_from_hour, quiet_to_hour, created_at
    ) VALUES (
      @endpoint, @p256dh, @auth, @device_name, @lead_minutes, @locale,
      @quiet_from_hour, @quiet_to_hour, @created_at
    )
    ON CONFLICT(endpoint) DO UPDATE SET
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      device_name = excluded.device_name,
      lead_minutes = excluded.lead_minutes,
      locale = excluded.locale,
      quiet_from_hour = excluded.quiet_from_hour,
      quiet_to_hour = excluded.quiet_to_hour,
      failures = 0
  `);

  return {
    save(row: Omit<PushSubscriptionRow, "last_notified_for" | "failures">) {
      upsert.run({ ...row, created_at: new Date().toISOString() });
    },
    remove(endpoint: string) {
      db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
    },
    get(endpoint: string): PushSubscriptionRow | undefined {
      return db
        .prepare<[string], PushSubscriptionRow>(
          "SELECT * FROM push_subscriptions WHERE endpoint = ?",
        )
        .get(endpoint);
    },
    all(): PushSubscriptionRow[] {
      return db.prepare<[], PushSubscriptionRow>("SELECT * FROM push_subscriptions").all();
    },
    markNotified(endpoint: string, forId: string) {
      db.prepare("UPDATE push_subscriptions SET last_notified_for = ?, failures = 0 WHERE endpoint = ?")
        .run(forId, endpoint);
    },
    recordFailure(endpoint: string) {
      db.prepare("UPDATE push_subscriptions SET failures = failures + 1 WHERE endpoint = ?")
        .run(endpoint);
    },
    prune() {
      return db
        .prepare("DELETE FROM push_subscriptions WHERE failures >= ?")
        .run(MAX_FAILURES).changes;
    },
  };
}

export type PushStore = ReturnType<typeof createPushStore>;

/* ── Vorhersage ─────────────────────────────────────────────────────────────── */

export type NextFeed = {
  /**
   * The last meal the estimate is based on — its first entry, so that recording the
   * bottle after the solids does not make it a "new" meal to be reminded about again.
   */
  lastFeedId: string;
  lastFeedAt: number;
  /** Typischer Abstand in Minuten. */
  typicalGapMinutes: number;
  /** When the next one is expected. */
  dueAt: number;
  /**
   * Set when the meal expected at `dueAt` is one of solids that has not been given yet
   * that day. The reminder then names the meal instead of the bottle.
   */
  solids: SolidsDue | null;
};

/**
 * The arithmetic itself lives in `shared/rhythm`, and deliberately so: the home screen
 * shows the same estimate under "last bottle". A notification saying half past two next
 * to a screen saying quarter past three is worse than either on its own.
 *
 * Measured on MEALS rather than bottles (`mealEvents`): once the midday bottle has
 * become a bowl, a rhythm of bottles alone would see a six-hour gap at lunchtime and
 * expect the next bottle far too late. Before the first spoon the two are the same thing.
 */
export function predictNextFeed(
  store: Store,
  childId: string,
  timezone: string,
): NextFeed | null {
  const entries = store.entriesSince(childId, 0).filter((e) => !e.deleted);
  const rhythm = predictNext(mealEvents(entries), { minEvents: MIN_FEEDS_FOR_RHYTHM });
  if (!rhythm) return null;

  return {
    lastFeedId: rhythm.lastId,
    lastFeedAt: rhythm.lastAt,
    typicalGapMinutes: rhythm.typicalGapMinutes,
    dueAt: rhythm.dueAt,
    solids: solidsDueAt(entries, timezone, rhythm.dueAt),
  };
}

/** Does this time of day fall into this device's quiet hours? */
export function isQuietHour(
  sub: Pick<PushSubscriptionRow, "quiet_from_hour" | "quiet_to_hour">,
  at: Date,
  timezone: string,
): boolean {
  if (sub.quiet_from_hour === null || sub.quiet_to_hour === null) return false;
  const hour = localParts(at, timezone).hour;
  const { quiet_from_hour: from, quiet_to_hour: to } = sub;
  // Across midnight, e.g. 22:00 to 06:00.
  return from > to ? hour >= from || hour < to : hour >= from && hour < to;
}

/* ── Versand ────────────────────────────────────────────────────────────────── */

export type Notification = { title: string; body: string; tag?: string; url?: string };

export async function sendTo(
  pushStore: PushStore,
  sub: PushSubscriptionRow,
  notification: Notification,
): Promise<boolean> {
  ensureVapid();
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(notification),
      { TTL: 30 * 60 },
    );
    return true;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    // 404/410 means this subscription no longer exists. Remove it at once rather than
    // writing to it for another five rounds.
    if (status === 404 || status === 410) {
      pushStore.remove(sub.endpoint);
    } else {
      pushStore.recordFailure(sub.endpoint);
    }
    return false;
  }
}

/**
 * One pass of the scheduler: who should get a reminder now?
 *
 * Built as a pure function of the current moment so it can be tested without waiting
 * an hour.
 */
/**
 * The server's notification texts.
 *
 * Deliberately small and kept here rather than in the frontend's language files: the
 * server should not have to load that JSON for two sentences. An unknown language falls
 * back to English.
 */
const PUSH_TEXTS: Record<string, Record<string, string>> = {
  en: {
    soon: "Bottle in about {minutes} min",
    due: "A bottle would be due",
    body: "Usually every {hours} h {minutes} min. She decides — this is only a reminder.",
    solidsSoon: "{meal} in about {minutes} min",
    solidsDue: "{meal} would be due",
    solidsBody: "Last time: {dish}. She decides — this is only a reminder.",
    solidsBodyAmount: "Last time: {dish}, {amount}. She decides — this is only a reminder.",
    "meal.morning": "Breakfast",
    "meal.midday": "Midday solids",
    "meal.afternoon": "Afternoon solids",
    "meal.evening": "Evening solids",
    spoon: "1 spoon",
    spoons: "{n} spoons",
    portion: "{n} portion",
    portionFull: "a full portion",
    portions: "{n} portions",
  },
  de: {
    soon: "Fläschchen in etwa {minutes} Min",
    due: "Fläschchen wäre dran",
    body: "Sonst alle {hours} Std {minutes} Min. Sie entscheidet — das hier ist nur eine Erinnerung.",
    solidsSoon: "{meal} in etwa {minutes} Min",
    solidsDue: "{meal} wäre dran",
    solidsBody: "Zuletzt: {dish}. Sie entscheidet — das hier ist nur eine Erinnerung.",
    solidsBodyAmount: "Zuletzt: {dish}, {amount}. Sie entscheidet — das hier ist nur eine Erinnerung.",
    "meal.morning": "Frühstück",
    "meal.midday": "Mittagsbrei",
    "meal.afternoon": "Nachmittagsbrei",
    "meal.evening": "Abendbrei",
    spoon: "1 Löffel",
    spoons: "{n} Löffel",
    portion: "{n} Portion",
    portionFull: "eine ganze Portion",
    portions: "{n} Portionen",
  },
};

function text(locale: string, key: string, values: Record<string, string> = {}): string {
  const table = PUSH_TEXTS[locale] ?? PUSH_TEXTS["en"]!;
  const template = table[key] ?? PUSH_TEXTS["en"]![key]!;
  return template.replace(/\{(\w+)\}/g, (_, name) => values[name] ?? "");
}

/** "6 spoons", "¾ portion", "a full portion" — or null when nobody said how much. */
function amountText(locale: string, solids: SolidsDue): string | null {
  if (solids.amount === null || solids.unit === null) return null;
  if (solids.unit === "spoons") {
    return solids.amount === 1
      ? text(locale, "spoon")
      : text(locale, "spoons", { n: String(solids.amount) });
  }
  if (solids.amount === 1) return text(locale, "portionFull");
  return text(locale, solids.amount < 1 ? "portion" : "portions", {
    n: portionGlyph(solids.amount),
  });
}

/**
 * The words for one reminder.
 *
 * When the meal coming up is one of solids, the reminder says so and names what was
 * given last time — the dish to take out of the freezer, the number of spoons to aim for.
 * It replaces the bottle reminder rather than coming on top of it: it is the same
 * moment, and two notifications for one meal would teach people to ignore both.
 */
function reminderText(
  locale: string,
  next: NextFeed,
  minutesAway: number,
): { title: string; body: string } {
  if (next.solids) {
    const meal = text(locale, `meal.${next.solids.slot}`);
    const amount = amountText(locale, next.solids);
    const dish = next.solids.dishName ?? "";
    return {
      title:
        minutesAway > 0
          ? text(locale, "solidsSoon", { meal, minutes: String(minutesAway) })
          : text(locale, "solidsDue", { meal }),
      body: amount
        ? text(locale, "solidsBodyAmount", { dish, amount })
        : text(locale, "solidsBody", { dish }),
    };
  }
  return {
    title:
      minutesAway > 0
        ? text(locale, "soon", { minutes: String(minutesAway) })
        : text(locale, "due"),
    body: text(locale, "body", {
      hours: String(Math.floor(next.typicalGapMinutes / 60)),
      minutes: String(next.typicalGapMinutes % 60),
    }),
  };
}

export function dueNotifications(
  subs: PushSubscriptionRow[],
  next: NextFeed | null,
  now: Date,
  timezone: string,
): { sub: PushSubscriptionRow; notification: Notification }[] {
  if (!next) return [];

  const result: { sub: PushSubscriptionRow; notification: Notification }[] = [];

  for (const sub of subs) {
    // Already reminded for this feed — otherwise it would go out every minute.
    if (sub.last_notified_for === next.lastFeedId) continue;

    const notifyAt = next.dueAt - sub.lead_minutes * 60_000;
    if (now.getTime() < notifyAt) continue;

    // Stop reminding once the expected moment is long past: by then either a feed
    // happened and was not recorded, or the rhythm has shifted. A reminder about a
    // three-hour-old expectation does not help.
    if (now.getTime() > next.dueAt + 90 * 60_000) continue;

    if (isQuietHour(sub, now, timezone)) continue;

    const minutesAway = Math.round((next.dueAt - now.getTime()) / 60_000);
    result.push({
      sub,
      notification: {
        ...reminderText(sub.locale, next, minutesAway),
        tag: "next-feed",
        url: "/",
      },
    });
  }

  return result;
}
