// The timers Streamer Mode offers in WoW Tracker, and what each one says at a moment. Every time comes from
// js/schedule.js and the generated datasets, as on the page; nothing is worked out a second time here.
//
// The ids are part of overlay addresses people keep in OBS: add to them, never rename one.
(function (root) {
  'use strict';

  const node = typeof module === 'object' && module.exports;
  const S = node ? require('./schedule.js') : root.WoWSchedule;
  const CE = node ? require('./calendar-entry.js') : root.WoWCalendarEntry;
  const Clock = node ? require('./clock.js') : root.WoWClock;
  const Config = node ? require('./config.js') : root.WoWConfig;
  const DATA = node ? { retail: require('../events-data.js'), forever: require('../forever-data.js') } : { retail: root.WOW_DATA, forever: root.WOW_DATA_FOREVER };

  const EDITIONS = Config.editions.filter((e) => DATA[e.id]);
  const ICON = { holiday: 'calendar', minor: 'calendar', darkmoon: 'flag', timewalking: 'clock', bonus: 'star', 'world-boss': 'boss', outdoor: 'swords' };
  const RESETS = [['daily-reset', 'daily', 'Daily reset'], ['weekly-reset', 'weekly', 'Weekly reset'], ['trading-post', 'monthly', 'Trading Post']];
  const LISTS = new Map(); // list id -> its category, or null for every category

  // ---- The timers, over every edition ----

  const inEditions = (test) => EDITIONS.filter((e) => test(DATA[e.id]));
  const where = new Map(); // id -> the editions that have it
  function item(id, editions, rest) { where.set(id, new Set(editions.map((e) => e.id))); return Object.assign({ id }, rest); }

  const categories = [];
  for (const e of EDITIONS) for (const c of DATA[e.id].categories) if (!categories.some((x) => x.id === c.id)) categories.push(c);
  const eventsOf = (category) => {
    const found = new Map();
    for (const e of EDITIONS) for (const x of DATA[e.id].events) if (x.category === category && !found.has(x.id)) found.set(x.id, x);
    return [...found.values()];
  };
  const groups = [
    { id: 'resets', name: 'Resets', items: RESETS.map(([id, kind, name]) => item(id, inEditions((d) => d.regions.some((r) => d.resets[r.id][kind])), { name, icon: 'reset' })) },
    { id: 'lists', name: 'Everything that is on or next', items: [] },
  ];
  const list = (id, category, name, editions) => { LISTS.set(id, category); return item(id, editions, { name, icon: ICON[category] || 'calendar', list: true }); };
  groups[1].items.push(list('all-events', null, 'All events', EDITIONS));
  for (const c of categories) {
    const events = eventsOf(c.id), having = inEditions((d) => d.events.some((x) => x.category === c.id));
    if (events.length > 1) groups[1].items.push(list(`all-${c.id}`, c.id, c.name, having));
    groups.push({ id: c.id, name: c.name, items: events.map((x) => item(x.id, inEditions((d) => d.events.some((y) => y.id === x.id)), { name: x.name, icon: ICON[c.id] || 'calendar' })) });
  }

  // ---- What they say ----

  const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  /** "until Jan 12", "from Jan 12": for what is known only by date, in place of a countdown nobody could vouch for. */
  const dated = (w, on) => `${on ? 'until' : 'from'} ${DAY.format(new Date(`${on ? w.days.to : w.days.from}T00:00:00Z`))}`;
  const sure = (st) => CE.predictedLabel(st).replace(/^ \(|\)$/g, '');
  const ENDED = [{ state: 'none', text: 'Ended' }], LIVE = [{ state: 'none', text: 'Live' }];
  const NOT_KNOWN = [{ state: 'none', text: 'Not known yet' }];

  /** An event's window now, else its next one, as the page finds them; null when the data has neither. */
  function windowOf(event, region, now) {
    const on = S.happening([event], region, now)[0];
    if (on) return on;
    // Something that repeats all day is found within two days; only dates far apart need the long look.
    for (const span of [2 * S.DAY, 60 * S.DAY, 400 * S.DAY]) { const next = S.nextOf([event], region, now, span)[0]; if (next) return next; }
    return null;
  }
  function row(w, data, region, now) {
    const e = w.event, c = data.categories.find((x) => x.id === e.category), on = w.start <= now;
    // "Curse Surge: Siege at the Whispering Marsh" is wider than an overlay: the place is its name, and the event stands before the zone.
    const turn = e.id === 'curse-surge' && w.name ? w.name.slice(e.name.length + 2) : '', place = e.zone || e.label || c.short || c.name;
    return { name: turn || w.name || e.name, detail: turn ? `${e.name}, ${place}` : place, tag: sure(CE.statusFor(e, region)), icon: ICON[e.category] || 'calendar', state: on ? 'on' : 'next', ...(w.days ? { text: dated(w, on), change: on ? w.end : w.start } : { until: on ? w.end : w.start }) };
  }
  const byTime = (now) => (a, b) => (a.start <= now ? 0 : 1) - (b.start <= now ? 0 : 1) || (a.start <= now ? a.end - b.end : a.start - b.start) || (a.event.name < b.event.name ? -1 : 1);

  function rows(id, now, { options, count }) {
    const edition = EDITIONS.find((e) => e.id === options.edition), data = DATA[edition.id], region = options.region;
    if (!where.get(id).has(edition.id)) return [{ state: 'none', text: `Not in ${edition.short}` }];
    const reset = RESETS.find((r) => r[0] === id);
    if (reset) {
      const r = data.resets[region][reset[1]], place = data.regions.find((x) => x.id === region).name;
      // Blizzard has not published the resets of every edition: the overlay says so and never guesses one.
      if (!r || !r.rule) return [{ detail: place, state: 'none', text: 'Not published' }];
      return [{ detail: place, tag: sure(r), state: 'next', until: S.nextReset(r.rule, now) }];
    }
    if (LISTS.has(id)) {
      const category = LISTS.get(id);
      const found = data.events.filter((e) => category === null || e.category === category).map((e) => windowOf(e, region, now)).filter(Boolean).sort(byTime(now));
      return found.length ? found.slice(0, count).map((w) => row(w, data, region, now)) : NOT_KNOWN;
    }
    const e = data.events.find((x) => x.id === id), w = windowOf(e, region, now);
    return w ? [row(w, data, region, now)] : CE.endedFor(e, region, now) ? (e.live ? LIVE : ENDED) : NOT_KNOWN;
  }

  const Source = {
    id: 'wow', name: 'WoW Tracker', accent: 'e2a93b', clock: Clock,
    defaults: ['daily-reset', 'weekly-reset', 'all-events'],
    options: [
      { id: 'region', name: 'Region', values: [{ id: 'us', name: 'Americas' }, { id: 'eu', name: 'Europe' }], def: 'us' },
      { id: 'edition', name: 'Game version', values: EDITIONS.map((e) => ({ id: e.id, name: e.name })), def: EDITIONS[0].id },
    ],
    groups, rows,
    /** Whether the chosen game version has this timer: the dialog lists only those. */
    available: (id, options) => where.get(id).has(options.edition),
    theme: { surface: 'var(--surface)', raised: 'var(--surface-2)', line: 'var(--line-strong)', text: 'var(--text)', dim: 'var(--text-dim)', accent: 'var(--gold)', ink: 'var(--surface)', focus: 'var(--focus)' },
  };
  if (node) module.exports = Source;
  else root.StreamerSource = Source;
})(typeof globalThis !== 'undefined' ? globalThis : this);
