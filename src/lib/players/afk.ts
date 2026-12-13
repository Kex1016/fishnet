// AFK (cakeutils AFK-23): `afk` and `afk_since` ride on the rows of players who are online, while the proxy's
// AFK feature is on. Absent means not AFK or unknown, never "present". Display only; nothing is stored here.

/** `{ since }` (epoch ms) for a row that says the player is AFK; null for anything else. Never throws. */
export function afkOf(p: unknown): { since: number } | null {
  if (!p || typeof p !== "object") return null;
  const r = p as Record<string, unknown>;
  if (r.afk !== true) return null;
  const since = r.afk_since;
  if (typeof since !== "number" || !Number.isFinite(since) || since < 0) return null;
  return { since };
}

/** "12 min", "1 h 12 min", "3 h"; under a minute "under a minute". */
export function afkDuration(since: number, now: number): string {
  const min = Math.max(0, Math.floor((now - since) / 60_000));
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "AFK 12 min", "AFK 1 h 12 min", "AFK 3 h"; under a minute "AFK". */
export function afkLabel(since: number, now: number): string {
  return Math.max(0, now - since) < 60_000 ? "AFK" : `AFK ${afkDuration(since, now)}`;
}
