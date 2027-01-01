// Data rules and schedule checks against references that do not come from js/schedule.js: the game
// client's calendar rows decoded by a separate Python script with hand-written daylight-saving rules
// (tests/fixtures/client-calendar-12.1.7.json), Blizzard's published dates, and dated sightings.
// Run by tests/run.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CE = require('../js/calendar-entry.js');
const S = require('../js/schedule.js');
const DATA = require('../events-data.js');
const SOURCE = JSON.parse(readFileSync(new URL('../data/events.source.json', import.meta.url), 'utf8'));
const CLIENT = JSON.parse(readFileSync(new URL('./fixtures/client-calendar-12.1.7.json', import.meta.url), 'utf8')).rows;
const utc = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const copy = (v) => JSON.parse(JSON.stringify(v));
const HOUR = 3600000, DAY = 86400000, WEEK = 7 * DAY;
const EV = new Map(DATA.events.map((e) => [e.id, e]));
const ZONE = { us: 'America/Los_Angeles', eu: 'Europe/Paris' };

/** The client row ids an event's sources cite ("ID 324, Region 0, ..." in the source file). */
const clientIds = (e) => SOURCE.events.find((x) => x.id === e.id).sources.filter((s) => s.kind === 'client').flatMap((s) => [...s.quote.matchAll(/ID (\d+)/g)].map((m) => Number(m[1])));

/** WoW packed time, decoded here a second time: minute 6 bits, hour 5, weekday 3, day 6, month 4, year 5. */
function unpack(v) {
  return { mi: v & 63, h: (v >> 6) & 31, d: ((v >> 14) & 63) + 1, mo: ((v >> 20) & 15) + 1, y: (v >> 24) & 31 };
}

