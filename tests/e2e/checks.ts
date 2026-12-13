// The end-to-end checks (PLAN §7, W10): what every scenario must do in a real browser. `run.ts` boots
// the production build on the fixtures and calls these; against the live site only the checks tagged
// `live` run (they must hold on a real network too, whatever has or has not happened on it yet).
//
// Each check throws on failure (the message says what was seen) and may return a short note.
import type { Ctx, Scenario } from "./ctx.ts";
import { expect } from "./ctx.ts";

export type Check = { name: string; on: Scenario[]; run: (ctx: Ctx) => Promise<string | void> };

const ALL: Scenario[] = ["busy", "fresh", "live"];
const MOCK: Scenario[] = ["busy", "fresh"];

/** The pages everyone has, whatever the data. */
const FIXED = ["/", "/servers", "/players", "/leaderboards", "/stats", "/about"];

const TOKEN = /\bcu_[a-z0-9]+_[a-z0-9]+/i;

export const CHECKS: Check[] = [
  {
    name: "AFK shows as a muted tag for online players only (FAFK-1)",
    on: MOCK,
    run: async (ctx) => {
      const home = await ctx.html("/");
      const tags = (home.match(/class="[^"]*\bafk\b[^"]*"/g) ?? []).length;
      expect(tags === (ctx.scenario === "busy" ? 2 : 0), `${tags} AFK tags on the home page of ${ctx.scenario}`);
      if (ctx.scenario === "busy") {
        const servers = await ctx.html("/servers");
        expect((servers.match(/class="[^"]*\bafk\b/g) ?? []).length === 2, "the servers page does not show two AFK tags");
        expect(!/AFK history|AFK count/i.test(home + servers), "AFK history or counts on a page");
      }
    }
  },
  {
    name: "every page answers 200",
    on: ALL,
    run: async (ctx) => {
      for (const p of [...FIXED, "/healthz"]) {
        const r = await ctx.get(p);
        expect(r.status === 200, `${p} answered ${r.status}`);
      }
      const ms = await ctx.get("/milestones");
      if (ctx.scenario === "busy") expect(ms.status === 200, `/milestones answered ${ms.status} with milestones on`);
      if (ctx.scenario === "fresh") expect(ms.status === 404, `/milestones answered ${ms.status} with milestones off (404 expected)`);
      if (ctx.scenario === "live") expect(ms.status === 200 || ms.status === 404, `/milestones answered ${ms.status}`);
      return ctx.scenario === "live" ? `milestones ${ms.status === 200 ? "on" : "off"}` : undefined;
    }
  },
  {
    name: "the milestones entry follows the feature flag",
    on: ALL,
    run: async (ctx) => {
      const home = await ctx.html("/");
      const about = await ctx.html("/about");
      const on = (await ctx.get("/milestones")).status === 200;
      const linked = /href="\/milestones"/.test(home);
      expect(linked === on, on ? "milestones are on but the nav has no entry" : "milestones are off but the nav still links to them");
      expect(about.includes(on ? ">on<" : ">off<"), `/about does not say milestones are ${on ? "on" : "off"}`);
      if (!on) expect(!/data-stub|No milestones for this stat|Latest milestones/.test(home), "a milestone section is rendered on the home page while milestones are off");
    }
  },
  {
    name: "the advancements pages follow their own feature flag (D-111)",
    on: ALL,
    run: async (ctx) => {
      const r = await ctx.get("/advancements");
      if (ctx.scenario === "busy") expect(r.status === 200, `/advancements answered ${r.status} with advancements on`);
      if (ctx.scenario === "fresh") expect(r.status === 404, `/advancements answered ${r.status} with advancements off (404 expected)`);
      if (ctx.scenario === "live") expect(r.status === 200 || r.status === 404, `/advancements answered ${r.status}`);
      const on = r.status === 200;
      const home = await ctx.html("/");
      const linked = /href="\/advancements"/.test(home);
      expect(linked === on, on ? "advancements are on but the nav has no entry" : "advancements are off but the nav still links to them");
      if (!on) expect(!/Latest advancements|First to complete/.test(home), "an advancement section is rendered on the home page while advancements are off");
      const detail = await ctx.get("/advancements/minecraft%3Astory%2Fmine_diamond");
      expect(detail.status === (on ? 200 : 404), `an advancement page answered ${detail.status} with advancements ${on ? "on" : "off"}`);
      if (on) {
        const feed = await ctx.html("/advancements");
        expect(feed.includes("Most firsts") && feed.includes("Most completed"), "the advancements page has no side boards");
        expect(feed.includes("Firsts per day"), "the advancements page has no firsts-per-day heatmap");
        if (ctx.scenario === "busy") expect(/<i class="h[1-4]\b/.test(feed), "the firsts-per-day heatmap has no cells on the busy fixtures");
        expect(!/Nobody has completed this yet/.test(await ctx.html("/advancements")) || /f[px]-empty/.test(feed), "contradictory empty state");
      }
      return ctx.scenario === "live" ? `advancements ${on ? "on" : "off"}` : undefined;
    }
  },
  {
    name: "firsts, deaths and activity follow their own feature check and show their empty states",
    on: ALL,
    run: async (ctx) => {
      const home = await ctx.html("/");
      const out: string[] = [];
      for (const [p, empty] of [["/firsts", "No firsts yet"], ["/deaths", "Nobody has died yet"], ["/activity", "Nobody online yet"]] as const) {
        const r = await ctx.get(p);
        if (ctx.scenario !== "live") expect(r.status === 200, `${p} answered ${r.status}`);
        const on = r.status === 200;
        expect(new RegExp(`href="${p}"`).test(home) === on, on ? `${p} is on but the nav has no entry` : `${p} is off but the nav links to it`);
        if (!on) { out.push(`${p} off`); continue; }
        const html = await r.text();
        expect(!/href="\/servers\/onesoul"|scope=server(:|%3A)onesoul/.test(html), `${p} links to the One Soul server`);
        if (ctx.scenario === "fresh") expect(html.includes(empty), `${p} does not say "${empty}" on a fresh network`);
        if (ctx.scenario === "busy") expect(!html.includes(empty), `${p} shows its empty state on the busy fixtures`);
        expect((await ctx.get(`${p}?scope=server:onesoul`)).status === 404, `${p} answers for the One Soul server`);
        out.push(`${p} on`);
      }
      return ctx.scenario === "live" ? out.join(", ") : undefined;
    }
  },
  {
    name: "One Soul has its own section and never shows in the regular one",
    on: ALL,
    run: async (ctx) => {
      const r = await ctx.get("/one-soul");
      if (ctx.scenario !== "live") expect(r.status === 200, `/one-soul answered ${r.status}`);
      const on = r.status === 200;
      const home = await ctx.html("/");
      expect(/href="\/one-soul"/.test(home) === on, on ? "One Soul is on but the nav has no entry" : "One Soul is off but the nav links to it");
      expect(/<html[^>]*data-realm=""/.test(home), "the regular site is not in the regular realm");
      if (on) expect(/<html[^>]*data-realm="onesoul"/.test(await ctx.html("/one-soul")), "a direct load of /one-soul is not in the One Soul realm on first paint");
      for (const p of ["/", "/servers", "/leaderboards", "/stats"]) {
        const h = await ctx.html(p);
        expect(!/href="\/servers\/onesoul"|scope=server(:|%3A)onesoul/.test(h), `${p} links to the One Soul server`);
      }
      expect((await ctx.get("/servers/onesoul")).status === 404, "the One Soul server has a page in the regular section");
      return ctx.scenario === "live" ? `One Soul ${on ? "on" : "off"}` : undefined;
    }
  },
  {
    name: "One Soul pages keep the living soul's secrets and never show a turn order",
    on: ALL,
    run: async (ctx) => {
      if ((await ctx.get("/one-soul")).status !== 200) return "One Soul off";
      for (const p of ["/one-soul/chronicle", "/one-soul/rounds", "/one-soul/graveyard", "/one-soul/timeline", "/one-soul/sign-ups", "/one-soul/records"]) {
        const r = await ctx.get(p);
        expect(r.status === 200, `${p} answered ${r.status}`);
        const h = await r.text();
        expect(!/next up|up next|in the queue|queue position/i.test(h), `${p} hints at the turn order`);
      }
      const signups = await ctx.html("/one-soul/sign-ups");
      expect(!/<ol[^>]*class="[^"]*os-signups/.test(signups), "sign-ups are an ordered list");
      // the soul playing now: its turn page has no position and its journal is refused
      const chron = await ctx.html("/one-soul/chronicle");
      const row = chron.split("<tr").find((r) => />\s*Playing\s*</.test(r)) ?? "";
      const m = /href="\/one-soul\/rounds\/(\d+)\/(\d+)"/.exec(row);
      if (m) {
        const turn = await ctx.html(`/one-soul/rounds/${m[1]}/${m[2]}`);
        expect(!/Died in|Waited for this turn/.test(turn), "the living soul's page shows a position or a waiting time");
        const j = await ctx.get(`/one-soul/rounds/${m[1]}/${m[2]}/journal`);
        expect(j.status === 404, `the living soul's journal answered ${j.status}`);
        // TH-31: the living soul's trail and dot are on the map on purpose; the live answer has them or nobody, never anyone else
        const name = />([^<]+)<\/a>/.exec(row.slice(m.index))?.[1];
        const live = await ctx.get("/one-soul/map/live.json");
        if (live.status === 200 && name) {
          const l = (await live.json()) as { players: { name: string }[] };
          expect(l.players.length <= 1 && l.players.every((p) => p.name === name.trim()), `live.json shows somebody other than the living soul: ${JSON.stringify(l.players)}`);
        }
      }
      return m ? `living soul at round ${m[1]} turn ${m[2]}` : "nobody playing";
    }
  },
  {
    name: "a journal opens as the game's book, page by page, with its assets served",
    on: ALL,
    run: async (ctx) => {
      if ((await ctx.get("/one-soul")).status !== 200) return "One Soul off";
      const rec = await ctx.html("/one-soul/records");
      const m = /href="(\/one-soul\/rounds\/\d+\/\d+\/journal)"/.exec(rec);
      if (!m) return "no journal yet";
      const h = await ctx.html(m[1]);
      expect(/class="mcb[ "]/.test(h), "the journal is not drawn as a book");
      expect(/aria-label="Next page"[^>]*>|href="[^"]*page=2"/.test(h) || !/Page 1 of [2-9]/.test(h), "a multi-page journal has no link to page 2");
      const two = await ctx.html(`${m[1]}?page=2`);
      expect(/, page 2 of \d+"/.test(two), "?page=2 does not open page 2");
      for (const a of ["/mc/book.png", "/mc/font/ascii.png", "/mc/font/accented.png", "/mc/font/nonlatin_european.png", "/mc/page_forward.png"]) {
        const r = await ctx.get(a);
        expect(r.status === 200 && (r.headers.get("content-type") ?? "").startsWith("image/png"), `${a} answered ${r.status}`);
      }
      return m[1];
    }
  },
  {
    name: "/healthz describes the site",
    on: ALL,
    run: async (ctx) => {
      const r = await ctx.get("/healthz");
      expect(r.headers.get("cache-control") === "no-store", "healthz is cacheable");
      const j = (await r.json()) as Record<string, unknown>;
      expect(j.status === "ok", `status ${String(j.status)}`);
      const c = j.cakeutils as Record<string, unknown> | undefined;
      expect(typeof c?.reachable === "boolean", "cakeutils.reachable missing");
      expect(ctx.scenario === "live" ? j.mock === null : j.mock === ctx.scenario, `mock is ${String(j.mock)}`);
      expect(!TOKEN.test(JSON.stringify(j)), "a token in /healthz");
      return `cakeutils ${c!.reachable ? "reachable" : "unreachable"}, recording since ${String(j.recordingSince)}`;
    }
  },
  {
    name: "security headers and a strict CSP on every page",
    on: ALL,
    run: async (ctx) => {
      for (const p of ["/", "/players", "/about"]) {
        const r = await ctx.get(p);
        const csp = r.headers.get("content-security-policy") ?? "";
        expect(csp.includes("default-src 'self'"), `${p}: CSP default-src is not 'self' (${csp || "no CSP"})`);
        expect(csp.includes("frame-ancestors 'none'"), `${p}: CSP allows framing`);
        expect(!/script-src[^;]*'unsafe-inline'/.test(csp), `${p}: CSP allows inline scripts`);
        expect(r.headers.get("x-content-type-options") === "nosniff", `${p}: no nosniff`);
        expect(!!r.headers.get("referrer-policy"), `${p}: no referrer-policy`);
      }
    }
  },
  {
    name: "no token reaches the browser",
    on: ALL,
    run: async (ctx) => {
      const c = await ctx.crawl(1440, "dark");
      const leaks = c.pages.filter((p) => p.leak).map((p) => p.url);
      expect(leaks.length === 0, `a token or its env name in: ${leaks.slice(0, 5).join(", ")}`);
      return `${c.pages.length} pages, ${c.bodiesChecked} responses scanned`;
    }
  },
  {
    name: "no third-party requests from the browser",
    on: ALL,
    run: async (ctx) => {
      const c = await ctx.crawl(1440, "dark");
      expect(c.foreign.length === 0, `requests left the site: ${c.foreign.slice(0, 5).join(", ")}`);
    }
  },
  {
    name: "no console errors on any page",
    on: ALL,
    run: async (ctx) => {
      const c = await ctx.crawl(1440, "dark");
      const bad = c.pages.filter((p) => p.errors.length);
      expect(bad.length === 0, bad.slice(0, 5).map((p) => `${p.url}: ${p.errors[0].slice(0, 160)}`).join(" | "));
    }
  },
  {
    name: "nothing scrolls sideways at 390 px",
    on: ALL,
    run: async (ctx) => {
      const c = await ctx.crawl(390, "dark");
      const bad = c.pages.filter((p) => p.overflow.length);
      expect(bad.length === 0, bad.slice(0, 5).map((p) => `${p.url}: ${p.overflow[0]}`).join(" | "));
    }
  },
  {
    name: "nothing scrolls sideways at 1440 px",
    on: ALL,
    run: async (ctx) => {
      const c = await ctx.crawl(1440, "dark");
      const bad = c.pages.filter((p) => p.overflow.length);
      expect(bad.length === 0, bad.slice(0, 5).map((p) => `${p.url}: ${p.overflow[0]}`).join(" | "));
    }
  },
  {
    name: "one dark theme: no theme switch, the realm on One Soul pages only",
    on: ALL,
    run: async (ctx) => {
      const home = await ctx.html("/", { theme: "light" });
      expect(!/<html[^>]*data-theme=/.test(home), "a theme attribute on <html>");
      expect(!/aria-label="[^"]*theme/i.test(home), "a theme toggle in the shell");
      expect(/<html[^>]*data-realm=""/.test(home), "the regular site is in a realm");
      const soul = await ctx.get("/one-soul");
      if (soul.status === 200) expect(/<html[^>]*data-realm="onesoul"/.test(await soul.text()), "the One Soul section is not in its realm");
    }
  },
  {
    name: "the menu's links can be clicked: the drawer at 390, the rail and a stage page's drawer at 1440",
    on: ALL,
    run: async (ctx) => {
      const link = '#site-nav a.li[href="/players"]';
      const go = async (path: string, width: number, drawer: boolean) => {
        const o = await ctx.open(path, { width, touch: width < 600 });
        const at = `${path} at ${width}`;
        try {
          if (drawer) {
            await o.page.click(".fx-menu");
            expect((await o.page.locator(".fx.fx-open").count()) === 1, `${at}: the menu button did not open the drawer`);
          }
          // what a click on the middle of the link would land on: the link itself, never the veil or the page
          const over = await o.page.evaluate((sel: string) => {
            const a = document.querySelector(sel);
            if (!a) return "no Players link";
            const r = a.getBoundingClientRect();
            const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return el && a.contains(el) ? "" : `${el ? `${el.tagName.toLowerCase()}.${el.className}` : "nothing"} is over the Players link`;
          }, link);
          expect(over === "", `${at}: ${over}`);
          await o.page.click(link, { timeout: 5_000 });
          await o.page.waitForURL((u: URL) => u.pathname === "/players", { timeout: 10_000 });
          expect((await o.page.locator(".fx.fx-open").count()) === 0, `${at}: the drawer stayed open after the click`);
        } finally {
          await o.close();
        }
      };
      await go("/", 390, true);
      await go("/", 1440, false);
      // a stage page (the map) has no rail: at any width the menu button opens the drawer over the stage
      const map = await ctx.get("/map");
      const stage = map.status === 200 ? (/^\/map\/[^/]+$/.test(new URL(map.url).pathname) ? new URL(map.url).pathname : (/href="(\/map\/[A-Za-z0-9._-]+)"/.exec(await map.text())?.[1] ?? null)) : null;
      if (!stage) return "no map on this network: the stage drawer was not checked";
      await go(stage, 1440, true);
      await go(stage, 390, true);
    }
  },
  {
    name: "a fresh network shows every empty state on purpose",
    on: ["fresh"],
    run: async (ctx) => {
      const want: Record<string, string[]> = {
        "/": ["Nobody is online right now", "Nobody has played on the network yet", "No history yet", "Recording since"],
        "/players": ["No one has joined yet"],
        "/players?online=1": ["No one has joined yet"],
        "/leaderboards": ["No one has played here yet", "No stat boards yet"],
        "/leaderboards/playtime": ["No one has recorded this yet"],
        "/stats": ["Nothing recorded yet"],
        "/servers/survival": ["Nobody is on right now", "No one has played on this server yet", "No history yet", "Recording since"],
        "/about": [">off<"]
      };
      for (const [p, texts] of Object.entries(want)) {
        const html = await ctx.html(p);
        for (const t of texts) expect(html.includes(t), `${p} does not say "${t}"`);
      }
      // a stat nobody recorded is "nobody yet", never an error page
      const r = await ctx.get("/leaderboards/mined:minecraft:stone");
      expect(r.status === 200, `an unrecorded stat board answered ${r.status}`);
      expect(/f[px]-empty/.test(await r.text()), "an unrecorded stat board has no empty state");
    }
  },
  {
    name: "a busy network shows real rows, faces, segments and charts",
    on: ["busy"],
    run: async (ctx) => {
      const board = await ctx.html("/leaderboards/playtime");
      expect((board.match(/<(?:a|div) class="row"/g) ?? []).length >= 10, "the playtime board has fewer than 10 rows");
      const players = await ctx.html("/players");
      const links = [...new Set(players.match(/href="\/players\/[^"]+"/g) ?? [])];
      expect(links.length >= 10, `the directory lists ${links.length} players`);
      expect(/src="\/img\/face\/[0-9a-f-]+\.png"/.test(players), "the directory has no faces from our own route");
      const name = links.map((l) => l.slice(15, -1)).find((n) => !/^[0-9a-f-]{36}$/.test(n))!;
      const profile = await ctx.html(`/players/${name}`);
      expect(profile.includes(`<h1`) && profile.includes(decodeURIComponent(name)), `the profile of ${name} has no heading`);
      expect(profile.includes("kv_label") && profile.includes("fx-read"), "the profile has no playtime readout and tiles");
      expect(profile.includes('aria-label="Scope"'), "the profile has no scope switch");
      const scoped = await ctx.get(`/players/${name}?scope=server%3Asurvival`);
      expect(scoped.status === 200, `a scoped profile answered ${scoped.status}`);
      const ms = await ctx.html("/milestones");
      // a feed's rows are the .li of its .fx-feed (a ranked list beside it has rows of its own)
      const feedRows = (html: string) => ((html.split('class="fx-feed"')[1] ?? "").split('class="section-header"')[0].match(/<(?:a|div) class="li"/g) ?? []).length;
      expect(feedRows(ms) >= 5, "the milestone feed has fewer than 5 rows");
      expect(ms.includes("Reached before tracking began") || ms.includes("<time"), "milestone rows have no time or backfill tag");
      const adv = await ctx.html("/advancements");
      expect(feedRows(adv) >= 5, "the advancement feed has fewer than 5 rows");
      expect(adv.includes("<time") && adv.includes("first of "), "advancement rows have no time or earner count");
      expect(adv.includes(">imported<"), "no advancement row is tagged as imported on the busy fixtures");
      const advLink = (adv.match(/href="(\/advancements\/[^"]+)"/) ?? [])[1];
      expect(!!advLink, "the advancement feed links no advancement");
      const one = await ctx.html(advLink!);
      expect(one.includes("First in the network") && one.includes("By server") && one.includes('class="fx-table"'), `${advLink} has no network first or server table`);
      expect(profile.includes("First to complete"), "the profile has no advancement firsts section");
      const stats = await ctx.html("/stats");
      const subject = (stats.match(/href="(\/stats\/subject\/[^"]+)"/) ?? [])[1];
      expect(!!subject, "the catalogue links no subject");
      const sub = await ctx.get(subject!);
      expect(sub.status === 200, `${subject} answered ${sub.status}`);
      const server = await ctx.html("/servers/survival");
      expect(server.includes("Busiest hours") && /<i class="h[1-4]\b/.test(server), "the server page has no heatmap cells");
      expect(/class="fx-plot"/.test(server) && /class="fx-(cols|steps|heat|up)\b/.test(server), "the server page has no chart drawn on the server");
      const home = await ctx.html("/");
      expect(/class="(sg|fx-face)[\s"]/.test(home), "the home page shows no faces or segments");
      return `profile ${decodeURIComponent(name)}, subject ${decodeURIComponent(subject!.slice(15))}`;
    }
  },
  {
    name: "pages draw their charts and carry no charts or tables switch",
    on: ["busy"],
    run: async (ctx) => {
      // the switch left the pages on 17 Nov 2026 (the charts read better); an old ?view=tables link shows the charts too
      for (const p of ["/", "/servers/survival", "/milestones", "/advancements", "/?view=tables", "/servers/survival?view=tables"]) {
        const html = await ctx.html(p);
        expect(!html.includes('aria-label="Charts or tables"'), `${p} still carries the charts or tables switch`);
        expect(html.includes('class="fx-plot"') || html.includes('class="fx-rank'), `${p} draws no chart`);
      }
    }
  },
  {
    name: "milestones per player: every total, the table, and the feed of one player",
    on: ["busy"],
    run: async (ctx) => {
      const digits = (t: string) => t.replace(/\D/g, "");
      const ms = await ctx.html("/milestones");
      expect(ms.includes("Most milestones") && ms.includes('href="/milestones/players"'), "/milestones has no board of totals linking to the table");
      expect(!ms.includes("Counted over the newest"), "the totals are a sample although the recorder has read the whole feed");
      expect(ms.includes('name="player"'), "/milestones has no player filter");

      const table = await ctx.html("/milestones/players");
      const rows = [...table.matchAll(/<a href="(\/milestones\?player=[^"&]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => ({ href: m[1], count: Number(digits(m[2])) }));
      expect(rows.length >= 5, `the players table has ${rows.length} rows`);
      expect(rows.every((r, i) => i === 0 || rows[i - 1].count >= r.count), "the players table is not ordered by milestones");
      expect(/src="\/img\/face\/[0-9a-f-]+\.png"/.test(table), "the players table has no faces");

      // the feed of the top player lists exactly as many milestones as the table says
      const one = await ctx.html(rows[0].href);
      expect(one.includes("Milestones first reached by"), `${rows[0].href} does not say whose milestones it shows`);
      const heading = (one.match(/<h2[^>]*>(?:<!--[^>]*-->)*([^<]+) milestones?/) ?? [])[1];
      expect(!!heading && Number(digits(heading)) === rows[0].count, `${rows[0].href} lists ${heading} milestones, the table says ${rows[0].count}`);

      const byName = await ctx.html("/milestones/players?sort=name");
      expect(/aria-current="page"[^>]*>Name</.test(byName), "?sort=name does not mark the order");
      expect((await ctx.html("/milestones/players?q=zzzzqq")).includes("No player by that name"), "a name nobody has shows no empty state");
      expect((await ctx.html("/milestones?player=nobody_such_player_zz")).includes("No player called"), "an unknown player filter is not answered as one");
      return `${rows.length} players, top ${rows[0].count}`;
    }
  },
  {
    name: "firsts and advancements show pictures, a glyph where the catalogue has none",
    on: ["busy"],
    run: async (ctx) => {
      for (const p of ["/firsts", "/advancements"]) {
        const html = await ctx.html(p);
        const slots = (html.match(/class="(?:fx-slot|pic)[^"]*"/g) ?? []).length;
        const pictures = (html.match(/class="(?:fx-slot|pic)[^"]*"[^>]*>(?:<!--[^>]*-->)*<img src="\/img\/icon\/[0-9a-f]+\.png"/g) ?? []).length;
        expect(slots >= 5, `${p} has ${slots} picture slots`);
        expect(pictures >= 5, `${p} shows ${pictures} pictures in ${slots} slots`);
      }
    }
  },
  {
    name: "missing things are pages, never crashes",
    on: ALL,
    run: async (ctx) => {
      const cases: [string, number[], string?][] = [
        ["/players/nobody_such_player_zz", [404], "This page wandered off"],
        ["/servers/no-such-server", [404]],
        ["/no-such-route", [404]],
        ["/leaderboards/mined:minecraft:unobtainium_zz", [200], "fx-empty"],
        ["/leaderboards?scope=garbage", [200]],
        ["/leaderboards?scope=server%3Ano-such-server", [200]],
        ["/players?q=zzzzqq", [200], "fx-empty"],
        ["/players?offset=99999", [200]],
        ["/stats/subject/minecraft%3Ano_such_thing_zz", [200, 404]],
        ["/stats/no_such_type_zz", [200, 404]],
        ["/img/face/not-a-uuid.png", [404]],
        ["/img/icon/nothex.png", [404]]
      ];
      if (ctx.scenario !== "fresh")
        cases.push(
          ["/milestones?scope=mini%3Asurvival%2Fskyblock-1", [200, 404]],
          ["/milestones?type=no_such_type_zz", [200, 404]],
          ["/milestones?player=%3Cx%3E", [200], "No player called"],
          ["/milestones/players?scope=mini%3Asurvival%2Fskyblock-1", [200]],
          ["/milestones/players?type=no_such_type_zz&offset=99999", [200]]
        );
      else cases.push(["/milestones/players", [404]]);
      cases.push(
        ["/advancements?scope=mini%3Asurvival%2Fskyblock-1", [200, 404]],
        ["/advancements?scope=server%3Ano-such-server", [200, 404]],
        ["/advancements/minecraft%3Anope%2Fzz_never", [200, 404]],
        ["/advancements/%3Cx%3E", [404]]
      );
      for (const [p, statuses, text] of cases) {
        const r = await ctx.get(p);
        expect(statuses.includes(r.status), `${p} answered ${r.status}`);
        const body = await r.text();
        expect(!body.includes("Something went wrong"), `${p} shows the error page`);
        if (text) expect(body.includes(text), `${p} does not say "${text}"`);
      }
    }
  },
  {
    name: "images come from our own routes with long caches",
    on: ALL,
    run: async (ctx) => {
      const players = await ctx.html("/players");
      const srcs = [...new Set((players.match(/\ssrc="([^"]+)"/g) ?? []).map((s) => s.slice(6, -1)))];
      expect(srcs.every((s) => s.startsWith("/") || s.startsWith("data:")), `an image from elsewhere: ${srcs.find((s) => !s.startsWith("/") && !s.startsWith("data:"))}`);
      const face = srcs.find((s) => s.startsWith("/img/face/"));
      if (face) {
        const r = await ctx.get(face, { redirect: "manual" });
        expect(r.status === 200 || (r.status === 302 && (r.headers.get("location") ?? "").startsWith("/")), `${face} answered ${r.status} → ${r.headers.get("location")}`);
        if (r.status === 200) expect((r.headers.get("content-type") ?? "").startsWith("image/png"), `${face} is ${r.headers.get("content-type")}`);
      }
      const stats = await ctx.html("/stats");
      const icon = (stats.match(/\/img\/icon\/[0-9a-f]+\.png/) ?? [])[0];
      if (icon) {
        const r = await ctx.get(icon);
        expect(r.status === 200 && (r.headers.get("content-type") ?? "").startsWith("image/png"), `${icon} answered ${r.status} ${r.headers.get("content-type")}`);
        expect(/max-age=\d{4,}/.test(r.headers.get("cache-control") ?? ""), `${icon} is not cached long (${r.headers.get("cache-control")})`);
      }
      const dflt = await ctx.get("/img/face-default.png");
      expect(dflt.status === 200, `the default head answered ${dflt.status}`);
      return `${face ? "face" : "no face"}, ${icon ? "icon" : "no icon yet"}`;
    }
  },
  {
    name: "the One Soul guide: live numbers, recipes drawn on the game's screens, every entry linked",
    on: ALL,
    run: async (ctx) => {
      if ((await ctx.get("/one-soul")).status !== 200) return "One Soul off";
      const r = await ctx.get("/one-soul/guide");
      if (r.status === 404 && ctx.scenario === "live") return "no guide published yet";
      expect(r.status === 200, `/one-soul/guide answered ${r.status}`);
      expect(/href="\/one-soul\/guide"/.test(await ctx.html("/one-soul")), "the section's tabs have no guide");
      const toc = (await r.text()).replace(/<script[\s\S]*?<\/script>/g, "");
      const sections = [...new Set([...toc.matchAll(/href="\/one-soul\/guide\/([a-z0-9_-]+)(?:#[^"]*)?"/g)].map((m) => m[1]))];
      expect(sections.length >= (ctx.scenario === "live" ? 1 : 8), `the contents lists ${sections.length} sections`);
      let entries = 0;
      let screens = 0;
      let text = "";
      for (const sec of sections) {
        const res = await ctx.get(`/one-soul/guide/${sec}`);
        expect(res.status === 200, `/one-soul/guide/${sec} answered ${res.status}`);
        // the page data in the HTML still holds the unresolved texts: look at what is shown
        const h = (await res.text()).replace(/<script[\s\S]*?<\/script>/g, "");
        text += h;
        entries += (h.match(/class="gd-entry[ "]/g) ?? []).length;
        screens += (h.match(/class="rg-box[ "]/g) ?? []).length;
        expect(!/\{[a-z0-9_-]+(\.[a-z0-9_-]+)+\}/.test(h), `${sec}: a placeholder of a live number was left in the text`);
        // every entry the contents links to is on its section page
        const ids = new Set([...h.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
        for (const m of toc.matchAll(new RegExp(`href="/one-soul/guide/${sec}#([^"]+)"`, "g"))) expect(ids.has(m[1]), `the contents links to ${sec}#${m[1]}, which is not on the page`);
        for (const m of h.matchAll(/href="#([^"]+)"/g)) expect(ids.has(m[1]), `${sec} links to #${m[1]}, which is not on the page`);
      }
      expect((await ctx.get("/one-soul/guide/no-such-section")).status === 404, "an unknown guide section is not a 404");
      expect(entries >= (ctx.scenario === "live" ? 1 : 30), `only ${entries} entries in the guide`);
      if (ctx.scenario !== "live") {
        expect(/1 hour \(3 in-game days\)/.test(text) && /300 blocks/.test(text), "the guide does not show the server's own numbers");
        expect(screens >= 3, "the recipes are not drawn on the game's screens");
        for (const a of ["/mc/gui/crafting_table.png", "/mc/gui/anvil.png", "/mc/gui/anvil_text_field.png", "/mc/gui/smithing.png", "/mc/onesoul/void_anchor.png", "/mc/onesoul/void_shard.png"]) {
          const f = await ctx.get(a);
          expect(f.status === 200 && (f.headers.get("content-type") ?? "").startsWith("image/png"), `${a} answered ${f.status}`);
        }
        expect(/aria-label="Crafting table: 4 × Obsidian, 4 × Void Shard, Eye of Ender gives Void Anchor"/.test(text), "the Void Anchor recipe is not described for a screen reader");
      }
      return `${sections.length} sections, ${entries} entries`;
    }
  },
  {
    name: "the Nether and End events show on the timeline and the round page, and a running round names no place",
    on: MOCK,
    run: async (ctx) => {
      if ((await ctx.get("/one-soul")).status !== 200) return "One Soul off";
      const tl = await ctx.html("/one-soul/timeline?round=1&show=thresholds");
      if (ctx.scenario === "fresh") {
        expect(/Nothing has happened yet|Nobody has/.test(tl), "the empty timeline has no empty state");
        return "empty states";
      }
      expect(/opened the round&#39;s first End portal|opened the round's first End portal/.test(tl), "round 1's End portal is not on the timeline");
      expect(/was the first into the Nether this round/.test(tl), "round 1's first Nether entry is not on the timeline");
      const run = await ctx.html("/one-soul/timeline?round=2&show=thresholds");
      expect(/passed the torch/.test(run), "the torch is not on the timeline");
      expect(!/minecraft:|\b-?\d{2,5}\s*,\s*-?\d{1,3}\s*,\s*-?\d{2,5}\b/.test(run), "a running round's portal has a place on the timeline");
      const round = await ctx.html("/one-soul/rounds/2");
      expect(/Nether and End/.test(round) && /passed the torch/.test(round), "round 2's page has no Nether and End window");
      const done = await ctx.html("/one-soul/rounds/1");
      expect(/Nether and End/.test(done), "round 1's page has no Nether and End window");
    }
  },
  {
    name: "the design preview is hidden in production",
    on: ["live"],
    run: async (ctx) => {
      for (const p of ["/design", "/design/charts"]) {
        const r = await ctx.get(p);
        expect(r.status === 404, `${p} answered ${r.status} on the live site`);
      }
    }
  }
];

