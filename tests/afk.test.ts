import { describe, expect, test } from "bun:test";
import { afkDuration, afkLabel, afkOf } from "#lib/players/afk.ts";
import { toDot } from "#lib/server/map/live.ts";

const MIN = 60_000;
const NOW = 1_800_000_000_000;

describe("afkOf", () => {
  test("a row that says afk with a time", () => expect(afkOf({ afk: true, afk_since: 5 })).toEqual({ since: 5 }));
  test("absent, false and odd values are not AFK and never throw", () => {
    for (const v of [undefined, null, 3, "x", {}, { afk: false, afk_since: 5 }, { afk: true }, { afk: true, afk_since: "5" }, { afk: true, afk_since: NaN }, { afk: "true", afk_since: 5 }, { afk_since: 5 }]) {
      expect(afkOf(v)).toBeNull();
    }
  });
});

describe("afkLabel", () => {
  test("minutes, hours, and the edges", () => {
    expect(afkLabel(NOW - 12 * MIN, NOW)).toBe("AFK 12 min");
    expect(afkLabel(NOW - 72 * MIN, NOW)).toBe("AFK 1 h 12 min");
    expect(afkLabel(NOW - 180 * MIN, NOW)).toBe("AFK 3 h");
    expect(afkLabel(NOW - 20_000, NOW)).toBe("AFK");
    expect(afkLabel(NOW + MIN, NOW)).toBe("AFK");
    expect(afkDuration(NOW - 47 * MIN, NOW)).toBe("47 min");
    expect(afkDuration(NOW, NOW)).toBe("under a minute");
  });
});

describe("map dots", () => {
  const row = { uuid: "5a1c0de0-0000-4000-8000-00000000a11e", name: "x", world: "w", x: 1, z: 2, yaw: 0 };
  test("afk only when exactly true", () => {
    expect(toDot({ ...row, afk: true })?.afk).toBe(true);
    expect(toDot({ ...row, afk: false })?.afk).toBeUndefined();
    expect(toDot({ ...row, afk: "yes" })?.afk).toBeUndefined();
    expect(toDot(row)?.afk).toBeUndefined();
  });
});