export async function dataTests(test) {
  const { buildData, validate, pageData } = await import('../tools/build-data.mjs');
  const { coverage } = await import('../tools/coverage.mjs');

  test('the dataset passes every rule and events-data.js is current', () => {
    const r = buildData({ check: true, log: () => {} });
    assert.ok(r.ok, r.errors.join('\n'));
  });

  test('the dataset (r3) holds 31 events: 25 confirmed (8 holidays, 8 small events, the Faire, Turbulent Timeways, 7 weekly events) and 6 predicted', () => {
    const by = (k) => DATA.events.filter((e) => e.category === k).length;
    assert.equal(DATA.meta.datasetRevision, 3);
    assert.equal(DATA.events.length, 31);
    assert.deepEqual([by('holiday'), by('minor'), by('darkmoon'), by('timewalking'), by('bonus'), by('world-boss'), by('outdoor')], [8, 8, 1, 2, 6, 4, 2]);
    assert.deepEqual(DATA.events.filter((e) => e.status === 'predicted').map((e) => e.id).sort(), ['aqir-invasion', 'curse-surge', 'world-boss-cragpine', 'world-boss-luashal', 'world-boss-predaxas', 'world-boss-thormbelan']);
  });

  test('search aliases are short plain words, each once, and reach the page; a bad one is refused', () => {
    const withAliases = DATA.events.filter((e) => e.aliases);
    assert.equal(withAliases.length, 13);
    assert.deepEqual(DATA.events.find((e) => e.id === 'darkmoon-faire').aliases, ['DMF']);
    const bad = (aliases) => { const src = copy(SOURCE); src.events.find((e) => e.id === 'hallows-end').aliases = aliases; return validate(src).join('\n'); };
    assert.equal(bad(['Halloween']), '');
    assert.match(bad([]), /aliases must be a list of 1 to 4 words/);
    assert.match(bad(['a', 'b', 'c', 'd', 'e']), /aliases must be a list of 1 to 4 words/);
    assert.match(bad(['<b>Halloween</b>']), /must be 2 to 30 letters/);
    assert.match(bad(['Halloween', 'halloween']), /repeats the name or another alias/);
    assert.match(bad(["Hallow's End"]), /repeats the name or another alias/);
    assert.match(bad('Halloween'), /aliases must be a list/);
  });

  test('the page data carries source links and check dates but no quotes', () => {
    const text = JSON.stringify(pageData(SOURCE));
    assert.ok(!text.includes('"quote"') && !text.includes('"retrieved"'));
    for (const e of DATA.events) {
      assert.ok(e.sources.length && e.sources.every((s) => s.url.startsWith('https://') && s.publisher), e.id);
      assert.match(e.lastVerified, /^\d{4}-\d{2}-\d{2}$/);
    }
  });

  // ---- Against the game's calendar rows ----

  test('every dated window is a client calendar row of that event, start and end, in its region', () => {
    let checked = 0;
    for (const e of DATA.events) {
      const ids = clientIds(e);
      for (const [r, s] of Object.entries(e.schedules)) {
        if (s.type !== 'dates') continue;
        for (const w of s.windows) {
          const row = CLIENT.find((x) => ids.includes(x.holidayId) && x.region === r && x.startUtc === w.start);
          assert.ok(row, `${e.id} ${r} ${w.start}`);
          assert.equal(w.end, row.endUtc, `${e.id} ${r} end`);
          checked++;
        }
      }
    }
    assert.equal(checked, 94); // 16 holidays and small events, 13 Timewalking weeks, Turbulent Timeways and 17 bonus weeks, in two regions
  });

  test('the zone database agrees with the hand-written daylight-saving rules on every client row', () => {
    for (const row of CLIENT) {
      const [d, t] = row.wall.split(' ');
      const [y, mo, day] = d.split('-').map(Number), [h, mi] = t.split(':').map(Number);
      assert.equal(iso(S.wallToUtc(ZONE[row.region], y, mo, day, h, mi)), row.startUtc, `${row.name} ${row.region} ${row.wall}`);
    }
  });

  test('the packed client dates decode to the wall times in the fixture (a second decoder)', () => {
    for (const row of CLIENT) {
      const u = unpack(row.packed);
      const [d, t] = row.wall.split(' ');
      const [y, mo, day] = d.split('-').map(Number), [h, mi] = t.split(':').map(Number);
      assert.deepEqual([u.mo, u.d, u.h, u.mi], [mo, day, h, mi], `${row.name} ${row.packed}`);
      assert.ok(u.y === 31 || 2000 + u.y === y, `${row.name} year`);
    }
  });

  test('the Darkmoon Faire rule opens on the first Sunday exactly when the client rows do (48 h after their Friday), November to March', () => {
    const e = EV.get('darkmoon-faire');
    for (const r of ['us', 'eu']) {
      const want = CLIENT.filter((x) => x.holidayId === 479 && x.region === r && x.startUtc >= '2026-10-25' && x.startUtc < '2027-03-31')
        .map((x) => iso(utc(x.startUtc) + 48 * HOUR));
      const got = S.windows(e.schedules[r], utc('2026-10-25T00:00:00Z'), utc('2027-03-31T00:00:00Z')).map((w) => iso(w.start));
      assert.deepEqual(got, want, r);
      assert.equal(want.length, 5);
      for (const w of S.windows(e.schedules[r], utc('2026-10-25T00:00:00Z'), utc('2027-03-31T00:00:00Z'))) assert.equal(w.end - w.start, 168 * HOUR);
    }
  });

  test("every weekly bonus and Timewalking week starts at its region's weekly reset, with no exception since the 12.1.7 data; weeks are listed up to the first reset of April", () => {
    for (const e of DATA.events.filter((x) => ['bonus', 'timewalking'].includes(x.category))) {
      for (const [r, s] of Object.entries(e.schedules)) {
        assert.equal(s.status, undefined, `${e.id} ${r}: no label of its own`);
        for (const w of s.windows) {
          assert.equal(S.previousReset(DATA.resets[r].weekly.rule, utc(w.start)), utc(w.start), `${e.id} ${r} ${w.start}`);
          assert.ok(utc(w.start) < utc(r === 'us' ? '2027-04-06T15:00:00Z' : '2027-04-07T04:00:00Z'), `${e.id} ${w.start}`);
        }
      }
    }
    assert.ok(!DATA.untracked.some((u) => /Timewalking|Timeways|bonus|Curse Surge/i.test(u.name)), 'all tracked now');
  });

  // The weeks as a table, written by hand from the client rows: the Tuesday of each week in the Americas.
  const WEEKS = [
    ['2026-12-01', ['battleground-bonus', 'pet-battle-bonus'], 'Battle for Azeroth'], ['2026-12-08', [], 'Shadowlands'], ['2026-12-15', ['delves-bonus'], 'Dragonflight'],
    ['2026-12-22', ['midnight-dungeon-event'], 'Classic'], ['2026-12-29', [], 'Burning Crusade'], ['2027-01-05', ['arena-skirmish-bonus'], 'Wrath of the Lich King'],
    ['2027-01-12', ['world-quest-bonus'], 'Cataclysm'], ['2027-01-19', [], 'Mists of Pandaria'], ['2027-01-26', ['battleground-bonus'], null], ['2027-02-02', ['delves-bonus'], null],
    ['2027-02-09', [], 'Warlords of Draenor'], ['2027-02-16', ['midnight-dungeon-event'], null], ['2027-02-23', ['arena-skirmish-bonus'], null], ['2027-03-02', [], 'Legion'],
    ['2027-03-09', ['world-quest-bonus'], null], ['2027-03-16', ['battleground-bonus'], null], ['2027-03-23', [], 'Battle for Azeroth'], ['2027-03-30', ['delves-bonus'], null], ['2027-04-06', [], null],
  ];
  test('each week from December 1 to the end of the data has its own bonus event and Timewalking expansion, in both regions, from the reset to an hour before the next', () => {
    const bonus = DATA.events.filter((e) => e.category === 'bonus'), tw = [EV.get('timewalking')];
    for (const [day, ids, expansion] of WEEKS) for (const r of ['us', 'eu']) {
      const start = r === 'us' ? utc(`${day}T15:00:00Z`) : utc(`${day}T04:00:00Z`) + DAY, last = start + WEEK - HOUR - 1;
      for (const t of [start, last]) {
        assert.deepEqual(S.happening(bonus, r, t).map((i) => i.event.id).sort(), ids, `${r} ${iso(t)}`);
        assert.deepEqual(S.happening(tw, r, t).map((i) => i.name), expansion ? [`${expansion} Timewalking`] : [], `${r} ${iso(t)}`);
      }
      assert.deepEqual(S.happening([...bonus, ...tw], r, last + 1), [], `${r} ${day}: over an hour before the reset`);
    }
  });

  test('the Timewalking and bonus weeks of October and November 2026 stay in the data as they were', () => {
    const names = (r) => EV.get('timewalking').schedules[r].windows.filter((w) => w.start < '2026-12-01').map((w) => `${w.start.slice(0, 10)} ${w.name}`);
    assert.deepEqual(names('us'), ['2026-10-27 Warlords of Draenor Timewalking', '2026-11-17 Legion Timewalking']);
    assert.deepEqual(names('eu'), ['2026-10-28 Warlords of Draenor Timewalking', '2026-11-18 Legion Timewalking']);
    const past = (id) => EV.get(id).schedules.us.windows.filter((w) => w.start < '2026-12-01').map((w) => w.start.slice(0, 10));
    assert.deepEqual(['delves-bonus', 'midnight-dungeon-event', 'arena-skirmish-bonus', 'world-quest-bonus'].map(past), [['2026-10-20'], ['2026-11-03'], ['2026-11-10'], ['2026-11-24']]);
  });

  test('Turbulent Timeways runs eight weeks from the December 1 reset, beside the weekly Timewalking, and is over after January 26', () => {
    const tt = EV.get('turbulent-timeways');
    assert.deepEqual(tt.schedules, { us: { type: 'dates', windows: [{ start: '2026-12-01T15:00:00Z', end: '2027-01-26T15:00:00Z' }] }, eu: { type: 'dates', windows: [{ start: '2026-12-02T04:00:00Z', end: '2027-01-27T04:00:00Z' }] } });
    for (const r of ['us', 'eu']) {
      const end = utc(tt.schedules[r].windows[0].end);
      assert.equal(S.happening([tt], r, end - 1).length, 1);
      assert.deepEqual([S.happening([tt], r, end), S.nextOf([tt], r, end, 400 * DAY)], [[], []]);
    }
  });

  // ---- Against Blizzard's published dates and statements ----

  test('Hallow\'s End 2026 runs October 19 to November 2 on the Americas\' Pacific calendar, as Blizzard published', () => {
    const w = EV.get('hallows-end').schedules.us.windows[0];
    assert.equal(S.dayKey(utc(w.start), ZONE.us), '2026-10-19');
    assert.equal(S.dayKey(utc(w.end), ZONE.us), '2026-11-02');
    const wall = S.wallClock(ZONE.us, utc(w.start));
    assert.deepEqual([wall.h, wall.mi], [10, 0]);
  });

  test('resets: Americas daily 15:00 UTC and Tuesday weekly; Europe daily 04:00 UTC and Wednesday weekly', () => {
    const r = DATA.resets;
    assert.deepEqual([r.us.daily.rule, r.us.weekly.rule], [{ type: 'daily', time: '15:00', zone: 'UTC' }, { type: 'weekly', weekday: 2, time: '15:00', zone: 'UTC' }]);
    assert.deepEqual([r.eu.daily.rule, r.eu.weekly.rule], [{ type: 'daily', time: '04:00', zone: 'UTC' }, { type: 'weekly', weekday: 3, time: '04:00', zone: 'UTC' }]);
    assert.equal(r.us.monthly.status, 'predicted');
    assert.equal(r.eu.monthly.status, 'predicted');
  });

  test('the Americas weekly reset is 8 a.m. PDT in summer and 7 a.m. PST in winter, as Blizzard\'s 2016 statement implies', () => {
    const rule = DATA.resets.us.weekly.rule;
    const summer = S.nextReset(rule, utc('2026-09-01T00:00:00Z')), winter = S.nextReset(rule, utc('2026-12-01T00:00:00Z'));
    assert.deepEqual([S.wallClock(ZONE.us, summer).h, S.wallClock(ZONE.us, summer).wd], [8, 2]);
    assert.deepEqual([S.wallClock(ZONE.us, winter).h, S.wallClock(ZONE.us, winter).wd], [7, 2]);
  });

  test('the Europe weekly reset is 05:00 CET in winter (Blizzard\'s 2022 post) and 06:00 CEST in summer (the 2024 game API example)', () => {
    const rule = DATA.resets.eu.weekly.rule;
    const winter = S.nextReset(rule, utc('2026-11-01T00:00:00Z'));
    assert.deepEqual([S.wallClock('Europe/Paris', winter).h, S.wallClock('Europe/Paris', winter).wd], [5, 3]);
    assert.equal(S.previousReset(rule, 1723608000 * 1000 + HOUR), 1723608000 * 1000);
    assert.equal(S.wallClock('Europe/Paris', 1723608000 * 1000).h, 6);
  });

  // ---- World bosses, against dated sightings ----

  const BOSSES = ['world-boss-luashal', 'world-boss-cragpine', 'world-boss-thormbelan', 'world-boss-predaxas'].map((id) => EV.get(id));
  const bossAt = (r, ms) => S.happening(BOSSES, r, ms).map((i) => i.event.name);

  test('exactly one world boss per reset week in each region, from Season 1 to the last known week', () => {
    for (const r of ['us', 'eu']) {
      const rule = DATA.resets[r].weekly.rule;
      for (let t = S.nextReset(rule, utc('2026-03-17T00:00:00Z')); t < utc(DATA.categories.find((c) => c.id === 'world-boss').knownUntil[r]); t += WEEK) {
        assert.equal(bossAt(r, t).length, 1, `${r} ${iso(t)}`);
        assert.equal(bossAt(r, t + WEEK - 1)[0], bossAt(r, t)[0], `${r} ${iso(t)} lasts the week`);
      }
    }
  });

  test('the world boss order matches every dated sighting (Icy Veins weekly posts, player posts, the Wowhead panel on 2026-10-28 and 2026-11-08, and after patch 12.1.7)', () => {
    const seen = [
      ['us', '2026-03-18T01:36:00Z', "Lu'ashal"], ['us', '2026-03-24T23:17:00Z', 'Cragpine'], ['us', '2026-03-31T22:40:00Z', "Thorm'belan"],
      ['us', '2026-04-14T20:00:00Z', "Lu'ashal"], ['us', '2026-04-23T12:00:00Z', 'Cragpine'], ['us', '2026-04-28T20:00:00Z', "Thorm'belan"],
      ['us', '2026-08-12T01:41:00Z', 'Cragpine'], ['us', '2026-10-12T02:17:00Z', 'Cragpine'],
      ['us', '2026-10-28T01:20:00Z', "Lu'ashal"], ['eu', '2026-10-28T01:20:00Z', 'Predaxas'],
      ['us', '2026-11-08T16:00:00Z', 'Cragpine'], ['eu', '2026-11-08T15:58:00Z', 'Cragpine'], ['us', '2026-11-08T20:25:00Z', 'Cragpine'], ['eu', '2026-11-08T20:35:00Z', 'Cragpine'],
      // After 12.1.7, the Americas only: no dated European report was found, so Europe's order stops at the patch.
      ['us', '2026-12-02T01:48:00Z', 'Cragpine'], ['us', '2026-12-17T23:59:00Z', 'Predaxas'], ['us', '2027-01-01T13:54:00Z', 'Cragpine'],
    ];
    for (const [r, at, name] of seen) assert.deepEqual(bossAt(r, utc(at)), [name], `${r} ${at}`);
  });

  test('world bosses (the Americas) and Curse Surges stop at the reset Blizzard aims at for patch 12.2, Predicted all the way; Europe\'s world bosses stop at patch 12.1.7, after which nobody was found to have dated one', () => {
    const cs = EV.get('curse-surge');
    for (const [r, at] of [['us', '2027-02-16T15:00:00Z'], ['eu', '2027-02-17T04:00:00Z']]) {
      assert.deepEqual(bossAt(r, utc(at)), [], r);
      assert.ok(S.currentWindow(cs.schedules[r], utc(at) - 1), r);
      assert.equal(S.currentWindow(cs.schedules[r], utc(at)), null, r);
      for (const e of [...BOSSES, cs]) assert.equal(CE.statusFor(e, r).status, 'predicted', `${e.id} ${r}`);
    }
    assert.equal(bossAt('us', utc('2027-02-16T15:00:00Z') - 1).length, 1);
    assert.deepEqual([bossAt('eu', utc('2026-12-02T04:00:00Z') - 1).length, bossAt('eu', utc('2026-12-02T04:00:00Z')), bossAt('eu', utc('2027-01-01T18:00:00Z'))], [1, [], []]);
    assert.match(DATA.categories.find((c) => c.id === 'world-boss').gap, /^in Europe no dated report of a boss was found after patch 12\.1\.7/, 'and the page says why');
  });

  test('Aqir Invasions ended with patch 12.1.7: the last one is before that reset in each region, their history stays, and they are said to have ended from that moment, not before', () => {
    const a = EV.get('aqir-invasion');
    for (const [r, at] of [['us', '2026-12-01T15:00:00Z'], ['eu', '2026-12-02T04:00:00Z']]) {
      assert.deepEqual(S.windows(a.schedules[r], utc(at), utc('2028-01-01T00:00:00Z')), [], r);
      assert.equal(S.windows(a.schedules[r], utc(at) - 2 * HOUR, utc(at)).length, 2, `${r}: up to the last hour`);
      assert.equal(CE.endedFor(a, r, utc(at) - 1), null, r);
      assert.equal(CE.endedFor(a, r, utc(at)), 'Ended with patch 12.1.7 (December 1, 2026 in the Americas, December 2 in Europe).', r);
    }
    for (const e of DATA.events) if (e.id !== 'aqir-invasion') assert.equal(CE.endedFor(e, 'us', utc('2028-01-01T00:00:00Z')), null, `${e.id}: a schedule that only stops being known has not ended`);
  });

  // ---- Curse Surges and the Aqir zone, against dated sightings ----

  // Every slot seen (UTC): Wowhead 2026-10-28 and 2026-11-08 (morning: EU tab read first), Today in WoW past rows 2026-11-02.
  const SURGE_SEEN = {
    us: [['2026-10-28T01:00:00Z', 'The Malformed Leviathan'], ['2026-10-28T01:30:00Z', "The Broodmother's Nest"], ['2026-10-28T02:00:00Z', 'The Looming Mutagenitor'],
      ['2026-10-28T02:30:00Z', 'Mlurkkr Massacre'], ['2026-10-28T03:00:00Z', 'Siege at the Whispering Marsh'],
      ['2026-11-02T16:30:00Z', "The Broodmother's Nest"], ['2026-11-02T17:00:00Z', 'The Looming Mutagenitor'], ['2026-11-02T17:30:00Z', 'Mlurkkr Massacre'],
      ['2026-11-02T18:00:00Z', 'Siege at the Whispering Marsh'], ['2026-11-02T18:30:00Z', 'The Malformed Leviathan'], ['2026-11-02T19:00:00Z', "The Broodmother's Nest"],
      ['2026-11-02T19:30:00Z', 'The Looming Mutagenitor'],
      ['2026-11-08T15:30:00Z', 'The Looming Mutagenitor'], ['2026-11-08T16:00:00Z', 'Mlurkkr Massacre'], ['2026-11-08T16:30:00Z', 'Siege at the Whispering Marsh'],
      ['2026-11-08T17:00:00Z', 'The Malformed Leviathan'], ['2026-11-08T17:30:00Z', "The Broodmother's Nest"],
      ['2026-11-08T20:00:00Z', "The Broodmother's Nest"], ['2026-11-08T20:30:00Z', 'The Looming Mutagenitor'], ['2026-11-08T21:00:00Z', 'Mlurkkr Massacre'],
      ['2026-11-08T21:30:00Z', 'Siege at the Whispering Marsh'], ['2026-11-08T22:00:00Z', 'The Malformed Leviathan']],
    eu: [['2026-10-28T01:00:00Z', 'The Looming Mutagenitor'], ['2026-10-28T01:30:00Z', 'Mlurkkr Massacre'], ['2026-10-28T02:00:00Z', 'Siege at the Whispering Marsh'],
      ['2026-10-28T02:30:00Z', 'The Malformed Leviathan'], ['2026-10-28T03:00:00Z', "The Broodmother's Nest"],
      ['2026-11-08T15:30:00Z', 'Siege at the Whispering Marsh'], ['2026-11-08T16:00:00Z', 'The Malformed Leviathan'], ['2026-11-08T16:30:00Z', "The Broodmother's Nest"],
      ['2026-11-08T17:00:00Z', 'The Looming Mutagenitor'], ['2026-11-08T17:30:00Z', 'Mlurkkr Massacre'],
      ['2026-11-08T20:00:00Z', 'Mlurkkr Massacre'], ['2026-11-08T20:30:00Z', 'Siege at the Whispering Marsh'], ['2026-11-08T21:00:00Z', 'The Malformed Leviathan'],
      ['2026-11-08T21:30:00Z', "The Broodmother's Nest"], ['2026-11-08T22:00:00Z', 'The Looming Mutagenitor'],
      // In the game on 12.1.7, by an addon author on a European realm.
      ['2026-12-06T09:30:00Z', "The Broodmother's Nest"], ['2026-12-06T10:00:00Z', 'The Looming Mutagenitor'], ['2026-12-06T10:30:00Z', 'Mlurkkr Massacre'],
      ['2026-12-06T13:00:00Z', 'Mlurkkr Massacre'], ['2026-12-06T15:30:00Z', 'Mlurkkr Massacre']],
  };
  const surgeAt = (r, ms) => { const w = S.currentWindow(EV.get('curse-surge').schedules[r], ms); return w ? w.name.replace('Curse Surge: ', '') : null; };

  test('Curse Surges: every one of the 42 slots seen in both regions is the location the rotation gives, across the US clock change and both weekly maintenances', () => {
    let n = 0;
    for (const [r, seen] of Object.entries(SURGE_SEEN)) {
      for (const [at, place] of seen) {
        assert.equal(surgeAt(r, utc(at)), place, `${r} ${at}`);
        assert.equal(surgeAt(r, utc(at) + 29 * 60000 + 59999), place, `${r} ${at} lasts the slot`);
        n++;
      }
    }
    assert.equal(n, 42);
  });

  test('Curse Surges: a new slot at :00 and :30 UTC, half-open; five places in turn; Europe two places ahead of the Americas at the same moment', () => {
    const cs = EV.get('curse-surge');
    const ws = S.windows(cs.schedules.us, utc('2026-11-08T20:00:00Z'), utc('2026-11-08T22:30:00Z'));
    assert.deepEqual(ws.map((w) => iso(w.start)), ['2026-11-08T20:00:00Z', '2026-11-08T20:30:00Z', '2026-11-08T21:00:00Z', '2026-11-08T21:30:00Z', '2026-11-08T22:00:00Z']);
    assert.ok(ws.every((w) => w.end - w.start === 30 * 60000));
    assert.equal(new Set(ws.map((w) => w.name)).size, 5, 'all five places in 150 minutes');
    assert.equal(S.windows(cs.schedules.us, utc('2026-11-08T22:30:00Z'), utc('2026-11-08T22:30:00Z') + 1)[0].name, ws[0].name, 'then the first again');
    assert.equal(surgeAt('us', utc('2026-11-08T20:29:59.999Z')), "The Broodmother's Nest");
    assert.equal(surgeAt('us', utc('2026-11-08T20:30:00Z')), 'The Looming Mutagenitor');
    const list = cs.schedules.us.names.list;
    for (let t = utc('2026-11-01T00:00:00Z'); t < utc('2026-11-15T00:00:00Z'); t += 30 * 60000) {
      const us = list.indexOf(`Curse Surge: ${surgeAt('us', t)}`), eu = list.indexOf(`Curse Surge: ${surgeAt('eu', t)}`);
      assert.equal(eu, (us + 2) % 5, iso(t));
    }
    assert.equal(surgeAt('us', utc('2026-10-28T00:59:59Z')), null, 'nothing before the first slot seen');
    assert.equal(S.scheduleFor(cs, 'us').status, undefined);
    assert.equal(cs.status, 'predicted');
  });

  test('Aqir Invasions: Zul\'Aman and Eversong Woods in turn from each region\'s weekly reset, as players and Wowhead saw them', () => {
    const a = EV.get('aqir-invasion');
    const zone = (r, at) => S.windows(a.schedules[r], utc(at), utc(at) + 3600001)[0].name.replace('Aqir Invasion: ', '');
    // Dated sightings: NA weeks of Oct 13 and Oct 27 Zul'Aman; EU Oct 21 Eversong, Oct 28 Zul'Aman, Nov 4 Eversong; Wowhead Nov 8 Eversong in both.
    assert.equal(zone('us', '2026-10-17T12:00:00Z'), "Zul'Aman");
    assert.equal(zone('us', '2026-10-31T01:00:00Z'), "Zul'Aman");
    assert.equal(zone('eu', '2026-10-25T12:00:00Z'), 'Eversong Woods');
    assert.equal(zone('eu', '2026-10-31T16:00:00Z'), "Zul'Aman");
    assert.equal(zone('eu', '2026-11-04T14:00:00Z'), 'Eversong Woods');
    assert.equal(zone('us', '2026-11-08T20:00:00Z'), 'Eversong Woods');
    assert.equal(zone('eu', '2026-11-08T20:00:00Z'), 'Eversong Woods');
    // The change is at each region's own weekly reset: the 14:00 UTC invasion on Tuesday Nov 10 is still Eversong in
    // the Americas, the 15:00 one is Zul'Aman; Europe changes at 04:00 UTC on Wednesday.
    assert.equal(zone('us', '2026-11-10T13:30:00Z'), 'Eversong Woods');
    assert.equal(zone('us', '2026-11-10T14:30:00Z'), "Zul'Aman");
    assert.equal(zone('eu', '2026-11-11T02:30:00Z'), 'Eversong Woods');
    assert.equal(zone('eu', '2026-11-11T03:30:00Z'), "Zul'Aman");
  });

  test('Aqir Invasions: on the hour for ten minutes, only after 12.1.5 reached each region', () => {
    const a = EV.get('aqir-invasion');
    assert.ok(S.currentWindow(a.schedules.us, utc('2026-10-28T02:09:59Z')));
    assert.equal(S.currentWindow(a.schedules.us, utc('2026-10-28T02:10:00Z')), null);
    assert.equal(S.currentWindow(a.schedules.us, utc('2026-10-13T14:00:00Z')), null);
    assert.equal(S.currentWindow(a.schedules.eu, utc('2026-10-14T03:00:00Z')), null);
    assert.ok(S.currentWindow(a.schedules.eu, utc('2026-10-14T05:00:00Z')));
  });

  // ---- Overlap ----

  test('on 2026-11-01 at 18:30 UTC (Americas) six scheduled events overlap and all of them are happening', () => {
    const t = utc('2026-11-01T18:30:00Z'); // after the 18:00 Aqir Invasion closed at 18:10
    assert.deepEqual(S.happening(DATA.events, 'us', t).map((i) => i.event.id).sort(),
      ['curse-surge', 'darkmoon-faire', 'day-of-the-dead', 'hallows-end', 'timewalking', 'world-boss-luashal']);
  });

  // ---- The rules refuse bad data ----

  const refused = (mutate, pattern) => {
    const src = copy(SOURCE);
    mutate(src);
    const errors = validate(src);
    assert.ok(errors.some((x) => pattern.test(x)), `expected ${pattern}, got:\n${errors.join('\n') || '(nothing)'}`);
  };
  const ev = (src, id) => src.events.find((e) => e.id === id);

  test('the untouched source passes validation (the control for the refusals below)', () => {
    assert.deepEqual(validate(copy(SOURCE)), []);
  });
  test('confirmed with only a wiki or guide source is refused', () => {
    refused((s) => { ev(s, 'pilgrims-bounty').sources = ev(s, 'pilgrims-bounty').sources.filter((x) => x.kind === 'wiki' || x.kind === 'guide'); ev(s, 'pilgrims-bounty').sources.push({ url: 'https://warcraft.wiki.gg/wiki/X', publisher: 'Warcraft Wiki', kind: 'wiki', quote: 'a verbatim quote here', retrieved: '2026-10-27' }); }, /confirmed needs/);
  });
  test('predicted without a basis is refused', () => {
    refused((s) => { delete ev(s, 'aqir-invasion').basis; }, /predicted needs a basis/);
  });
  test('an "unverified" status is refused: such schedules are listed under untracked, never as times', () => {
    refused((s) => { ev(s, 'aqir-invasion').status = 'unverified'; }, /status must be one of/);
  });
  test('a source without its verbatim quote is refused', () => {
    refused((s) => { ev(s, 'hallows-end').sources[0].quote = ''; }, /verbatim quote/);
  });
  test('overlapping or out-of-order windows are refused', () => {
    refused((s) => { const w = ev(s, 'timewalking').schedules.us.windows; w.push(copy(w[0])); }, /overlap or are out of order/);
  });
  test('a window time without an offset is refused', () => {
    refused((s) => { ev(s, 'hallows-end').schedules.us.windows[0].start = '2026-10-19T10:00:00'; }, /date, time and offset/);
  });
  test('an unknown time zone is refused', () => {
    refused((s) => { ev(s, 'darkmoon-faire').schedules.us.zone = 'America/Atlantis'; }, /unknown time zone/);
  });
  test('a region that claims more certainty than its event is refused', () => {
    refused((s) => { ev(s, 'aqir-invasion').schedules.us.status = 'confirmed'; }, /cannot be more certain/);
  });
  test('a check date after the review date is refused', () => {
    refused((s) => { ev(s, 'noblegarden').lastVerified = '2027-01-02'; }, /after meta.reviewedOn/);
  });
  test('an unknown category is refused', () => {
    refused((s) => { ev(s, 'noblegarden').category = 'parties'; }, /unknown category/);
  });
  test('a reset without its daily or weekly rule is refused', () => {
    refused((s) => { delete s.resets.eu.weekly; }, /weekly missing/);
  });
  test("a dated window that starts after its category's knownUntil is refused", () => {
    refused((s) => { ev(s, 'timewalking').schedules.us.windows.push({ start: '2027-04-06T15:00:00Z', end: '2027-04-13T14:00:00Z', name: 'Unknown Timewalking' }); }, /after its category's knownUntil/);
  });
  test('a rotation of names is refused unless it is predicted, on a repeating schedule, and only changes between windows', () => {
    const names = (s) => ev(s, 'curse-surge').schedules.us.names;
    refused((s) => { ev(s, 'curse-surge').status = 'confirmed'; }, /must be labeled predicted/);
    refused((s) => { ev(s, 'hallows-end').schedules.us.names = copy(names(s)); }, /only a repeating/);
    refused((s) => { names(s).list = ['Only one']; }, /2 to 12 different names/);
    refused((s) => { names(s).list = ['A', 'A']; }, /2 to 12 different names/);
    refused((s) => { names(s).everyMin = 45; }, /never changes inside a window/);
    refused((s) => { names(s).offsetMin = 10; }, /fall on a window start/);
    refused((s) => { names(s).shift = 5; }, /position in names.list/);
    refused((s) => { ev(s, 'aqir-invasion').schedules.eu.names.offsetMin = 8890; }, /fall on a window start/);
  });
  test("a repeating schedule with no until, or one past its category's knownUntil, is refused", () => {
    refused((s) => { delete ev(s, 'darkmoon-faire').schedules.us.until; }, /needs an until/);
    refused((s) => { ev(s, 'world-boss-luashal').schedules.eu.until = '2027-02-24T04:00:00Z'; }, /needs an until/);
  });
  test('an event said to have ended while its schedule still runs, or without a sentence that says so, is refused', () => {
    refused((s) => { ev(s, 'curse-surge').ended = 'Ended with patch 12.1.7 (December 1, 2026).'; }, /needs an until that has passed/);
    refused((s) => { ev(s, 'pilgrims-bounty').ended = 'Ended with patch 12.1.7 (December 1, 2026).'; }, /needs an until that has passed/);
    refused((s) => { ev(s, 'aqir-invasion').ended = 'over'; }, /starts with "Ended"/);
  });
  test('a category without knownUntil for a region, or without the reason it stops, is refused', () => {
    refused((s) => { delete s.categories[0].knownUntil.eu; }, /knownUntil\.eu/);
    refused((s) => { delete s.categories[0].gap; }, /gap/);
  });

  test('two world bosses in one week, or a weekly event off the reset without a label, are refused as contradictions', () => {
    refused((s) => { ev(s, 'world-boss-cragpine').schedules.us.offsetMin = ev(s, 'world-boss-luashal').schedules.us.offsetMin; }, /^category world-boss us: two at once/);
    refused((s) => { ev(s, 'world-boss-cragpine').schedules.eu.offsetMin -= 60; }, /^category world-boss eu: two at once/);
    const late = (s) => { const w = ev(s, 'battleground-bonus').schedules.us.windows[0]; w.start = '2026-12-01T16:00:00Z'; };
    refused(late, /must start at the weekly reset/);
    const src = copy(SOURCE); late(src);
    Object.assign(ev(src, 'battleground-bonus').schedules.us, { status: 'predicted', part: 'time', basis: 'The live data starts it an hour after the reset.' });
    assert.deepEqual(validate(src), [], 'labeled, it may');
  });
  test('a source from another build, a source read after the review, and data past the end of coverage are refused', () => {
    refused((s) => { ev(s, 'noblegarden').sources.find((x) => x.kind === 'client').url = 'https://wago.tools/db2/Holidays?build=12.1.5.70783'; }, /must cite the dataset's own build/);
    refused((s) => { ev(s, 'noblegarden').sources[0].retrieved = '2027-01-02'; }, /retrieved after meta.reviewedOn/);
    refused((s) => { s.meta.coversUntil = '2027-02-28'; }, /starts after meta.coversUntil/);
    refused((s) => { s.meta.coversUntil = '2027-06-30'; }, /after every category's knownUntil/);
  });

  // ---- Coverage: where schedules stop being known ----

  test('outdoor events and the Americas\' world bosses are known to the February 16 reset, Europe\'s world bosses to patch 12.1.7, Timewalking and bonus weeks to the first reset of April, holidays, small events and the Faire to the end of March 2027', () => {
    const k = Object.fromEntries(DATA.categories.map((c) => [c.id, c.knownUntil]));
    assert.deepEqual(k['world-boss'], { us: '2027-02-16T15:00:00Z', eu: '2026-12-02T04:00:00Z' });
    assert.deepEqual(k.outdoor, { us: '2027-02-16T15:00:00Z', eu: '2027-02-17T04:00:00Z' });
    for (const id of ['timewalking', 'bonus']) assert.deepEqual(k[id], { us: '2027-04-06T15:00:00Z', eu: '2027-04-07T04:00:00Z' }, id);
    for (const id of ['holiday', 'minor', 'darkmoon']) assert.deepEqual(k[id], { us: '2027-04-01T00:00:00Z', eu: '2027-04-01T00:00:00Z' }, id);
    // The weekly data stops exactly at a weekly reset in each region.
    assert.equal(S.previousReset(DATA.resets.us.weekly.rule, utc(k.bonus.us)), utc(k.bonus.us));
    assert.equal(S.previousReset(DATA.resets.eu.weekly.rule, utc(k.bonus.eu)), utc(k.bonus.eu));
  });

  test('the maintenance check says what has stopped, what stops soon and what reaches further, to the moment, in each region', () => {
    const at = (when, opts) => Object.fromEntries(coverage(SOURCE, when, opts).map((x) => [`${x.category} ${x.region}`, x]));
    const us = utc('2027-04-06T15:00:00Z'), eu = utc('2027-04-07T04:00:00Z');
    assert.equal(coverage(SOURCE, us).length, 2 * SOURCE.categories.length, 'every category in both regions');
    assert.deepEqual([at(us - 1)['bonus us'].state, at(us)['bonus us'].state, at(us)['bonus eu'].state, at(eu)['bonus eu'].state], ['soon', 'ended', 'soon', 'ended'], 'at the limit itself it has stopped');
    assert.deepEqual([at(us - 30 * DAY)['bonus us'].state, at(us - 30 * DAY + 1)['bonus us'].state], ['ok', 'soon'], '30 whole days ahead by default');
    assert.deepEqual([at(us - 30 * DAY + 1, { warnDays: 7 })['bonus us'].state, at(us - 30 * DAY, { warnDays: 45 })['bonus us'].state], ['ok', 'soon'], 'or as asked');
    // The last end comes from the schedules themselves: dated, monthly and repeating.
    const x = at(us);
    assert.equal(iso(x['bonus us'].lastEnd), '2027-04-06T14:00:00Z');
    assert.equal(iso(x['holiday eu'].lastEnd), '2027-04-05T08:00:00Z', 'Noblegarden runs past the limit it started before');
    assert.equal(iso(x['darkmoon us'].lastEnd), '2027-03-14T08:00:00Z');
    for (const c of ['world-boss us', 'outdoor eu']) assert.equal(x[c].lastEnd, x[c].until, c);
    // An event nobody checked again shows as the oldest date of its category.
    const old = copy(SOURCE);
    old.events.find((e) => e.id === 'noblegarden').lastVerified = '2026-11-08';
    const h = coverage(old, us).find((y) => y.category === 'holiday');
    assert.deepEqual([h.oldestCheck, h.newestCheck], ['2026-11-08', SOURCE.meta.reviewedOn]);
  });

  test("no schedule produces a window at or after its category's knownUntil (checked by expanding every schedule to 2028)", () => {
    for (const e of DATA.events) {
      const c = DATA.categories.find((x) => x.id === e.category);
      for (const [r, s] of Object.entries(e.schedules)) {
        const late = S.windows(s, utc(c.knownUntil[r]), utc('2028-01-01T00:00:00Z')).filter((w) => w.start >= utc(c.knownUntil[r]));
        assert.deepEqual(late, [], `${e.id} ${r}`);
      }
    }
  });
}
