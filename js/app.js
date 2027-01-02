// WoW Tracker page. Reads the generated dataset (events-data.js), the links in config.js and the pure
// helpers in schedule.js, store.js, news.js and clock.js; everything here is display and input. The
// DOM is built with createElement only: no outside text is ever parsed as HTML.
(function () {
  'use strict';

  const S = window.WoWSchedule, Store = window.WoWStore, News = window.WoWNews, Clock = window.WoWClock;
  const CE = window.WoWCalendarEntry, Share = window.WoWShare;
  const CONFIG = window.WoWConfig;
  const storage = (() => { try { return window.localStorage; } catch (e) { return null; } })();
  /**
   * The edition of the game this page shows, chosen once per load: a "#forever" link (or a share link,
   * which names its edition first), else the saved choice, else Retail. Switching saves the choice and
   * reloads, so a page never holds two editions' data. Retail keeps every storage key it has always had;
   * the choice itself has a key of its own.
   */
  const EDITIONS = CONFIG.editions;
  const EDITION_IDS = EDITIONS.map((e) => e.id);
  const EDITION = Store.pickEdition(location.hash, Store.read(storage, 'edition'), EDITION_IDS);
  const ED = EDITIONS.find((e) => e.id === EDITION);
  const RETAIL = EDITION === EDITIONS[0].id;
  const DATA = window[ED.data];
  /** This page's version, from its own script address (app.js?v=0.6.0), for backups. */
  const APP_VERSION = (() => { try { return new URL(document.currentScript.src).searchParams.get('v') || ''; } catch (e) { return ''; } })();
  const $ = (id) => document.getElementById(id);
  // Without the schedule data there is nothing to count down: say so instead of showing a broken page.
  if (!DATA || !Array.isArray(DATA.events) || !DATA.resets) {
    const n = $('clock-notice');
    n.textContent = `The schedule data did not load. Reload the page; if this stays, the site is missing ${ED.file}.`;
    n.hidden = false;
    return;
  }

  const EVENTS = DATA.events;
  const BY_ID = new Map(EVENTS.map((e) => [e.id, e]));
  const CATEGORIES = DATA.categories;
  const CATEGORY = new Map(CATEGORIES.map((c) => [c.id, c]));
  const REGION = new Map(DATA.regions.map((r) => [r.id, r]));
  /** How far ahead "Next event" looks. The calendar runs to the end of the dataset. */
  const HORIZON_MS = 120 * S.DAY;
  const COVERS_UNTIL = Date.parse(DATA.meta.coversUntil + 'T23:59:59Z');
  // Where the calendar's closing line takes over from the month-by-month notes.
  const DATA_END = Date.parse(DATA.meta.coversUntil + 'T00:00:00Z');

  const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  // Settings. Retail reads and writes "prefs" exactly as before. Another edition keeps its own stars,
  // hidden events, categories, filter and checklist choice under "<edition>:prefs", and writes only the
  // shared settings (region, times, theme, news) into "prefs", leaving Retail's own fields as stored.
  const PREFS_KEY = Store.editionKey('prefs', EDITION);
  function loadPrefs() {
    const ids = EVENTS.map((e) => e.id), cats = CATEGORIES.map((c) => c.id);
    if (RETAIL) return Store.sanitizePrefs(Store.read(storage, 'prefs'), ids, cats, deviceZone());
    return Object.assign(Store.sanitizeShared(Store.read(storage, 'prefs'), deviceZone()), Store.sanitizeEditionPrefs(Store.read(storage, PREFS_KEY), ids, cats));
  }
  let prefs = loadPrefs();
  let clockOffset = 0;
  const nowMs = () => Date.now() + clockOffset;
  const savePrefs = () => (RETAIL ? Store.write(storage, 'prefs', prefs)
    : [Store.write(storage, 'prefs', Store.mergeShared(Store.read(storage, 'prefs'), prefs)), Store.write(storage, PREFS_KEY, Store.editionPrefs(prefs))].every(Boolean));

  // ---- Small DOM helper ----

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }

  // ---- Time formatting: the display zone is the device's, or UTC (rebuilt when either changes) ----

  let fmt = null;
  function formats() {
    const local = deviceZone();
    const zone = prefs.timeMode === 'utc' ? 'UTC' : local;
    if (!fmt || fmt.local !== local || fmt.zone !== zone) {
      const make = (zoneId, opts) => (zoneId === 'UTC'
        ? new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: 'UTC', hourCycle: 'h23' }, opts, opts.hour ? { hour: '2-digit' } : {}))
        : new Intl.DateTimeFormat(undefined, Object.assign({ timeZone: zoneId }, opts)));
      const set = (zoneId) => ({
        time: make(zoneId, { hour: 'numeric', minute: '2-digit' }),
        clock: make(zoneId, { hour: 'numeric', minute: '2-digit', second: '2-digit' }),
        wday: make(zoneId, { weekday: 'short', hour: 'numeric', minute: '2-digit' }),
        date: make(zoneId, { month: 'short', day: 'numeric' }),
        wdate: make(zoneId, { weekday: 'short', month: 'short', day: 'numeric' }),
        full: make(zoneId, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
        month: make(zoneId, { month: 'long', year: 'numeric' }),
      });
      fmt = { local, zone, main: set(zone), utc: set('UTC'), newsDay: new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: local }) };
    }
    return fmt;
  }
  const TIMED = new Set(['time', 'clock', 'wday', 'full']);
  /** An instant in the display zone; times read in UTC say so. */
  function at(ms, kind) {
    const f = formats(), s = f.main[kind].format(ms);
    return f.zone === 'UTC' && TIMED.has(kind) ? `${s} UTC` : s;
  }
  /** The same instant in UTC, when Local + UTC is chosen. */
  const utcToo = (ms, kind) => (prefs.timeMode === 'both' ? `${formats().utc[kind].format(ms)} UTC` : null);
  const zoneName = () => (formats().zone === 'UTC' ? 'UTC' : formats().local);
  // A dataset date ("2026-10-27") shown as a calendar date, the same in every time zone.
  const isoDay = (iso) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z'));

  // Something known only by date (w.days): its dates, and never the instants the engine keeps for it.
  const dayText = (iso) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z'));
  const dayFrom = (w) => dayText(w.days.from), dayTo = (w) => dayText(w.days.to);
  const daySpan = (w) => `${dayFrom(w)} to ${dayTo(w)}`;
  const shortDay = (iso) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z'));
  const NO_HOUR = 'hour not known';
  /** When a window starts, for its reader: the moment, or the day when that is all anybody knows. */
  const startText = (w) => (w.days ? dayFrom(w) : at(w.start, 'full'));

  // ---- Which events show ----

  // Search narrows what the filters show. It is not saved: categories, stars and hiding stay as saved.
  const Search = window.WoWSearch;
  let query = '';
  const SEARCH_INDEX = new Map(EVENTS.map((e) => {
    const c = CATEGORY.get(e.category);
    // Window names (a Timewalking expansion) and rotation names (a Curse Surge location) find the event too.
    const windowNames = Object.values(e.schedules || {}).flatMap((s) => (!s ? [] : s.windows ? s.windows.map((w) => w.name).filter(Boolean) : s.names ? s.names.list : []));
    return [e.id, Search.index([e.name, ...(e.aliases || []), ...windowNames, e.zone || '', c.name, c.short || '', e.label || ''])];
  }));
  const found = (e) => Search.matches(SEARCH_INDEX.get(e.id), query);

  // Quick filters narrow what the saved filters show, as search does, and are not saved: Today and This week (one at
  // a time) keep what is on at some point in that range, and only those windows; Holidays keeps the Holidays category.
  // Starred is the saved filter it always was. None of them changes saved categories, stars or hidden events.
  const quick = { scope: null, holidays: false };
  const HOLIDAY = 'holiday';
  /** The week the overview shows first: the reset week, or Monday to Monday in the reader's time without a published reset. */
  function weekRule() {
    const weekly = resets().weekly;
    return knownReset(weekly) ? weekly.rule : { type: 'weekly', weekday: 1, time: '00:00', zone: formats().zone };
  }
  /** [from, to) of the quick time filter at now, or null when none is on. */
  const scopeRange = (now) => (!quick.scope ? null : quick.scope === 'today' ? S.dayRange(now, formats().zone) : S.weekRange(weekRule(), now));
  // Known only by date, it is part of Today from the day it changes, when it may begin. A reset week ends on such a
  // day, and what begins then is the next week's.
  const opens = (w) => (w.days && quick.scope === 'today' ? w.days.opens : w.start);
  const inScope = (w, range) => !range || ((w.end > range[0] || w.start >= range[0]) && opens(w) < range[1]);
  const occursIn = (e, range) => { const s = S.scheduleFor(e, region()); return Boolean(s && S.windows(s, range[0], range[1] + 2 * S.DAY).some((w) => inScope(w, range))); };
  /** Anything narrowing the lists beyond the saved categories and hidden events. */
  const narrowed = () => Boolean(query || quick.scope || quick.holidays);

  /** What the filters show. scope: false leaves out Today and This week (a calendar file has its own range). */
  function shown({ scope = true } = {}) {
    const cats = new Set(prefs.categories), hidden = new Set(prefs.hidden), starred = new Set(prefs.starred);
    const range = scope ? scopeRange(nowMs()) : null;
    return EVENTS.filter((e) => !hidden.has(e.id) && cats.has(e.category) && (prefs.filter === 'all' || starred.has(e.id)) && found(e)
      && (!quick.holidays || e.category === HOLIDAY) && (!range || occursIn(e, range)));
  }
  // The region on screen is the saved one, unless a share link asked for the other: then that one, for this
  // visit only. It is never written anywhere; choosing a region (or Keep, in the notice) is what saves one.
  let visitRegion = null;
  const region = () => visitRegion || prefs.region;
  const resets = () => DATA.resets[region()];
  /** A reset with a rule. An edition whose resets are not published says "unknown" and has none. */
  const knownReset = (r) => Boolean(r && r.rule);
  /** True when every region of a dataset has a daily and a weekly reset rule: only then can checklist ticks expire. */
  function resetsKnownIn(data) { return data.regions.every((x) => knownReset(data.resets[x.id].daily) && knownReset(data.resets[x.id].weekly)); }

  // ---- Pieces shared by cards, rows and the calendar ----

  /** How sure the schedule is in the chosen region: a region can be less certain than the event (its start time). */
  const statusFor = (e) => CE.statusFor(e, region());
  function predictedBadge(st) {
    if (st.status !== 'predicted') return null;
    const text = st.part === 'time' ? 'Predicted time' : 'Predicted';
    return h('span', { class: 'badge predicted', title: `${text}: ${st.basis}`, text });
  }
  /** "every hour" for something that repeats within a day, else null. */
  function repeatText(e) {
    const s = S.scheduleFor(e, region());
    if (!s || s.type !== 'every' || s.periodMin >= 1440) return null;
    return s.periodMin === 60 ? 'every hour' : s.periodMin % 60 === 0 ? `every ${s.periodMin / 60} hours` : `every ${s.periodMin} min`;
  }
  const isFrequent = (e) => CE.isFrequent(S.scheduleFor(e, region()));
  const nameOf = (item) => item.name || item.event.name;
  /** Where it happens; when no source names a place, the page says so instead of guessing one. */
  const whereOf = (e) => e.zone || 'Not stated in its sources';

  /** An event's name, as the button that opens its details at this occurrence. */
  function nameButton(item, key) {
    const name = nameOf(item);
    return h('button', { type: 'button', class: 'name name-btn', 'data-details': item.event.id, 'data-start': item.at !== undefined ? item.at : item.start, 'data-fkey': `${key}:details`, 'aria-haspopup': 'dialog', 'aria-label': `${name}: details`, text: name });
  }

  function badges(e) {
    return [h('span', { class: 'badge cat', text: e.label || CATEGORY.get(e.category).short || CATEGORY.get(e.category).name }), predictedBadge(statusFor(e))];
  }

  function star(e, key) {
    const on = prefs.starred.includes(e.id);
    return h('button', { type: 'button', class: 'star-btn' + (on ? ' on' : ''), 'data-star': e.id, 'data-fkey': `${key}:star`, 'aria-pressed': on ? 'true' : 'false', 'aria-label': `Star ${e.name}`, title: on ? 'Starred' : 'Star', text: on ? '★' : '☆' });
  }

  function actions(e, key) {
    const out = [];
    if (e.link) out.push(h('a', { class: 'btn small', href: e.link.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${e.name}: ${e.link.label} (opens a new tab)`, text: e.link.label }));
    out.push(h('button', { type: 'button', class: 'btn small', 'data-hide': e.id, 'data-fkey': `${key}:hide`, 'aria-label': `Hide ${e.name}`, text: 'Hide' }));
    return h('div', { class: 'actions' }, out);
  }

  function sourceLine(e) {
    const first = e.sources[0];
    return h('p', { class: 'src' }, 'Source: ', h('a', { href: first.url, target: '_blank', rel: 'noopener noreferrer', text: first.publisher }),
      e.sources.length > 1 ? ` and ${e.sources.length - 1} more` : '', ` · checked ${isoDay(e.lastVerified)}`);
  }

  /** "Oct 18 - Nov 1" in the display zone; one date when it starts and ends the same day. */
  function span(start, end) {
    const last = Math.max(start, end - 1);
    const z = formats().zone;
    return S.dayKey(start, z) === S.dayKey(last, z) ? at(start, 'wdate') : `${at(start, 'date')} - ${at(last, 'date')}`;
  }

  // ---- Where schedules stop being known: never shown as "nothing happens" ----

  /** The categories the viewer follows: the chosen ones, or with Starred, those of the starred events. */
  function followedCategories() {
    if (prefs.filter !== 'starred' && !narrowed()) return new Set(prefs.categories);
    // With Starred, a search or a quick filter: the categories of what is shown.
    return new Set(shown().map((e) => e.category));
  }

  /** Followed categories whose schedules stop being known before toMs, grouped by when: [{ until, cats }]. */
  function gaps(toMs) {
    const followed = followedCategories(), by = new Map();
    for (const c of CATEGORIES) {
      const until = c.knownUntil ? Date.parse(c.knownUntil[region()]) : Infinity;
      if (!followed.has(c.id) || !(until < toMs)) continue;
      if (!by.has(until)) by.set(until, []);
      by.get(until).push(c);
    }
    return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([until, cats]) => ({ until, cats }));
  }

  /** A quiet line: "Not known yet from Tue, Dec 1, 9:00 AM: Timewalking, Bonus events." Null when everything is known. */
  function gapNote(toMs) {
    const g = gaps(toMs);
    if (!g.length) return null;
    return h('p', { class: 'gap' }, g.flatMap((x, i) => [i ? ' ' : '', `Not known yet from ${at(x.until, 'full')}: `,
      h('span', { class: 'gap-cats', title: x.cats.map((c) => `${c.name}: ${c.gap}.`).join(' '), text: x.cats.map((c) => c.name).join(', ') }), '.']));
  }

  /** Puts gapNote's line into a page element, or hides the element. */
  function showGap(id, toMs) {
    const note = gapNote(toMs), el = $(id);
    el.hidden = !note;
    el.replaceChildren(...(note ? [...note.childNodes] : []));
    return Boolean(note);
  }

  // ---- Summary: time, resets, next event ----

  function summaryItems(now, nextItem) {
    const rs = resets(), f = formats();
    // A reset that is not published is said so: never a countdown to a guessed time.
    const unknownReset = (kind, label) => h('li', { class: 'reset is-unknown', 'data-reset': kind },
      h('span', { class: 'label', text: label }),
      h('span', { class: 'value', text: 'Not published' }),
      h('span', { class: 'sub', text: 'Blizzard has not said when' }));
    const daily = knownReset(rs.daily) ? S.nextReset(rs.daily.rule, now) : null, weekly = knownReset(rs.weekly) ? S.nextReset(rs.weekly.rule, now) : null;
    const items = [
      h('li', { class: 'clock' },
        h('span', { class: 'label', text: prefs.timeMode === 'utc' ? 'Time (UTC)' : 'Your time' }),
        h('span', { class: 'value', id: 'clock-now', text: at(now, 'clock') }),
        h('span', { class: 'sub', id: 'clock-sub', text: prefs.timeMode === 'both' ? `${f.utc.clock.format(now)} UTC` : zoneName() })),
      daily === null ? unknownReset('daily', 'Daily reset') : h('li', { class: 'reset', 'data-reset': 'daily' },
        h('span', { class: 'label', text: 'Daily reset' }),
        h('span', { class: 'value', 'data-until': daily, 'data-prefix': 'in ' }, 'in ' + S.duration(daily - now)),
        h('span', { class: 'sub', text: [at(daily, 'wday'), utcToo(daily, 'time')].filter(Boolean).join(' · ') })),
      weekly === null ? unknownReset('weekly', 'Weekly reset') : h('li', { class: 'reset', 'data-reset': 'weekly' },
        h('span', { class: 'label' }, 'Weekly reset', rs.weekly.status === 'predicted' ? [' ', predictedBadge(rs.weekly)] : null),
        h('span', { class: 'value', 'data-until': weekly, 'data-prefix': 'in ' }, 'in ' + S.duration(weekly - now)),
        h('span', { class: 'sub', text: [at(weekly, 'full'), utcToo(weekly, 'wday')].filter(Boolean).join(' · ') })),
    ];
    if (knownReset(rs.monthly)) {
      const monthly = S.nextReset(rs.monthly.rule, now);
      items.push(h('li', { class: 'reset', 'data-reset': 'monthly' },
        h('span', { class: 'label' }, rs.monthly.name, ' ', predictedBadge(rs.monthly)),
        h('span', { class: 'value', 'data-until': monthly, 'data-prefix': 'in ' }, 'in ' + S.duration(monthly - now)),
        h('span', { class: 'sub', text: [at(monthly, 'full'), utcToo(monthly, 'wday')].filter(Boolean).join(' · ') })));
    }
    if (nextItem) {
      const e = nextItem.event;
      items.push(h('li', { class: 'next', 'data-cat': e.category },
        h('span', { class: 'label', text: prefs.starred.includes(e.id) ? 'Next starred event' : 'Next event' }),
        h('span', { class: 'value next-name' }, nameOf(nextItem), ' ', predictedBadge(statusFor(e))),
        h('span', { class: 'sub' }, h('span', { 'data-until': nextItem.start, 'data-prefix': 'in ' }, 'in ' + S.duration(nextItem.start - now)), ` · ${at(nextItem.start, 'full')}`)));
    } else {
      items.push(h('li', { class: 'next' }, h('span', { class: 'label', text: 'Next event' }), h('span', { class: 'sub', text: 'Nothing you follow is scheduled yet.' })));
    }
    return items;
  }

  /**
   * The next event to mention at the top: the soonest starred one if any is coming, else the soonest.
   * Something that repeats every hour or so is only picked when it is starred.
   */
  function nextImportant(list, now) {
    // The top counts down, so what is known only by date is never its event.
    const next = S.nextOf(list, region(), now, HORIZON_MS).filter((i) => !i.days);
    return next.find((i) => prefs.starred.includes(i.event.id)) || next.find((i) => !isFrequent(i.event)) || null;
  }

  function regionLine() {
    const r = REGION.get(region()), rs = resets();
    const utcRule = (rule) => (rule.zone === 'UTC' ? `${rule.time} UTC` : `${rule.time} ${rule.zone}`);
    if (!knownReset(rs.daily) && knownReset(rs.weekly)) {
      const w = rs.weekly;
      return [h('strong', { text: r.name }), ` · ${r.realms}. Weekly reset ${S.WEEKDAYS[w.rule.weekday]} ${utcRule(w.rule)}${w.status === 'predicted' ? ` (Predicted). ${w.basis}` : '.'} The daily reset time of ${DATA.meta.game} is not published.`];
    }
    if (!knownReset(rs.daily) || !knownReset(rs.weekly)) {
      return [h('strong', { text: r.name }), ` · ${r.realms}. The daily and weekly reset times of ${DATA.meta.game} are not published, so this page does not count down to them.`];
    }
    return [h('strong', { text: r.name }), ` · ${r.realms}. Daily reset ${utcRule(rs.daily.rule)}, weekly reset ${S.WEEKDAYS[rs.weekly.rule.weekday]} ${utcRule(rs.weekly.rule)}, the same all year, so local clocks move an hour when daylight saving changes.`];
  }

  // ---- Happening now (cards) ----

  function card(item, now) {
    const e = item.event, key = `now:${e.id}`;
    return h('article', { class: 'event', 'data-cat': e.category, 'data-id': e.id },
      h('div', { class: 'event-head' }, star(e, key), h('h3', {}, nameButton(item, key)), h('span', { class: 'pill', text: 'Scheduled now' })),
      h('div', { class: 'badges' }, badges(e)),
      h('p', { class: 'where', text: whereOf(e) }),
      h('p', { class: 'countdown' },
        item.days ? h('span', { class: 'big', text: `Until ${dayTo(item)}` })
          : h('span', { class: 'big', 'data-until': item.end, 'data-prefix': 'Ends in ' }, 'Ends in ' + S.duration(item.end - now)),
        h('span', { class: 'since' }, item.days ? ` · ${NO_HOUR}` : ` · ${span(item.start, item.end)}`)),
      item.days ? h('p', { class: 'note', text: `Started ${dayFrom(item)}. The hour it changes is not published and has not been seen, so there is no countdown.` }) : h('p', { class: 'note' }, `Started ${at(item.start, 'full')}, ends ${at(item.end, 'full')}`, utcToo(item.start, 'full') ? ` (${utcToo(item.start, 'full')} to ${utcToo(item.end, 'full')})` : '', '.'),
      e.note ? h('p', { class: 'note', text: e.note }) : null,
      sourceLine(e),
      actions(e, key));
  }

  // ---- Coming up (rows) ----

  function row(item, now) {
    const e = item.event, key = `next:${e.id}:${item.start}`;
    const long = item.end - item.start >= S.DAY;
    return h('li', { class: 'row', 'data-cat': e.category, 'data-id': e.id, 'data-start': item.start },
      h('div', { class: 'when' },
        h('span', { class: 't', text: item.days ? 'Hour not known' : at(item.start, 'time') }),
        item.days ? null : utcToo(item.start, 'time') ? h('span', { class: 'utc', text: utcToo(item.start, 'time') }) : null,
        item.days ? h('span', { class: 'in', text: dayFrom(item) }) : h('span', { class: 'in', 'data-until': item.start, 'data-prefix': 'in ' }, 'in ' + S.duration(item.start - now))),
      h('div', { class: 'what' },
        h('div', { class: 'line1' }, star(e, key), nameButton(item, key), badges(e)),
        h('div', { class: 'line2', text: [e.zone, item.moment ? 'from then on' : item.days ? `runs ${daySpan(item)}` : long ? `runs ${span(item.start, item.end)}` : `${Math.round((item.end - item.start) / S.MIN)} min`, repeatText(e)].filter(Boolean).join(' · ') }),
        e.note ? h('p', { class: 'note', text: e.note }) : null),
      actions(e, key));
  }

  function rowsWithDays(items, now) {
    const out = [], z = formats().zone;
    let lastDay = S.dayKey(now, z);
    // What is known only by date stands first under that date, read as a date and not as an instant.
    const when = (it) => { if (!it.days) return it.start; const [y, mo, d] = it.days.from.split('-').map(Number); return Math.max(S.wallToUtc(z, y, mo, d, 0, 0), S.dayRange(now, z)[0]); };
    for (const it of items.slice().sort((a, b) => when(a) - when(b))) {
      const day = S.dayKey(when(it), z);
      if (day !== lastDay) { out.push(h('li', { class: 'day-sep', text: S.dayLabel(when(it), now, z) })); lastDay = day; }
      out.push(row(it, now));
    }
    return out;
  }

  /** Something that repeats every hour or so lists only its next few starts, so it cannot flood the list. */
  const REPEAT_ROWS = 3;
  function capRepeats(items) {
    const count = new Map();
    return items.filter((i) => {
      if (!isFrequent(i.event)) return true;
      const n = (count.get(i.event.id) || 0) + 1;
      count.set(i.event.id, n);
      return n <= REPEAT_ROWS;
    });
  }

  const aheadText = (hours) => ({ 1: 'hour', 2: '2 hours', 4: '4 hours', 8: '8 hours', 24: '24 hours', 72: '3 days', 168: '7 days' }[hours]);

  // ---- Weekly overview: this reset week and the next ----

  function weekColumn(title, from, to, list, now, range, kinds) {
    const items = [];
    for (const e of list) {
      const s = S.scheduleFor(e, region());
      if (!s) continue;
      const found = S.windows(s, from, to).filter((w) => inScope(w, range));
      // Something that repeats every hour or so gets one line for the week, not one per start. Its details
      // open at the slot on now or next (`at`), not at the week's first slot, which may be days past.
      if (isFrequent(e)) {
        if (found.length) items.push({ event: e, start: found[0].start, end: found[found.length - 1].end, repeats: true, at: (found.find((w) => w.end > now) || found[found.length - 1]).start });
        continue;
      }
      for (const w of found) items.push({ event: e, start: w.start, end: w.end, name: w.name, moment: w.moment, days: w.days });
    }
    // What runs all week first, then by start, name and id; the lines of hourly events last (js/schedule.js).
    const li = S.weekOrder(items, from, to).map((i) => {
      const st = statusFor(i.event);
      if (st.status === 'predicted') kinds.add(st.part === 'time' ? 'time' : 'all');
      // Dates on every instant: "Wed 5:00 AM to Wed 4:00 AM" once read as an hour backwards, not a week.
      const when = i.repeats ? `${repeatText(i.event)}${i.end < to ? `, until ${at(i.end, 'full')}` : ''}`
        : i.days ? `${daySpan(i)}, ${NO_HOUR}` : S.weekSpanText(i, from, to, formats().zone, at);
      // "On now" only in the week that holds now: next week's column lists what carries on into it, not what is on.
      const live = !i.repeats && i.start <= now && now < i.end && from <= now && now < to;
      return h('li', { 'data-cat': i.event.category, 'data-id': i.event.id },
        nameButton(i, `week:${i.event.id}:${i.start}`),
        predictedBadge(st),
        h('span', { class: 'span', text: when + (live ? ' · on now' : '') }));
    });
    const note = gapNote(to);
    if (!li.length) li.push(h('li', { class: 'none', text: note ? 'Nothing known yet.' : narrowed() ? 'Nothing that matches is scheduled.' : 'Nothing you follow is scheduled.' }));
    return h('div', { class: 'week-col' },
      h('h3', {}, title, ' ', h('span', { class: 'dates', text: `${at(from, 'wdate')} to ${at(to, 'wdate')}` })),
      h('ul', { class: 'week-list' }, li), note);
  }

  function weekGrid(list, now, range) {
    // Without a published weekly reset the overview shows calendar weeks: Monday to Monday in the reader's time.
    const rule = weekRule();
    const start = S.previousReset(rule, now), next = S.nextReset(rule, now), after = S.nextReset(rule, next);
    const [a, b] = knownReset(resets().weekly) ? ['This reset week', 'Next reset week'] : ['This week', 'Next week'];
    const kinds = new Set(); // which Predicted labels the two columns show: 'time', 'all'
    return { columns: [weekColumn(a, start, next, list, now, range, kinds), weekColumn(b, next, after, list, now, range, kinds)], kinds };
  }

  /** What the labels in the overview mean, one short line, and only the labels that are in it. Nothing when there are none. */
  function weekLegend(kinds) {
    const item = (label, means) => h('span', { class: 'legend-item' }, h('span', { class: 'badge predicted', text: label }), ` ${means}`);
    return [
      kinds.has('time') ? item('Predicted time', 'means the dates are confirmed, the start time is not.') : null,
      kinds.has('all') ? item('Predicted', 'means it follows a pattern Blizzard has not published yet.') : null,
    ].filter(Boolean);
  }

  // ---- Event calendar: an agenda by month ----

  function calendarMonths(list, now, range) {
    const z = formats().zone;
    const until = COVERS_UNTIL;
    const items = [];
    for (const e of list) {
      const s = S.scheduleFor(e, region());
      if (!s) continue;
      // Something that repeats every hour or so would flood the agenda; it lives in Coming up.
      if (isFrequent(e)) continue;
      for (const w of S.windows(s, now, until)) if (inScope(w, range)) items.push({ event: e, start: w.start, end: w.end, name: w.name, days: w.days });
    }
    items.sort((a, b) => a.start - b.start || a.event.name.localeCompare(b.event.name));
    // Every month from this one to the end of the data (or of Today or This week), so a month with nothing known still shows.
    const months = [];
    for (let w = S.wallClock(z, now), y = w.y, mo = w.mo; ; mo === 12 ? (y++, mo = 1) : mo++) {
      const start = S.wallToUtc(z, y, mo, 1, 0, 0), end = S.wallToUtc(z, mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, 1, 0, 0);
      if (start > until || (range && start >= range[1])) break;
      months.push({ key: `${y}-${String(mo).padStart(2, '0')}`, label: at(Math.max(start, now), 'month'), end, items: [] });
    }
    for (const i of items) {
      const today = S.dayKey(now, z), k = (i.days ? (i.days.from > today ? i.days.from : today) : S.dayKey(Math.max(i.start, now), z)).slice(0, 7);
      const m = months.find((x) => x.key === k);
      if (m) m.items.push(i);
    }
    return months.map((m) => h('div', { class: 'month' },
      h('h3', { text: m.label }),
      gapNote(Math.min(m.end, DATA_END)),
      m.items.length ? null : h('p', { class: 'month-none', text: gaps(Math.min(m.end, DATA_END)).length ? 'Nothing else known yet.' : narrowed() ? 'Nothing that matches this month.' : 'Nothing you follow this month.' }),
      m.items.length ? h('ol', { class: 'agenda' }, m.items.map((i) => {
        const live = i.start <= now && now < i.end;
        return h('li', { class: live ? 'is-now' : null, 'data-cat': i.event.category, 'data-id': i.event.id },
          h('span', { class: 'dates', text: i.days ? `${shortDay(i.days.from)} - ${shortDay(i.days.to)}` : span(i.start, i.end) }),
          h('span', { class: 'what' },
            nameButton(i, `cal:${i.event.id}:${i.start}`), badges(i.event),
            h('span', { class: 'sub', text: i.days ? `${live ? `on now, until ${dayTo(i)}` : `starts ${dayFrom(i)}`}, ${NO_HOUR}` : live ? `on now, ends ${at(i.end, 'full')}` : `starts ${at(i.start, 'full')}` })));
      })) : null));
  }

  // ---- Render: a full rebuild only when what is listed changes; countdown text every second ----

  let lastKey = '';
  function structureKey(now, list, nowItems, nextItems, nextItem) {
    const rs = resets();
    return [region(), prefs.filter, prefs.categories.join(), prefs.starred.join(), prefs.hidden.join(), prefs.aheadHours, prefs.compact, prefs.timeMode, query, quick.scope, quick.holidays,
      formats().local, S.dayKey(now, formats().zone),
      nowItems.map((i) => i.event.id + i.start).join(), nextItems.map((i) => i.event.id + i.start).join(),
      nextItem ? nextItem.event.id + nextItem.start : '', list.length,
      Object.values(rs).filter(knownReset).map((r) => S.nextReset(r.rule, now)).join()].join('|');
  }

  function render(force) {
    const now = nowMs(), list = shown(), range = scopeRange(now);
    // Soonest to end first, but something that repeats every hour or so after the rest, as in the week:
    // a Curse Surge is always on, and would otherwise always sit on top.
    const nowItems = S.happening(list, region(), now).sort((a, b) => Number(isFrequent(a.event)) - Number(isFrequent(b.event)));
    const nextItems = capRepeats(S.upcoming(list, region(), now, prefs.aheadHours * S.HOUR).filter((i) => inScope(i, range)));
    const nextItem = nextImportant(list, now);
    const key = structureKey(now, list, nowItems, nextItems, nextItem);
    if (force || key !== lastKey) {
      lastKey = key;
      const focusKey = document.activeElement && document.activeElement.getAttribute('data-fkey');
      $('summary').replaceChildren(...summaryItems(now, nextItem));
      $('region-line').replaceChildren(...regionLine());
      $('now-list').replaceChildren(...nowItems.map((i) => card(i, now)));
      const nowGap = showGap('now-gap', now + 1);
      $('now-empty').hidden = nowItems.length > 0;
      $('now-empty').textContent = nowGap ? 'Nothing known is in its scheduled window right now.' : 'Nothing you follow is in its scheduled window right now.';
      const starred = new Set(prefs.starred);
      const top = prefs.filter === 'starred' ? [] : nextItems.filter((i) => starred.has(i.event.id));
      const rest = prefs.filter === 'starred' ? nextItems : nextItems.filter((i) => !starred.has(i.event.id));
      const rows = [];
      if (top.length) rows.push(h('li', { class: 'group', text: 'Starred' }), ...rowsWithDays(top, now), h('li', { class: 'group', text: 'Everything else' }));
      rows.push(...rowsWithDays(rest, now));
      $('next-list').replaceChildren(...rows);
      const empty = $('next-empty');
      empty.hidden = nextItems.length > 0;
      const nextGap = showGap('next-gap', now + prefs.aheadHours * S.HOUR);
      if (!nextItems.length) {
        empty.textContent = quick.scope ? `Nothing that matches starts ${now + prefs.aheadHours * S.HOUR >= range[1] ? `later ${quick.scope === 'today' ? 'today' : 'this week'}` : `in the next ${aheadText(prefs.aheadHours)}`}.`
          : `Nothing ${nextGap ? 'known' : 'you follow'} starts in the next ${aheadText(prefs.aheadHours)}.`
            + (nextItem ? ` Next: ${nameOf(nextItem)}, ${at(nextItem.start, 'full')}.` : '');
      }
      $('coming-hint').textContent = `next ${aheadText(prefs.aheadHours)}${quick.scope ? `, ${quick.scope === 'today' ? 'today' : 'this week'} only` : ''}, ${zoneName() === 'UTC' ? 'in UTC' : `your time (${zoneName()})`}`;
      const qs = quickStatus();
      if ($('quick-status').textContent !== qs) $('quick-status').textContent = qs; // a new day or week moves Today and This week
      const week = weekGrid(list, now, range), legend = weekLegend(week.kinds);
      $('week-grid').replaceChildren(...week.columns);
      $('week-legend').replaceChildren(...legend);
      $('week-legend').hidden = !legend.length;
      $('week-hint').textContent = knownReset(resets().weekly) ? `${REGION.get(region()).name} reset weeks` : 'calendar weeks, Monday to Monday in your time (the weekly reset is not published)';
      const months = calendarMonths(list, now, range);
      const anyItem = months.some((m) => m.querySelector('.agenda'));
      $('calendar').replaceChildren(...(anyItem || gaps(COVERS_UNTIL).length ? months : [h('p', { class: 'empty', text: query ? 'Nothing on the calendar matches your search.' : narrowed() ? 'Nothing on the calendar matches your filters.' : 'Nothing you follow is on the calendar.' })]),
        h('p', { class: 'gap', text: `Nothing after ${isoDay(DATA.meta.coversUntil)} is in the data yet.` }));
      $('calendar-hint').textContent = `through ${isoDay(DATA.meta.coversUntil)}`;
      renderChecklist(false); // rebuilt only when its region, periods or display changed
      if (focusKey) { const el = document.querySelector(`[data-fkey="${CSS.escape(focusKey)}"]`); if (el) el.focus(); }
    }
    $('clock-now').textContent = at(now, 'clock');
    if (prefs.timeMode === 'both') $('clock-sub').textContent = `${formats().utc.clock.format(now)} UTC`;
    for (const el of document.querySelectorAll('[data-until]')) {
      const t = el.getAttribute('data-prefix') + S.duration(Number(el.getAttribute('data-until')) - now);
      if (el.textContent !== t) el.textContent = t;
    }
  }

  // ---- Controls ----

  /**
   * Shows another edition: the choice is saved, the address says it (Retail, the default, needs no
   * "#"), and the page reloads, so nothing from this edition's data, timers or dialogs carries over.
   */
  function switchEdition(id) {
    if (id === EDITION || !EDITIONS.some((e) => e.id === id)) return;
    Store.write(storage, 'edition', id);
    const hash = id === EDITIONS[0].id ? '' : `#${id}`;
    try { history.replaceState(null, '', location.pathname + location.search + hash); } catch (e) { location.hash = hash; }
    location.reload();
  }
  // A link opened in this tab (typed, or clicked): another edition's needs that edition's page, so it reloads,
  // once; a share link to this edition opens its event here, with no reload. Anything else changes nothing.
  window.addEventListener('hashchange', () => {
    if (Store.pickEdition(location.hash, EDITION, EDITION_IDS) !== EDITION) { location.reload(); return; }
    applyLink(true);
  });

  function syncControls() {
    for (const b of document.querySelectorAll('[data-region]')) b.setAttribute('aria-pressed', String(b.getAttribute('data-region') === region()));
    for (const b of document.querySelectorAll('[data-edition]')) b.setAttribute('aria-pressed', String(b.getAttribute('data-edition') === EDITION));
    for (const b of document.querySelectorAll('[data-quick]')) {
      const k = b.getAttribute('data-quick');
      b.setAttribute('aria-pressed', String(k === 'starred' ? prefs.filter === 'starred' : k === 'holidays' ? quick.holidays : quick.scope === k));
    }
    $('quick-status').textContent = quickStatus();
    $('category-chips').replaceChildren(...CATEGORIES.map((c) => h('button', {
      type: 'button', class: 'chip', 'data-cat': c.id, 'data-category': c.id, 'aria-pressed': String(prefs.categories.includes(c.id)), text: c.name,
    })));
    $('ahead').value = String(prefs.aheadHours);
    $('time-mode').value = prefs.timeMode;
    $('compact-btn').setAttribute('aria-pressed', String(prefs.compact));
    $('hidden-btn').textContent = `Hidden (${prefs.hidden.length})`;
    // What the folded filters (phones) are set to, so they need not be opened to be read.
    $('filters-summary').textContent = filtersSummary(true);
    searchStatus();
    renderRemindersUi(); // the button says whether reminders are on; the dialog counts the starred events
    document.body.classList.toggle('compact', prefs.compact);
    const label = { dark: 'Dark', light: 'Light', system: 'System' }[prefs.theme];
    $('theme-btn').textContent = label;
    $('theme-btn').setAttribute('aria-label', `Theme: ${label}. Change theme`);
    applyTheme();
  }

  const systemLight = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function applyTheme() {
    const t = prefs.theme === 'system' ? (systemLight && systemLight.matches ? 'light' : 'dark') : prefs.theme;
    document.documentElement.setAttribute('data-theme', t);
  }
  if (systemLight && systemLight.addEventListener) systemLight.addEventListener('change', applyTheme);

  /** The filters in one line: "Today · Starred · all categories · 7 days · Local". scope: false leaves out Today and This week. */
  function filtersSummary(scope) {
    const option = (id) => { const s = $(id); return s.options[s.selectedIndex] ? s.options[s.selectedIndex].textContent : ''; };
    return [
      query ? `search "${query}"` : null,
      scope && quick.scope ? { today: 'Today', week: 'This week' }[quick.scope] : null,
      prefs.filter === 'starred' ? 'Starred' : null,
      quick.holidays ? 'Holidays' : null,
      prefs.categories.length === CATEGORIES.length ? 'all categories' : `${prefs.categories.length} of ${CATEGORIES.length} categories`,
      option('ahead'), option('time-mode'), prefs.compact ? 'compact' : null, prefs.hidden.length ? `${prefs.hidden.length} hidden` : null,
    ].filter(Boolean).join(' · ');
  }

  function changed() { savePrefs(); syncControls(); render(true); }

  /** A quick filter's button: Starred is the saved filter; Today and This week (one at a time) and Holidays are not saved. */
  function toggleQuick(k) {
    if (k === 'starred') { prefs.filter = prefs.filter === 'starred' ? 'all' : 'starred'; changed(); return; }
    if (k === 'holidays') quick.holidays = !quick.holidays;
    else quick.scope = quick.scope === k ? null : k;
    syncControls();
    render(true);
  }

  /** What the quick filters keep, in words: "Only holidays this reset week (Tue, Nov 10 to Tue, Nov 17): 2 events." */
  function quickStatus() {
    if (!quick.scope && !quick.holidays) return '';
    const range = scopeRange(nowMs()), n = shown().length;
    const when = !range ? '' : quick.scope === 'today' ? ` today (${at(range[0], 'wdate')})`
      : ` ${knownReset(resets().weekly) ? 'this reset week' : 'this week'} (${at(range[0], 'wdate')} to ${at(range[1], 'wdate')})`;
    const off = quick.holidays && !prefs.categories.includes(HOLIDAY) ? ' Holidays is turned off in your categories; turn it on there to see them.' : '';
    return `Only ${quick.holidays ? 'holidays' : 'what is on'}${when}: ${n} ${n === 1 ? 'event' : 'events'}.${off}`;
  }
  const toggleIn = (arr, id) => (arr.includes(id) ? arr.filter((x) => x !== id) : arr.concat(id));

  let toastTimer = 0;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 4000);
  }

  // Share passes the configured address when there is one, else this page's own address.
  async function share() {
    const url = CONFIG.shareUrl || location.href.split('#')[0];
    const data = { title: 'WoW Tracker', text: 'World of Warcraft resets and events in your local time', url };
    if (navigator.share && (!navigator.canShare || navigator.canShare(data))) {
      try { await navigator.share(data); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch (e) { toast(`Copy this link: ${url}`); }
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest('button');
    if (!t) return;
    const a = (name) => t.getAttribute(name);
    if (a('data-details')) openDetails(a('data-details'), Number(a('data-start')), t);
    else if (a('data-ics')) addOneToCalendar(a('data-ics'), Number(a('data-start')));
    else if (t.id === 'export-btn') { renderExport(); $('export-dialog').showModal(); }
    else if (t.id === 'export-go') exportNow();
    else if (t.id === 'subscribe-btn') { renderSubscribe(); $('subscribe-dialog').showModal(); }
    else if (t.id === 'subscribe-copy') copySubscribeAddress();
    else if (t.id === 'reminders-btn') { renderRemindersUi(); $('reminders-dialog').showModal(); }
    else if (a('data-dismiss')) dismissReminders([a('data-dismiss')]);
    else if (t.id === 'reminders-clear') dismissReminders(tray.map((x) => x.key));
    else if (t.id === 'reminders-expand') { trayOpen = !trayOpen; renderTray(); }
    else if (t.id === 'cl-toggle') { prefs.checklistOpen = !prefs.checklistOpen; if (!prefs.checklistOpen) clEditing = false; savePrefs(); renderChecklist(true); }
    else if (t.id === 'cl-edit') { clEditing = !clEditing; clSay(''); renderChecklist(true); }
    else if (t.id === 'cl-add') addTask();
    else if (a('data-delete')) deleteTask(a('data-delete'));
    else if (t.id === 'cl-suggest') { renderSuggest(); $('suggest-dialog').showModal(); }
    else if (t.id === 'suggest-add') addSuggested();
    else if (t.id === 'cl-backup' || t.id === 'backup-btn') { renderBackup(); $('backup-dialog').showModal(); }
    else if (t.id === 'backup-copy') copyBackup();
    else if (t.id === 'backup-download') downloadBackup();
    else if (t.id === 'backup-check') checkBackup($('backup-in').value);
    else if (t.id === 'backup-apply') applyBackup();
    else if (t.id === 'backup-cancel') cancelBackup();
    else if (a('data-star') && t.closest('#details')) {
      prefs.starred = toggleIn(prefs.starred, a('data-star')); changed(); renderDetails();
      const again = document.querySelector(`#details [data-star="${CSS.escape(a('data-star'))}"]`);
      if (again) again.focus();
    } else if (t.id === 'details-link') copyEventLink();
    else if (t.id === 'link-back' || t.id === 'link-keep' || t.id === 'link-dismiss') linkChoice(t.id);
    // Choosing a region saves it, as always; a link's region for this visit ends there. (The link itself left the address when its details closed.)
    else if (a('data-region')) { prefs.region = a('data-region'); visitRegion = null; renderLinkNotice(); changed(); }
    else if (a('data-edition')) switchEdition(a('data-edition'));
    else if (a('data-quick')) toggleQuick(a('data-quick'));
    else if (a('data-category')) { prefs.categories = toggleIn(prefs.categories, a('data-category')); changed(); }
    else if (a('data-star')) { prefs.starred = toggleIn(prefs.starred, a('data-star')); changed(); }
    else if (a('data-hide')) {
      const e = BY_ID.get(a('data-hide'));
      prefs.hidden = toggleIn(prefs.hidden, e.id); changed();
      toast(`${e.name} is hidden. Show it again from Hidden.`);
      if ($('details').open) $('details').close();
      $('coming-title').focus();
    } else if (a('data-unhide')) {
      const inDetails = Boolean(t.closest('#details'));
      prefs.hidden = prefs.hidden.filter((x) => x !== a('data-unhide')); changed(); renderHidden();
      // From the details of a hidden event (a link can open one): they stay open, now with Hide.
      if (inDetails) { renderDetails(); const again = document.querySelector('#details [data-hide]'); if (again) again.focus(); }
    }
    else if (t.id === 'unhide-all') { prefs.hidden = []; changed(); renderHidden(); }
    else if (t.id === 'compact-btn') { prefs.compact = !prefs.compact; changed(); }
    else if (t.id === 'theme-btn') { prefs.theme = { dark: 'light', light: 'system', system: 'dark' }[prefs.theme]; changed(); }
    else if (t.id === 'about-btn') $('about').showModal();
    else if (t.id === 'hidden-btn') { renderHidden(); $('hidden-dialog').showModal(); }
    else if (t.id === 'filters-toggle') {
      const open = !$('filters').classList.contains('is-open');
      $('filters').classList.toggle('is-open', open);
      t.setAttribute('aria-expanded', String(open));
      $('filters-act').textContent = open ? 'Hide' : 'Show';
    } else if (t.id === 'news-toggle') { prefs.newsCollapsed = !prefs.newsCollapsed; savePrefs(); renderNews(); if (!prefs.newsCollapsed) loadNews(); }
    else if (t.id === 'news-all') { prefs.newsAll = !prefs.newsAll; savePrefs(); renderNews(); }
    else if (t.id === 'news-shop') { prefs.newsShop = !prefs.newsShop; savePrefs(); renderNews(); }
    else if (t.id === 'share-btn') share();
    else if (a('data-close') !== null) t.closest('dialog').close();
  });

  // Search: lists narrow as you type (briefly debounced); Escape or Clear empties it.
  function searchStatus() {
    const el = $('search-status');
    $('search-clear').hidden = !query;
    if (!query) { el.textContent = ''; return; }
    const n = shown().length;
    const elsewhere = EVENTS.filter(found).length - n;
    el.textContent = (n ? `${n} ${n === 1 ? 'event matches' : 'events match'}.` : `No event you follow matches "${query}".`)
      + (elsewhere > 0 ? ` ${elsewhere} more ${elsewhere === 1 ? 'is' : 'are'} hidden, not starred, ${quick.scope || quick.holidays ? 'outside your quick filters, ' : ''}or in a category you turned off.` : '');
  }
  function setQuery(text) {
    const next = String(text || '').trim().slice(0, 60);
    if (next === query) return;
    query = next;
    syncControls();
    render(true);
  }
  let searchTimer = 0;
  $('search').addEventListener('input', (ev) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => setQuery(ev.target.value), 120); });
  $('search').addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && ev.target.value) { ev.preventDefault(); ev.target.value = ''; setQuery(''); } });
  $('search-clear').addEventListener('click', () => { $('search').value = ''; setQuery(''); $('search').focus(); });

  $('ahead').addEventListener('change', (ev) => { prefs.aheadHours = Number(ev.target.value); changed(); });
  $('time-mode').addEventListener('change', (ev) => { prefs.timeMode = ev.target.value; changed(); });
  $('export-dialog').addEventListener('change', renderExport); // the range and the predicted choice
  for (const d of document.querySelectorAll('dialog')) {
    // A click on the backdrop closes it. A drag that starts inside (selecting the backup text) and ends
    // outside also reaches the dialog as a click, so it closes only when the press was on the backdrop too.
    let pressedOutside = false;
    d.addEventListener('pointerdown', (ev) => { pressedOutside = ev.target === d; });
    d.addEventListener('click', (ev) => { if (ev.target === d && pressedOutside) d.close(); });
  }
  // Another tab of this page changed the settings: follow it.
  window.addEventListener('storage', (ev) => {
    if (ev.key === Store.PREFIX + 'reminders') { rem = Rem.sanitize(Store.read(storage, 'reminders')); renderRemindersUi(); syncControls(); return; }
    if (ev.key === Store.PREFIX + LEADS_KEY) { leads = Rem.sanitizeLeads(Store.read(storage, LEADS_KEY), EVENT_IDS); renderUpcoming(); return; }
    if (ev.key === Store.PREFIX + CL_KEY) { checklist = CL.sanitize(Store.read(storage, CL_KEY)); clRev++; renderChecklist(true); return; }
    if (ev.key !== Store.PREFIX + 'prefs' && ev.key !== Store.PREFIX + PREFS_KEY) return;
    prefs = loadPrefs();
    if (visitRegion === prefs.region) visitRegion = null; // the other tab saved the region this link is showing
    renderLinkNotice();
    syncControls(); render(true); renderNews(); renderUpcoming();
    if (detailsOpen) redrawDetails(); // open details are in the region and the times the page now shows
    if (!prefs.newsCollapsed && !newsState.items.length) loadNews();
  });

  function renderHidden() {
    const items = prefs.hidden.map((id) => BY_ID.get(id)).filter(Boolean);
    $('hidden-list').replaceChildren(...items.map((e) => h('li', {},
      h('span', { text: `${e.name} (${CATEGORY.get(e.category).name})` }),
      h('button', { type: 'button', class: 'btn small', 'data-unhide': e.id, 'aria-label': `Show ${e.name} again`, text: 'Show' }))));
    $('hidden-empty').hidden = items.length > 0;
    $('unhide-all').hidden = items.length < 2;
  }

  // ---- Event details: one dialog, built only from what the dataset says ----

  const KIND = CE.KIND;
  const ORDINAL = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth' };

  /** "6 days 23 hours", "10 minutes": whole units only, as the data has them. */
  function lengthText(ms) {
    const m = Math.round(ms / S.MIN), d = Math.floor(m / 1440), hr = Math.floor((m % 1440) / 60), mi = m % 60;
    const part = (n, unit) => (n ? `${n} ${unit}${n === 1 ? '' : 's'}` : null);
    return [part(d, 'day'), part(hr, 'hour'), part(mi, 'minute')].filter(Boolean).join(' ') || '0 minutes';
  }

  /** How long one window lasts and how it repeats, read off the schedule itself. */
  function durationText(s, w) {
    if (!s) return null;
    if (s.type === 'every') {
      const len = lengthText(s.durationMin * S.MIN);
      return s.periodMin < 1440 ? `${len}, ${repeatTextFor(s)}` : `${len}, once every ${lengthText(s.periodMin * S.MIN)}`;
    }
    if (s.type === 'monthlyNth') return `${lengthText(s.durationMin * S.MIN)}, from the ${ORDINAL[s.n] || `${s.n}th`} ${S.WEEKDAYS[s.weekday]} of each month at ${s.time} (${s.zone})`;
    if (w && w.days) return `About ${lengthText(Date.parse(w.days.to) - Date.parse(w.days.from))}, from one change to the next`;
    return w ? (w.moment ? 'From then on. Blizzard has named no end.' : lengthText(w.end - w.start)) : null;
  }
  const repeatTextFor = (s) => (s.periodMin === 60 ? 'every hour' : s.periodMin % 60 === 0 ? `every ${s.periodMin / 60} hours` : `every ${s.periodMin} minutes`);

  /** A rotation in order from the window shown: "The Broodmother's Nest, The Looming Mutagenitor, ..., then again; a new one every 30 minutes". */
  function rotationText(e, s, w) {
    if (!s || !s.names) return null;
    const short = (n) => (n.startsWith(`${e.name}: `) ? n.slice(e.name.length + 2) : n);
    const list = s.names.list, from = Math.max(0, list.indexOf(w && w.name));
    const order = list.slice(from).concat(list.slice(0, from)).map(short);
    return `${order.join(', ')}, then again; the next one every ${lengthText(s.names.everyMin * S.MIN)}.`;
  }

  /** The window to describe: the one clicked if it still exists, else the current one, else the next. */
  function occurrence(s, at, now) {
    if (!s) return null;
    if (Number.isFinite(at)) { const w = S.windows(s, at, at + 1).find((x) => x.start === at); if (w) return w; }
    return S.currentWindow(s, now) || S.windows(s, now + 1, now + HORIZON_MS).find((x) => x.start > now) || null;
  }

  /**
   * The same occurrence in the other region: its window that starts closest to w, within a day and a half
   * (the regions' starts differ by hours, never by a week), else none. Without w: its current or next one.
   */
  function counterpart(os, w, now) {
    if (!os) return null;
    if (!w) return occurrence(os, NaN, now);
    return S.windows(os, w.start - 1.5 * S.DAY, w.start + 1.5 * S.DAY)
      .reduce((best, x) => (!best || Math.abs(x.start - w.start) < Math.abs(best.start - w.start) ? x : best), null);
  }

  function whenLine(w, now) {
    if (!w) return null;
    const live = w.start <= now && now < w.end;
    const utc = (ms) => utcToo(ms, 'full');
    // Dates only: no countdown, because nobody has published or seen the hour.
    if (w.days) return [live ? [h('strong', { text: 'On now' }), ', until '] : w.start > now ? 'Starts ' : 'Until ', live || w.start <= now ? dayTo(w) : `${dayFrom(w)}, until ${dayTo(w)}`, `. The hour is not known.`].flat();
    if (w.moment && w.start <= now) return [h('strong', { text: 'Live' }), ' since ', at(w.start, 'full'), utc(w.start) ? ` (${utc(w.start)})` : ''];
    return live
      ? [h('strong', { text: 'On now' }), ', ends ', at(w.end, 'full'), utc(w.end) ? ` (${utc(w.end)})` : '', ' · ', h('span', { 'data-until': w.end, 'data-prefix': 'ends in ' }, 'ends in ' + S.duration(w.end - now))]
      : w.start > now
        ? ['Starts ', at(w.start, 'full'), utc(w.start) ? ` (${utc(w.start)})` : '', w.moment ? '' : `, ends ${at(w.end, 'full')}`, ' · ', h('span', { 'data-until': w.start, 'data-prefix': 'in ' }, 'in ' + S.duration(w.start - now))]
        : ['Ended ', at(w.end, 'full')];
  }

  function confidence(e, st) {
    if (st.status === 'predicted' && st.part === 'time') return [h('strong', { text: 'Predicted time. ' }), 'The dates are confirmed; the start time in this region is not. ', st.basis || ''];
    if (st.status === 'predicted') return [h('strong', { text: 'Predicted. ' }), st.basis || e.basis || 'A pattern Blizzard has not published.'];
    const kinds = [...new Set(e.sources.map((s) => KIND[s.kind] || s.kind))];
    return [h('strong', { text: 'Confirmed. ' }), `From ${kinds.join(' and ')}.`];
  }

  /** How far this event's schedule is known in the chosen region, with dates in the reader's own words. */
  const coverage = (e) => CE.coverageText(CATEGORY.get(e.category), region(), { day: isoDay, moment: (ms) => at(ms, 'full') }) || null;

  let detailsOpen = null; // { id, at, trigger }
  let detailsNext = Infinity, detailsZone = ''; // when time next changes the open details, and the zone their times are written in

  /** What the details say now, as new elements not yet on the page. Also notes the occurrence shown and when time next changes it. */
  function detailsParts() {
    if (!detailsOpen) return null;
    const e = BY_ID.get(detailsOpen.id);
    if (!e) return null;
    const now = nowMs(), r = region(), s = S.scheduleFor(e, r), st = statusFor(e), key = `details:${e.id}`;
    const w = occurrence(s, detailsOpen.at, now);
    const later = s && w ? S.windows(s, w.end, now + HORIZON_MS).filter((x) => x.start >= w.end && x.start > w.start).slice(0, 3) : [];
    const other = DATA.regions.find((x) => x.id !== r);
    const os = other && S.scheduleFor(e, other.id), ow = counterpart(os, w, now);
    const row = (label, ...value) => (value.flat().filter((v) => v !== null && v !== '').length ? [h('dt', { text: label }), h('dd', {}, ...value.flat())] : []);
    const name = w && w.name ? w.name : e.name, isHidden = prefs.hidden.includes(e.id);
    detailsOpen.shown = w && !w.days ? w.start : null; // the occurrence on screen, for Copy link
    // The details stay with the occurrence they opened on: when it ends they say so, they do not move on to another.
    if (w) detailsOpen.at = w.start;
    detailsNext = S.nextBoundary([w, ow], now); detailsZone = upcomingZone();
    const notes = [detailsOpen.note, isHidden ? 'You have hidden this event, so it is not in your lists.' : null].filter(Boolean);
    const nodes = [ // replaceChildren would write a null out as the text "null"
      h('h2', { id: 'details-title' }, name),
      h('div', { class: 'badges' }, badges(e)),
      notes.length ? h('p', { class: 'details-note', text: notes.join(' ') }) : null,
      h('dl', { class: 'details-list' },
        row('When', whenLine(w, now) || CE.endedFor(e, r, now) || (s ? 'Nothing more of it is in the data for this region.' : 'It does not run in this region.')),
        row('How long', durationText(s, w)),
        row('Region', REGION.get(r).name, ` (${REGION.get(r).realms})`),
        // A rotation is at another place in the other region at the same time: name it.
        ow && other ? row(other.name, ow.name && ow.name !== name ? `${ow.name.startsWith(`${e.name}: `) ? ow.name.slice(e.name.length + 2) : ow.name}: ` : '',
          ow.days ? `${ow.start > now ? 'Starts' : 'On now, since'} ${dayFrom(ow)}, hour not known` : ow.start > now ? `Starts ${at(ow.start, 'full')}` : ow.moment ? `Live since ${at(ow.start, 'full')}` : ow.end > now ? `On now, ends ${at(ow.end, 'full')}` : `Ended ${at(ow.end, 'full')}`,
          os.status === 'predicted' ? (os.part === 'time' ? ' (Predicted time)' : ' (Predicted)') : e.status === 'predicted' ? ' (Predicted)' : '') : [],
        row('Where', e.live && !e.zone ? null : whereOf(e)),
        row('Repeats', e.repeats || null),
        row('In turn', rotationText(e, s, w)),
        row('About', e.note || null),
        row('Later', later.length ? h('ul', { class: 'details-later' }, later.map((x) => h('li', {}, x.name && x.name !== name ? `${x.name}: ` : '',
          x.days ? daySpan(x) : x.end - x.start < S.DAY ? at(x.start, 'full') : [span(x.start, x.end), ` (starts ${at(x.start, 'full')})`]))) : null),
        row('How sure', confidence(e, st)),
        row('Data', e.live || CE.endedFor(e, r, now) ? null : coverage(e)),
        row('Sources', h('ul', { class: 'details-sources' }, e.sources.map((src) => h('li', {},
          h('a', { href: src.url, target: '_blank', rel: 'noopener noreferrer' }, src.publisher, h('span', { class: 'sr-only', text: ' (opens a new tab)' })),
          ` · ${KIND[src.kind] || src.kind}`))), h('span', { class: 'details-checked', text: `Checked ${isoDay(e.lastVerified)}.` }))),
      h('div', { class: 'details-actions' }, star(e, key), h('span', { class: 'star-label', text: prefs.starred.includes(e.id) ? 'Starred' : 'Star' }),
        w ? h('button', { type: 'button', class: 'btn small', 'data-ics': e.id, 'data-start': w.start, 'aria-label': `Add ${name} on ${startText(w)} to your calendar (downloads a calendar file)`, text: 'Add to calendar' }) : null,
        h('button', { type: 'button', class: 'btn small', id: 'details-link', 'aria-label': `Copy a link to ${name}${w && !w.days ? ` on ${at(w.start, 'full')}` : ''}`, text: 'Copy link' }),
        e.link ? h('a', { class: 'btn small', href: e.link.url, target: '_blank', rel: 'noopener noreferrer', text: e.link.label }, h('span', { class: 'sr-only', text: ' (opens a new tab)' })) : null,
        isHidden ? h('button', { type: 'button', class: 'btn small', 'data-unhide': e.id, 'aria-label': `Show ${e.name} again`, text: 'Show again' })
          : h('button', { type: 'button', class: 'btn small', 'data-hide': e.id, 'data-fkey': `${key}:hide`, 'aria-label': `Hide ${e.name}`, text: 'Hide' })),
      // What Copy link did, and the link itself to copy by hand where the browser refuses the clipboard.
      h('p', { class: 'details-status', id: 'details-status', role: 'status' }),
      h('input', { type: 'text', class: 'details-link-field', id: 'details-link-field', readonly: true, hidden: true, spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Link to this event' })].filter(Boolean);
    return { e, name, nodes, phase: w && w.days ? 'dated' : S.phase(w, now) }; // what has no hour is never announced as starting or ending
  }

  function renderDetails() {
    const p = detailsParts();
    if (!p) return;
    detailsOpen.phase = p.phase;
    $('details').setAttribute('data-cat', p.e.category); // the category color, as on the cards
    $('details-body').replaceChildren(...p.nodes);
  }

  /** Draws open details again in full, keeping the focus on the same control, or on Close if that control is gone. */
  function redrawDetails() {
    const body = $('details-body'), sign = (el) => el.id || el.getAttribute('data-fkey') || el.getAttribute('href') || el.textContent;
    const held = body.contains(document.activeElement) ? sign(document.activeElement) : null;
    renderDetails();
    if (held !== null) ([...body.querySelectorAll('a, button, input')].find((el) => sign(el) === held) || document.querySelector('#details [data-close]')).focus();
  }

  // An open details dialog follows the clock. Its countdown is written every second with the page's others; here,
  // only at the moments the occurrence (or the other region's) starts or ends, on a clock jump, or when the display
  // zone changes, the lines that then read differently are written again. Nothing else is touched: the buttons, the
  // links and the focus stay as they are. The start or the end is said once for a screen reader.
  const DETAILS_CELLS = '#details-title, .details-list > dt, .details-list > dd', DETAILS_LABELS = '.details-actions [aria-label]';
  function refreshDetails(now, force) {
    if (!detailsOpen || !(force || now >= detailsNext || upcomingZone() !== detailsZone)) return;
    const was = detailsOpen.phase, p = detailsParts();
    if (!p) return;
    const body = $('details-body'), fresh = h('div', {}, ...p.nodes);
    const pairs = (sel) => { const a = [...body.querySelectorAll(sel)], b = [...fresh.querySelectorAll(sel)]; return a.length === b.length ? a.map((el, i) => [el, b[i]]) : null; };
    const cells = pairs(DETAILS_CELLS), labels = pairs(DETAILS_LABELS);
    if (!cells || !labels) redrawDetails(); // a line came or went (the region was changed in another tab)
    else {
      for (const [old, neu] of cells) if (!old.isEqualNode(neu)) old.replaceChildren(...neu.childNodes);
      for (const [old, neu] of labels) if (old.getAttribute('aria-label') !== neu.getAttribute('aria-label')) old.setAttribute('aria-label', neu.getAttribute('aria-label'));
      detailsOpen.phase = p.phase;
    }
    if (p.phase !== was) $('details-say').textContent = p.phase === 'on' ? `${p.name} has started.` : p.phase === 'after' ? `${p.name} has ended.` : '';
  }

  /** note: a line for the top of the details, when a share link opened them and something about it needs saying. */
  function openDetails(id, atMs, trigger, note) {
    detailsOpen = { id, at: atMs, trigger, fkey: trigger && trigger.getAttribute('data-fkey'), note: note || '' };
    renderDetails();
    $('details-say').textContent = '';
    const d = $('details');
    if (!d.open) d.showModal();
  }
  $('details').addEventListener('close', () => {
    const t = detailsOpen && detailsOpen.trigger, fkey = detailsOpen && detailsOpen.fkey;
    detailsOpen = null;
    putAwayLink(); // a share link has done its work once its details are closed
    // Back to the name that opened it, or the same name after the lists were rebuilt.
    const back = t && t.isConnected ? t : fkey ? document.querySelector(`[data-fkey="${CSS.escape(fkey)}"]`) : null;
    if (back) back.focus();
  });

  // ---- Share links: "#<edition>/<event>/<region>/<start>" (js/share.js) opens one event's details ----

  // Reading a link changes nothing that is saved. Its edition was chosen when the page loaded (not saved, as with
  // "#forever"); its region is shown for this visit only; its event opens in the details. A link that cannot be
  // used says so in a line under the header and the page is the reader's own, as if there had been no link.
  const linkOf = () => Share.parse(location.hash, { editions: EDITION_IDS, regions: DATA.regions.map((r) => r.id) });
  let linkProblem = '';

  /** This page's address without a link's event. The edition stays in it when a plain address would show another one. */
  const plainAddress = () => location.pathname + location.search + (Store.pickEdition('', Store.read(storage, 'edition'), EDITION_IDS) === EDITION ? '' : `#${EDITION}`);
  /** Takes a used link out of the address, so a reload or a bookmark is the reader's own page. Nothing loads or navigates. */
  function putAwayLink() {
    if (!linkOf()) return;
    try { history.replaceState(null, '', plainAddress()); } catch (e) { /* an address that cannot be rewritten keeps the link */ }
  }

  function renderLinkNotice() {
    const el = $('link-notice'), parts = [];
    if (linkProblem) parts.push(h('span', { text: linkProblem }), h('button', { type: 'button', class: 'link-btn', id: 'link-dismiss', text: 'Dismiss' }));
    if (visitRegion) {
      const shown = REGION.get(visitRegion).name, saved = REGION.get(prefs.region).name;
      parts.push(h('span', { text: `Showing ${shown}, the region of the link you opened. Your saved region is still ${saved}.` }),
        h('button', { type: 'button', class: 'link-btn', id: 'link-back', text: `Back to ${saved}` }),
        h('button', { type: 'button', class: 'link-btn', id: 'link-keep', text: `Keep ${shown}` }));
    }
    el.replaceChildren(...parts);
    el.hidden = !parts.length;
  }

  /** The notice's buttons: back to the saved region, keep the link's (the one thing here that saves), or dismiss a message. */
  function linkChoice(id) {
    if (id === 'link-dismiss') linkProblem = '';
    else {
      if (id === 'link-keep' && visitRegion) prefs.region = visitRegion;
      visitRegion = null;
      if (id === 'link-keep') changed(); else { syncControls(); render(true); }
    }
    renderLinkNotice();
    const next = $('link-notice').querySelector('button') || document.querySelector('[data-region][aria-pressed="true"]');
    if (next) next.focus();
  }

  /**
   * Opens what the address's share link asks for, if it holds one. redraw: the page is already drawn (a link followed
   * in an open tab), so a change of region redraws it; on load the first drawing comes after this.
   */
  function applyLink(redraw) {
    const link = linkOf();
    if (!link) return;
    const e = link.ok ? BY_ID.get(link.event) : null;
    if (!e) {
      linkProblem = `${!link.ok && link.reason === 'edition' ? 'That link is for a game version this page does not have'
        : !link.ok ? 'That link could not be read'
          : `That link is for an event that is not in the ${ED.name} schedule now (it may have been removed or renamed)`}, so it was not opened. Nothing of yours was changed.`;
      putAwayLink();
      renderLinkNotice();
      return;
    }
    linkProblem = '';
    const before = region();
    if (link.region) visitRegion = link.region === prefs.region ? null : link.region;
    if (redraw && region() !== before) { syncControls(); render(true); }
    renderLinkNotice();
    for (const d of document.querySelectorAll('dialog[open]')) if (d.id !== 'details') d.close();
    // The occurrence the link names, if the schedule still has it and it has not ended; else the event now or next, and why.
    const now = nowMs(), s = S.scheduleFor(e, region());
    const named = link.start !== null && s ? S.windows(s, link.start, link.start + 1).find((x) => x.start === link.start) : null;
    const usable = Boolean(named && (named.moment || named.end > now));
    const notes = [];
    if (link.start !== null && !usable) {
      notes.push(`This link was made for ${at(link.start, 'full')}, which ${named ? 'has ended' : 'is not in the schedule now (it may have moved)'}.${occurrence(s, NaN, now) ? ' Shown here: what is on now or comes next.' : ''}`);
    }
    if (visitRegion) notes.push(`The link is for ${REGION.get(visitRegion).name}; your saved region, ${REGION.get(prefs.region).name}, is unchanged.`);
    openDetails(e.id, usable ? named.start : NaN, null, notes.join(' '));
  }

  /** The link to the occurrence the details show: the canonical address, this edition, the event, the region on screen and that start. */
  function eventLink() {
    if (!detailsOpen || !BY_ID.has(detailsOpen.id)) return null;
    return PAGE_URL + Share.make({ edition: EDITION, event: detailsOpen.id, region: region(), start: detailsOpen.shown });
  }

  async function copyEventLink() {
    const url = eventLink();
    if (!url) return;
    const what = `${ED.name}, ${REGION.get(region()).name}${detailsOpen.shown === null ? '' : `, ${at(detailsOpen.shown, 'full')}`}`;
    let copied = true;
    try { await navigator.clipboard.writeText(url); } catch (err) { copied = false; }
    const say = $('details-status'), field = $('details-link-field');
    if (!say || !field) return; // the details were closed meanwhile
    field.value = url;
    field.hidden = copied;
    say.textContent = copied ? `Link copied (${what}). It opens these details for whoever follows it.`
      : `Could not copy by itself. The link (${what}) is selected below: copy it with your keyboard or the menu.`;
    if (!copied) { field.focus(); field.select(); }
  }

  // ---- Calendar export (.ics): the engine's own windows, worded by js/calendar-entry.js, written by js/ics.js ----

  const Ics = window.WoWIcs;
  const PAGE_URL = CONFIG.shareUrl || location.href.split('#')[0];
  // Retail's files, calendar names and UIDs are as they were in v0.2; another edition names itself in each.
  const FILE_PREFIX = RETAIL ? 'wowtracker' : `wowtracker-${EDITION}`;
  const calendarName = () => CE.calendarName(EDITION, ED.short, REGION.get(region()).name);
  const predictedLabel = CE.predictedLabel;

  /** One calendar entry for one window of an event, in the chosen region; how far its data goes, in the reader's words. */
  const icsEntry = (e, w) => CE.entry({ event: e, window: w, region: region(), data: DATA, edition: EDITION, pageUrl: PAGE_URL, coverage: coverage(e) || '' });

  /** Hands a file made here to the browser to save. Nothing leaves the browser. */
  function saveFile(fileName, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h('a', { href: url, download: fileName, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /** Saves a calendar file, made from the engine's own windows. */
  function saveIcs(fileName, title, entries) {
    let text;
    try { text = Ics.calendar({ name: title, stampMs: nowMs(), events: entries }); } catch (err) { toast(`The calendar file could not be made: ${err.message}`); return false; }
    saveFile(fileName, text, 'text/calendar;charset=utf-8');
    toast(`Saved ${fileName} (${entries.length} ${entries.length === 1 ? 'event' : 'events'}). Open it to add ${entries.length === 1 ? 'it' : 'them'} to your calendar.`);
    return true;
  }
  const fileDay = (ms) => new Date(ms).toISOString().slice(0, 10);
  const regionSlug = () => REGION.get(region()).name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  // Whether this edition has an event that is predicted as a whole (not only its start time) and can go in a bulk file.
  // Where there is none (every time is "Predicted time", always exported), the choice to leave them out is not offered.
  const HAS_PREDICTED = EVENTS.some((e) => DATA.regions.some(({ id }) => {
    const s = S.scheduleFor(e, id);
    if (!s || (s.type === 'every' && s.periodMin < 1440)) return false;
    return s.status ? s.status === 'predicted' && s.part !== 'time' : e.status === 'predicted';
  }));
  $('export-predicted').closest('label').hidden = !HAS_PREDICTED;

  /** What a bulk export holds: windows of what the filters show, from now to the end of the range. */
  function exportPlan(range, withPredicted) {
    const now = nowMs(), to = range === 'all' ? COVERS_UNTIL : now + prefs.aheadHours * S.HOUR;
    const entries = [], hourly = [], predicted = new Set(), timeOnly = new Set();
    for (const e of shown({ scope: false })) {
      const s = S.scheduleFor(e, region());
      if (!s) continue;
      const ws = S.windows(s, now, to); // on now, or starting before the end of the range
      if (!ws.length) continue;
      if (isFrequent(e)) { hourly.push(e.name); continue; }
      const st = statusFor(e);
      if (st.status === 'predicted' && st.part !== 'time' && !withPredicted) continue;
      for (const w of ws) {
        entries.push(icsEntry(e, w));
        if (st.status === 'predicted') (st.part === 'time' ? timeOnly : predicted).add(e.id);
      }
    }
    entries.sort((a, b) => a.start - b.start || a.summary.localeCompare(b.summary));
    return { entries, hourly, predicted: predicted.size, timeOnly: timeOnly.size, to };
  }

  function renderExport() {
    const range = document.querySelector('input[name="export-range"]:checked').value, withPredicted = $('export-predicted').checked;
    const p = exportPlan(range, withPredicted), all = exportPlan('all', withPredicted), soon = exportPlan('soon', withPredicted);
    $('export-soon-label').textContent = `On now and the next ${aheadText(prefs.aheadHours)} (${soon.entries.length})`;
    $('export-all-label').textContent = `Everything known, through ${isoDay(DATA.meta.coversUntil)} (${all.entries.length})`;
    $('export-scope').textContent = `${REGION.get(region()).name}, with your filters: ${filtersSummary(false)}. Hidden events are left out.${quick.scope ? ' Today and This week do not apply: the range is chosen here.' : ''}`;
    const withP = exportPlan(range, true);
    const pred = withP.entries.filter((x) => / \(Predicted\)$/.test(x.summary)).length;
    $('export-predicted-label').textContent = `Include predicted events (${pred}, titled "(Predicted)")`;
    $('export-notes').replaceChildren(...[
      p.timeOnly ? h('li', { text: `${p.timeOnly} ${p.timeOnly === 1 ? 'event has' : 'events have'} a predicted start time in this region and ${p.timeOnly === 1 ? 'says' : 'say'} "(Predicted time)" in the title.` }) : null,
      p.hourly.length ? h('li', { text: `Left out: ${p.hourly.join(', ')} (${p.hourly.length === 1 ? 'repeats' : 'repeat'} every hour or more often). Add a single one from its details.` }) : null,
    ].filter(Boolean));
    const go = $('export-go');
    go.disabled = !p.entries.length;
    go.textContent = p.entries.length ? `Download ${p.entries.length} ${p.entries.length === 1 ? 'event' : 'events'} (.ics)` : 'Nothing to export';
  }

  function exportNow() {
    const range = document.querySelector('input[name="export-range"]:checked').value;
    const p = exportPlan(range, $('export-predicted').checked);
    if (p.entries.length && saveIcs(`${FILE_PREFIX}-${regionSlug()}-${fileDay(nowMs())}.ics`, calendarName(), p.entries)) $('export-dialog').close();
  }

  function addOneToCalendar(id, startMs) {
    const e = BY_ID.get(id), s = e && S.scheduleFor(e, region());
    const w = s && S.windows(s, startMs, startMs + 1).find((x) => x.start === startMs);
    if (!w) { toast('That time is no longer in the schedule.'); return; }
    saveIcs(`${FILE_PREFIX}-${e.id}-${w.days ? w.days.from : fileDay(w.start)}.ics`, calendarName(), [icsEntry(e, w)]);
  }

  // ---- Calendar subscription: the feed of this edition and region, at its canonical address (js/calendar-entry.js) ----

  // The feeds live next to the canonical page, so the address is the same wherever this page was opened from.
  const subscription = () => CE.subscribeLinks(PAGE_URL, EDITION, region());
  $('subscribe-btn').hidden = !subscription();

  function renderSubscribe() {
    const sub = subscription(), reg = REGION.get(region());
    if (!sub) return;
    $('subscribe-which').replaceChildren(h('strong', { text: calendarName() }), `: ${DATA.meta.game} events for the ${reg.name} region (${reg.realms}). For another game version or region, switch it on the page first; each has its own calendar.`);
    $('subscribe-address').value = sub.address;
    $('subscribe-google').setAttribute('href', sub.google);
    $('subscribe-webcal').setAttribute('href', sub.webcal);
    $('subscribe-coverage').textContent = `Scheduled events through ${isoDay(DATA.meta.coversUntil)} at most, with an all-day entry, "Not known yet from here", where each schedule stops being known. More is added when WoW Tracker's schedule data is updated.`;
    $('subscribe-status').textContent = '';
  }

  async function copySubscribeAddress() {
    const field = $('subscribe-address'), say = (msg) => { $('subscribe-status').textContent = msg; };
    try { await navigator.clipboard.writeText(field.value); say('Address copied. Paste it where your calendar app asks for a calendar address.'); } catch (e) {
      field.focus(); field.select();
      say('Could not copy by itself. The address is selected: copy it with your keyboard or the menu.');
    }
  }

  // ---- Reminders for starred events (only while this page is open) ----

  const Rem = window.WoWReminders;
  // Settings are shared by every edition; what was delivered is each edition's own (Retail: "reminded", as in v0.2).
  const REMINDED_KEY = Store.editionKey('reminded', EDITION);
  let rem = Rem.sanitize(Store.read(storage, 'reminders'));
  const saveRem = () => Store.write(storage, 'reminders', rem);
  // Leads of single events are this edition's own, under a key of their own ("reminder-leads" in Retail,
  // "forever:reminder-leads"), so the settings above stay exactly what every earlier version reads and writes.
  const LEADS_KEY = Store.editionKey('reminder-leads', EDITION);
  const EVENT_IDS = EVENTS.map((e) => e.id);
  let leads = Rem.sanitizeLeads(Store.read(storage, LEADS_KEY), EVENT_IDS);
  let tray = [];                 // reminders shown on the page: { key, event, start, name, title, body }
  const tried = new Set();       // occurrences (a key without its lead) this tab has already tried to deliver
  let notifyBroken = false;      // the browser has Notification but refuses it (Android Chrome needs a service worker)
  const BASE_TITLE = document.title;
  const REM_ENGINE = { scheduleFor: S.scheduleFor, windows: S.windows, isFrequent: (s) => s.type === 'every' && s.periodMin < 1440 };
  const HAS_HOURLY = EVENTS.some((e) => Object.values(e.schedules || {}).some((s) => s && REM_ENGINE.isFrequent(s)));

  const notifyState = () => (!('Notification' in window) || notifyBroken ? 'unsupported' : Notification.permission);

  function reminderText(it, now) {
    const st = statusFor(it.event), when = at(it.start, 'full');
    const label = predictedLabel(st);
    return {
      title: `${it.name}${label} starts in ${S.duration(it.start - now)}`,
      body: `${when}${st.status === 'predicted' ? (st.part === 'time' ? '. The start time is a prediction.' : '. The time is a prediction, not published by Blizzard.') : '.'} ${REGION.get(region()).name}${RETAIL ? '' : `, ${ED.short}`}. WoW Tracker`,
    };
  }

  /**
   * Only one tab delivers each reminder: the key is claimed under a lock shared by every tab. An occurrence
   * already recorded under another lead (the lead was changed since, or another tab has an older one) is taken.
   */
  async function claim(k) {
    const run = () => {
      const d = Rem.prune(Store.read(storage, REMINDED_KEY), Date.now(), EDITION);
      if (Rem.wasDelivered(d, k)) return false;
      d[k] = Date.now();
      Store.write(storage, REMINDED_KEY, d);
      return true;
    };
    try { if (navigator.locks && navigator.locks.request) return await navigator.locks.request('wowtracker-reminders', run); } catch (e) { /* no locks here: claim without one */ }
    return run();
  }

  function notifyBrowser(it) {
    if (!rem.notify || notifyState() !== 'granted') return;
    try {
      const n = new Notification(it.title, { body: it.body, tag: it.key, silent: true });
      n.onclick = () => { window.focus(); n.close(); };
    } catch (e) { notifyBroken = true; } // page notifications refused (a service worker would be needed): the page notice stays
  }

  async function deliver(it, now) {
    tried.add(Rem.occurrence(it.key));
    if (!(await claim(it.key))) return;
    Object.assign(it, reminderText(it, now));
    tray.push(it);
    tray.sort((a, b) => a.start - b.start || a.name.localeCompare(b.name)); // soonest first
    renderTray();
    announce(`Reminder: ${it.title}, ${at(it.start, 'time')}.`);
    notifyBrowser(it);
  }

  // The tray itself is not a live region (its countdowns change every second); new reminders are
  // read out once, here, a moment after the tick that delivered them.
  let sayQueue = [], sayTimer = 0;
  function announce(text) {
    sayQueue.push(text);
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => { $('reminders-say').textContent = sayQueue.join(' '); sayQueue = []; }, 250);
  }

  // A phone shows one notice and a desktop three; the rest wait behind "+N more" as one-line rows.
  const PHONE = window.matchMedia ? window.matchMedia('(max-width: 640px)') : null;
  const trayCap = () => (PHONE && PHONE.matches ? 1 : 3);
  let trayOpen = false;

  function trayEntry(it, line) {
    return h('li', { class: line ? 'reminder is-line' : 'reminder', 'data-cat': it.event.category },
      h('p', {}, h('strong', { text: `${it.name}${predictedLabel(statusFor(it.event))}` }), ' starts ',
        h('span', { 'data-until': it.start, 'data-prefix': 'in ' }, `in ${S.duration(it.start - nowMs())}`), ` · ${at(it.start, 'time')}`),
      h('button', { type: 'button', class: 'link-btn', 'data-dismiss': it.key, 'aria-label': `Dismiss the reminder for ${it.name}`, text: 'Dismiss' }));
  }

  let trayZone = ''; // the display zone the notices' times were written in
  function renderTray() {
    const el = $('reminders-tray'), cap = trayCap(), extra = Math.max(0, tray.length - cap);
    trayZone = zoneName();
    if (!extra) trayOpen = false;
    // Focus inside the tray stays on the same control, or the nearest one, when it is rebuilt.
    const f = el.contains(document.activeElement) ? document.activeElement : null;
    const was = f && (f.id || f.getAttribute('data-dismiss'));
    el.replaceChildren(...[ // replaceChildren would write a null out as the text "null"
      h('ul', { class: 'reminder-list' }, tray.slice(0, cap).map((it) => trayEntry(it, false))),
      extra ? h('ul', { class: 'reminder-more', id: 'reminders-more', hidden: !trayOpen }, tray.slice(cap).map((it) => trayEntry(it, true))) : null,
      tray.length > 1 ? h('div', { class: 'reminder-bar' },
        extra ? h('button', { type: 'button', class: 'link-btn', id: 'reminders-expand', 'aria-expanded': String(trayOpen), 'aria-controls': 'reminders-more' },
          trayOpen ? 'Show fewer' : `+${extra} more`, trayOpen ? null : h('span', { class: 'sr-only', text: extra === 1 ? ' reminder' : ' reminders' })) : null,
        h('button', { type: 'button', class: 'link-btn', id: 'reminders-clear', text: 'Dismiss all' })) : null].filter(Boolean));
    el.hidden = !tray.length;
    document.title = tray.length ? `(${tray.length}) ${BASE_TITLE}` : BASE_TITLE;
    if (was) {
      const back = (was === 'reminders-expand' || was === 'reminders-clear' ? $(was) : el.querySelector(`[data-dismiss="${CSS.escape(was)}"]`)) || el.querySelector('[data-dismiss]');
      (back || $('coming-title')).focus();
    }
  }
  if (PHONE && PHONE.addEventListener) PHONE.addEventListener('change', () => { if (tray.length) renderTray(); });

  /** Takes reminders off the page. They were delivered, so they do not come back. */
  function dismissReminders(keys) {
    tray = tray.filter((x) => !keys.includes(x.key));
    renderTray();
  }

  /** On each tick: drop what is no longer due, deliver what has come due. Nothing at all while off. */
  function checkReminders(now) {
    if (tray.length) {
      const ctx = { region: region(), now, starred: prefs.starred, hidden: prefs.hidden, edition: EDITION };
      const keep = tray.filter((it) => rem.on && Rem.stillDue(it, ctx));
      // Rebuilt when a notice leaves, and when the device's zone (or Local / UTC) changed: the start times are written in it.
      if (keep.length !== tray.length || zoneName() !== trayZone) { tray = keep; renderTray(); }
    }
    if (!rem.on || !prefs.starred.length) return;
    for (const it of Rem.due({ events: EVENTS, region: region(), now, settings: rem, leads, starred: prefs.starred, hidden: prefs.hidden, engine: REM_ENGINE, edition: EDITION })) {
      if (!tried.has(Rem.occurrence(it.key))) deliver(it, now);
    }
  }

  // Upcoming reminders, in the dialog: the next start of each starred event, when its reminder comes and how
  // long before, soonest reminder first, with the event's own lead to choose. The list is kept, not rebuilt:
  // each entry stays the element it was and only the words that changed are written, so a control being used
  // keeps the focus and what it shows. While the dialog is open the clock brings it up to date too, but only at
  // the moments something in it changes (a reminder coming due, an event starting), never every second.
  const UP_STATE = {
    on: 'On', due: 'On: its time has come', off: 'Off: reminders are off', hidden: 'Off: the event is hidden',
    hourly: 'Off: it repeats every hour or more often (tick that box above)', none: 'No reminder',
    untimed: 'No reminder: the hour it starts is not known',
  };
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const upcomingZone = () => `${formats().local}|${formats().zone}`;
  let upNext = Infinity, upZone = ''; // when time next changes the list, and the zone its times are written in

  /** A new, empty entry of the list for an event; renderUpcoming writes what it says. */
  function upcomingEntry(e) {
    return h('li', { 'data-event': e.id, 'data-cat': e.category },
      h('p', { class: 'up-name' }, h('strong', {}), ' ', h('span', { class: 'up-where' })),
      h('p', { class: 'up-when' }),
      h('p', { class: 'up-set' }, h('span', { class: 'up-state' }),
        h('label', {}, 'Remind me ', h('select', { 'data-lead-for': e.id, 'aria-label': `When to remind me of ${e.name}` }))));
  }

  /** Puts the entries in order by moving the others around the one in use, which is never taken out of the page (that would drop its focus). */
  function orderEntries(list, nodes) {
    if (nodes.length === list.children.length && nodes.every((n, i) => list.children[i] === n)) return;
    const held = document.activeElement ? document.activeElement.closest('#rem-upcoming > li') : null, k = nodes.indexOf(held);
    if (k < 0) { list.append(...nodes); return; }
    for (const n of nodes.slice(0, k)) list.insertBefore(n, held);
    for (const n of nodes.slice(k + 1)) list.append(n);
  }

  function renderUpcoming() {
    const now = nowMs(), where = `${ED.name} · ${REGION.get(region()).name}`;
    const rows = Rem.upcoming({ events: EVENTS, region: region(), now, settings: rem, leads, starred: prefs.starred, hidden: prefs.hidden, engine: REM_ENGINE, edition: EDITION });
    upNext = Rem.nextChange(rows, now); upZone = upcomingZone();
    const coming = rows.filter((r) => r.state === 'on' || r.state === 'due').length;
    setText($('rem-upcoming-note'), !rows.length ? 'Nothing to list: no event is starred.'
      : !rem.on ? 'Reminders are off, so none of these will be shown. Turn them on above.'
        : !coming ? 'No reminder is coming. Each event below says why.'
          : 'The next start of each starred event, soonest reminder first. A reminder is shown only if this page is open at its time.');
    const list = $('rem-upcoming'), old = new Map([...list.children].map((li) => [li.getAttribute('data-event'), li]));
    const nodes = rows.map((r) => {
      const e = r.event, li = old.get(e.id) || upcomingEntry(e), select = li.querySelector('select');
      old.delete(e.id);
      if (li.getAttribute('data-state') !== r.state) li.setAttribute('data-state', r.state);
      setText(li.querySelector('.up-name strong'), `${r.name}${predictedLabel(statusFor(e))}`);
      setText(li.querySelector('.up-where'), where);
      setText(li.querySelector('.up-when'), r.start === null ? CE.endedFor(e, region(), now) || 'Nothing more of it is scheduled in this region.'
        : r.days ? `Starts ${dayFrom(r)}, ${NO_HOUR}` : `Starts ${at(r.start, 'full')} · Reminder ${at(r.trigger, 'full')} (${Rem.leadText(r.lead)} before)`);
      setText(li.querySelector('.up-state'), UP_STATE[r.state]);
      // The choices are written again only when they differ (the setting changed, or the region made the event hourly).
      const options = [['', `as set above (${Rem.leadText(rem.lead)} before)`], ...Rem.choices(r.frequent).map((m) => [String(m), `${Rem.leadText(m)} before`])];
      const key = JSON.stringify(options), value = r.own ? String(r.lead) : '';
      if (select.getAttribute('data-options') !== key) {
        select.replaceChildren(...options.map(([v, label]) => h('option', { value: v }, label)));
        select.setAttribute('data-options', key);
      }
      if (select.value !== value) select.value = value;
      if (select.disabled !== Boolean(r.days)) select.disabled = Boolean(r.days); // no hour, nothing to be reminded ahead of
      return li;
    });
    for (const li of old.values()) li.remove();
    orderEntries(list, nodes);
    list.hidden = !rows.length;
  }

  /** On each tick: nothing unless the Reminders dialog is open and something in its list has changed with time. force: the clock jumped (a sleep, a changed or corrected clock), in either direction. */
  function refreshUpcoming(now, force) {
    if (!$('reminders-dialog').open) return;
    if (force || now >= upNext || upcomingZone() !== upZone) renderUpcoming();
  }

  /** An event's own lead, or none (it follows the setting). Saved for this edition only. */
  function setEventLead(id, value) {
    const next = Object.assign({}, leads), m = Number(value);
    if (value === '' || !Rem.EVENT_LEADS.includes(m)) delete next[id]; else next[id] = m;
    leads = Rem.sanitizeLeads(next, EVENT_IDS);
    Store.write(storage, LEADS_KEY, leads);
    renderUpcoming();
    checkReminders(nowMs());
  }
  $('rem-upcoming').addEventListener('change', (ev) => { const id = ev.target.getAttribute('data-lead-for'); if (id && BY_ID.has(id)) setEventLead(id, ev.target.value); });

  function renderRemindersUi() {
    $('reminders-btn').textContent = rem.on ? `Reminders: ${rem.lead} min` : 'Reminders: off';
    $('reminders-btn').dataset.on = String(rem.on); // shown like a pressed button, but it opens a dialog, so no aria-pressed
    $('rem-on').checked = rem.on;
    $('rem-lead').value = String(rem.lead);
    $('rem-hourly').checked = rem.hourly;
    for (const id of ['rem-lead', 'rem-hourly', 'rem-notify']) $(id).disabled = !rem.on;
    const ns = notifyState();
    $('rem-notify').checked = rem.notify && ns === 'granted';
    if (ns === 'unsupported' || ns === 'denied') $('rem-notify').disabled = true;
    $('rem-notify-status').textContent = {
      unsupported: 'This browser does not let a page show notifications (phones usually need an installed app for that), so reminders stay on the page.',
      denied: 'Notifications are blocked for this site. To use them, allow them in your browser\'s site settings.',
      default: 'Off unless you tick this; your browser will ask first.',
      granted: rem.notify ? 'On: a silent notification too, also when this tab is in the background.' : 'Allowed by your browser; tick to use them.',
    }[ns];
    const starred = EVENTS.filter((e) => prefs.starred.includes(e.id) && !prefs.hidden.includes(e.id));
    const hourly = starred.filter((e) => { const s = S.scheduleFor(e, region()); return s && REM_ENGINE.isFrequent(s); }).length;
    $('rem-starred').textContent = starred.length
      ? `${starred.length} starred ${starred.length === 1 ? 'event' : 'events'} in ${REGION.get(region()).name}${hourly ? `, ${hourly} of them every hour or more often${rem.hourly ? '' : ' (left out unless you tick those)'}` : ''}.`
      : 'No starred events yet. Star an event (the star by its name) to be reminded of it.';
    // An edition with nothing that repeats every hour or so (Forever) has no use for that choice.
    $('rem-hourly').closest('label').hidden = !HAS_HOURLY;
    const others = EDITIONS.filter((x) => x.id !== EDITION).map((x) => x.name);
    $('rem-edition').textContent = `Only for ${ED.name}, the game version on screen.${others.length ? ` Starred ${others.join(' and ')} events remind you while ${others.length === 1 ? 'it is' : 'they are'} on screen.` : ''}`;
    renderUpcoming();
  }

  function remChanged() { saveRem(); renderRemindersUi(); syncControls(); checkReminders(nowMs()); }

  $('rem-on').addEventListener('change', (ev) => { rem.on = ev.target.checked; remChanged(); });
  $('rem-lead').addEventListener('change', (ev) => { rem.lead = Number(ev.target.value); remChanged(); });
  $('rem-hourly').addEventListener('change', (ev) => { rem.hourly = ev.target.checked; remChanged(); });
  $('rem-notify').addEventListener('change', async (ev) => {
    if (!ev.target.checked) { rem.notify = false; remChanged(); return; }
    // Asked only here, from the reader's own click; never on load.
    let p = notifyState();
    if (p === 'default') { try { p = await Notification.requestPermission(); } catch (e) { p = 'denied'; } }
    rem.notify = p === 'granted';
    remChanged();
  });

  // ---- Your checklist: tasks the reader ticks, cleared at the region's resets ----

  // Ticks are stored under the reset period they belong to (js/checklist.js), so nothing runs at a
  // reset: the next rebuild simply finds the new period unticked. The list is rebuilt only when the
  // region, a period, the display zone or the list itself changes, never on the one-second tick.
  const CL = window.WoWChecklist;
  const CL_KEY = Store.editionKey('checklist', EDITION);
  const CL_PRUNES = resetsKnownIn(DATA);
  const CL_ENGINE = { previousReset: S.previousReset, nextReset: S.nextReset };
  const KIND_NAME = { daily: 'Daily', weekly: 'Weekly' };
  let checklist = CL.defaults(), clEditing = false, clRev = 0, clKey = '';
  {
    const saved = Store.read(storage, CL_KEY);
    // Ticks from long ago are dropped on load, but only where resets are published: without them,
    // what is stored stays exactly as it is (nothing expires at a guessed time).
    checklist = CL_PRUNES ? CL.prune(CL.sanitize(saved), Date.now()) : CL.sanitize(saved);
    if (CL_PRUNES && saved && JSON.stringify(saved) !== JSON.stringify(checklist)) Store.write(storage, CL_KEY, checklist);
  }
  const clPeriods = (now) => CL.periods(DATA.resets, region(), now, CL_ENGINE);
  const random = () => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296; };
  const clSay = (msg) => { $('cl-status').textContent = msg; };

  function saveChecklist(next) {
    checklist = next;
    clRev++;
    if (!Store.write(storage, CL_KEY, checklist)) clSay('This browser is not saving right now, so the list lasts only until the page is closed.');
    renderChecklist(true);
  }

  function countText(pr) {
    const parts = [];
    if (pr.daily.total) parts.push(`${pr.daily.done} of ${pr.daily.total} today`);
    if (pr.weekly.total) parts.push(`${pr.weekly.done} of ${pr.weekly.total} this week`);
    return parts.join(' · ') || 'No tasks yet';
  }

  function taskRow(t, per) {
    const key = `cl:${t.id}`;
    if (clEditing) {
      return h('li', { class: 'cl-task is-editing' },
        h('input', { type: 'text', class: 'cl-rename', value: t.name, maxlength: CL.MAX_NAME, 'data-rename': t.id, 'data-fkey': `${key}:name`, 'aria-label': `Name of the task ${t.name}`, autocomplete: 'off', spellcheck: 'false' }),
        h('select', { 'data-kind-of': t.id, 'data-fkey': `${key}:kind`, 'aria-label': `${t.name} repeats` },
          CL.KINDS.map((k) => h('option', { value: k, selected: k === t.kind, text: KIND_NAME[k] }))),
        h('button', { type: 'button', class: 'btn small', 'data-delete': t.id, 'data-fkey': `${key}:delete`, 'aria-label': `Delete ${t.name}`, text: 'Delete' }));
    }
    const done = CL.isDone(checklist, t, per);
    return h('li', { class: done ? 'cl-task is-done' : 'cl-task' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-task': t.id, 'data-fkey': `${key}:tick`, checked: done }), h('span', { class: 'cl-name', text: t.name })));
  }

  function taskGroup(kind, per, pr) {
    const tasks = checklist.tasks.filter((t) => t.kind === kind);
    return h('div', { class: 'cl-group', 'data-kind': kind },
      h('h3', {}, KIND_NAME[kind], tasks.length ? h('span', { class: 'cl-n', text: `${pr[kind].done} of ${pr[kind].total}` }) : null,
        h('span', { class: 'cl-clears', text: `clears ${at(per[kind].end, kind === 'daily' ? 'wday' : 'full')}` })),
      tasks.length ? h('ul', { class: 'cl-list' }, tasks.map((t) => taskRow(t, per))) : h('p', { class: 'cl-none', text: `No ${kind} tasks.` }));
  }

  /** The checklist clears itself at the region's resets, so it is only on where both are known. */
  const clAvailable = () => knownReset(resets().daily) && knownReset(resets().weekly);
  function setChecklistParts(on) {
    for (const el of document.querySelectorAll('#checklist .checklist-add, #cl-suggest')) el.hidden = !on;
  }

  /** An edition without published resets: the checklist is off, said plainly, and nothing in it can clear by itself. */
  function renderChecklistOff(force) {
    const open = prefs.checklistOpen, key = ['off', region(), open].join('|');
    if (!force && key === clKey) return;
    clKey = key;
    clEditing = false;
    setChecklistParts(false);
    $('checklist-count').textContent = knownReset(resets().weekly) ? 'Off: daily reset not published' : 'Off: resets not published';
    $('checklist').classList.toggle('is-open', open);
    $('checklist-body').hidden = !open;
    $('cl-toggle').textContent = open ? 'Hide' : 'Show';
    $('cl-toggle').setAttribute('aria-expanded', String(open));
    $('cl-edit').hidden = true;
    $('checklist-note').textContent = `Your checklist clears itself at the daily and weekly resets. The ${knownReset(resets().weekly) ? 'daily reset time' : 'reset times'} of ${DATA.meta.game} in the ${REGION.get(region()).name} region ${knownReset(resets().weekly) ? 'is' : 'are'} not published, so the checklist is off here rather than clearing at a guessed time. Checklists in other editions are kept as they are.`;
    $('checklist-groups').replaceChildren();
  }

  function renderChecklist(force) {
    if (!clAvailable()) { renderChecklistOff(force); return; }
    setChecklistParts(true);
    const now = nowMs(), per = clPeriods(now), open = prefs.checklistOpen;
    const key = [region(), per.daily.key, per.weekly.key, clRev, clEditing, open, formats().zone, formats().local].join('|');
    if (!force && key === clKey) return;
    clKey = key;
    const focusKey = document.activeElement && document.activeElement.getAttribute('data-fkey');
    // A name being typed survives a rebuild (a reset, another tab): its text and cursor are put back.
    const typing = document.activeElement && document.activeElement.matches('#checklist .cl-rename')
      ? { value: document.activeElement.value, from: document.activeElement.selectionStart, to: document.activeElement.selectionEnd } : null;
    const pr = CL.progress(checklist, per), any = checklist.tasks.length > 0;
    if (!any) clEditing = false;
    $('checklist-count').textContent = countText(pr);
    $('checklist').classList.toggle('is-open', open);
    $('checklist-body').hidden = !open;
    $('cl-toggle').textContent = open ? 'Hide' : 'Show';
    $('cl-toggle').setAttribute('aria-expanded', String(open));
    $('cl-edit').hidden = !open || !any;
    $('cl-edit').textContent = clEditing ? 'Done' : 'Edit';
    $('cl-edit').setAttribute('aria-pressed', String(clEditing));
    $('checklist-note').textContent = `Ticks are yours: the game is not read, so finishing something in game does not tick it here. They clear at the ${REGION.get(region()).name} daily and weekly resets; each region keeps its own.`;
    $('checklist-groups').replaceChildren(...(any ? CL.KINDS.map((k) => taskGroup(k, per, pr)) : [h('p', { class: 'cl-empty', text: 'No tasks yet. Add your own below, or start from Suggestions.' })]));
    if (focusKey) {
      const el = document.querySelector(`#checklist [data-fkey="${CSS.escape(focusKey)}"]`);
      if (el) {
        if (typing && el.matches('.cl-rename')) { el.value = typing.value; el.setSelectionRange(typing.from, typing.to); }
        el.focus();
      }
    }
  }

  function addTask() {
    const input = $('cl-name'), kind = $('cl-kind').value, name = CL.cleanName(input.value);
    const r = CL.add(checklist, input.value, kind, random);
    if (r.error) {
      clSay({ empty: 'Type a name for the task first.', full: `The list is full (${CL.MAX_TASKS} tasks). Delete one to add another.`, exists: `"${name}" is already on your ${kind} list.`, kind: 'Choose Daily or Weekly.' }[r.error]);
      input.focus();
      return;
    }
    input.value = '';
    saveChecklist(r.list);
    clSay(`Added "${name}" (${kind}).`);
    input.focus();
  }

  function deleteTask(id) {
    const i = checklist.tasks.findIndex((t) => t.id === id);
    if (i < 0) return;
    const name = checklist.tasks[i].name;
    saveChecklist(CL.remove(checklist, id));
    clSay(`Deleted "${name}".`);
    // Focus moves to the next task's Delete, or the one before, or Done.
    const rest = document.querySelectorAll('#checklist [data-delete]');
    (rest[Math.min(i, rest.length - 1)] || ($('cl-edit').hidden ? $('cl-name') : $('cl-edit'))).focus();
  }

  /** A tick, a rename or a move to the other kind, from a control in the list. */
  function checklistChange(t) {
    const a = (n) => t.getAttribute(n);
    if (a('data-task')) { clSay(''); saveChecklist(CL.tick(checklist, a('data-task'), t.checked, clPeriods(nowMs()))); return; }
    const id = a('data-rename') || a('data-kind-of');
    if (!id) return;
    const r = CL.edit(checklist, id, a('data-rename') ? { name: t.value } : { kind: t.value });
    if (r.error) {
      const task = checklist.tasks.find((x) => x.id === id);
      clSay({ empty: 'A task needs a name; it was left as it was.', exists: 'That name is already on that list; it was left as it was.' }[r.error] || '');
      if (a('data-rename')) t.value = task ? task.name : t.value; else if (task) t.value = task.kind;
      return;
    }
    clSay('');
    saveChecklist(r.list);
  }
  $('checklist').addEventListener('change', (ev) => checklistChange(ev.target));
  $('cl-name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addTask(); } });
  // Enter in a name being edited saves it at once (as leaving the box does).
  $('checklist').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.matches('.cl-rename')) { ev.preventDefault(); checklistChange(ev.target); } });

  // Suggestions: optional starter tasks, added only when picked.
  function renderSuggest() {
    $('suggest-groups').replaceChildren(...CL.KINDS.map((kind) => h('fieldset', { class: 'suggest-group' },
      h('legend', { text: KIND_NAME[kind] }),
      CL.TEMPLATES.filter((x) => x.kind === kind).map((tpl) => {
        const has = CL.hasTemplate(checklist, tpl);
        return h('label', { class: has ? 'check is-added' : 'check' },
          h('input', { type: 'checkbox', 'data-template': tpl.id, checked: has, disabled: has }),
          h('span', {}, tpl.name, has ? h('span', { class: 'suggest-has', text: ' (on your list)' }) : null));
      }))));
    suggestButton();
  }
  const pickedTemplates = () => [...document.querySelectorAll('#suggest-groups [data-template]:checked:not(:disabled)')].map((x) => CL.TEMPLATES.find((tpl) => tpl.id === x.getAttribute('data-template')));
  function suggestButton() {
    const n = pickedTemplates().length, b = $('suggest-add');
    b.disabled = !n;
    b.textContent = n ? `Add ${n} ${n === 1 ? 'task' : 'tasks'}` : 'Add selected';
  }
  $('suggest-dialog').addEventListener('change', suggestButton);
  function addSuggested() {
    let list = checklist, added = 0, full = false;
    for (const tpl of pickedTemplates()) {
      const r = CL.add(list, tpl.name, tpl.kind, random);
      if (r.error === 'full') { full = true; break; }
      if (!r.error) { list = r.list; added++; }
    }
    if (!prefs.checklistOpen) { prefs.checklistOpen = true; savePrefs(); }
    $('suggest-dialog').close();
    saveChecklist(list);
    clSay(`Added ${added} ${added === 1 ? 'task' : 'tasks'}.${full ? ` The list is full at ${CL.MAX_TASKS}.` : ''}`);
  }

  // ---- Settings backup: one line of text the reader keeps; restored only after a confirmation ----

  // A backup holds the shared settings, the reminder settings and every edition this browser has anything
  // of its own saved for, so it is made and restored from any edition's page. Both data files are loaded,
  // so each edition's part is checked against that edition's own events, never another's.
  const Backup = window.WoWBackup;
  const DATASETS = new Map(EDITIONS.filter((x) => window[x.data] && Array.isArray(window[x.data].events)).map((x) => [x.id, window[x.data]]));
  const editionLabel = (id) => (EDITIONS.find((x) => x.id === id) || { name: id }).name;
  const listText = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const backupClean = {
    shared: (raw) => Store.sanitizeShared(raw, deviceZone()),
    reminders: (raw) => Rem.sanitize(raw),
    editions: Object.fromEntries([...DATASETS].map(([id, d]) => [id, {
      prefs: (raw) => Store.sanitizeEditionPrefs(raw, d.events.map((e) => e.id), d.categories.map((c) => c.id)),
      checklist: (raw) => CL.sanitize(raw),
      leads: (raw) => Rem.sanitizeLeads(raw, d.events.map((e) => e.id)),
    }])),
  };
  let pendingBackup = null;

  /** A checklist as kept: old ticks are dropped only where that edition's resets are published (as on load). */
  const clKept = (id, c) => (resetsKnownIn(DATASETS.get(id)) ? CL.prune(c, nowMs()) : c);

  /** What this browser has for an edition: { prefs, checklist, leads } of its own, or null when nothing of its own is saved. */
  function editionNow(id) {
    if (id === EDITION) return { prefs: Store.editionPrefs(prefs), checklist, leads };
    const raw = Store.read(storage, Store.editionKey('prefs', id)), cl = Store.read(storage, Store.editionKey('checklist', id));
    const own = backupClean.editions[id].leads(Store.read(storage, Store.editionKey('reminder-leads', id)));
    const has = raw !== null && typeof raw === 'object' && !Array.isArray(raw) && Store.EDITION_PREFS.some((k) => Object.prototype.hasOwnProperty.call(raw, k));
    if (!has && cl === null && !Object.keys(own).length) return null;
    return { prefs: backupClean.editions[id].prefs(raw), checklist: CL.sanitize(cl), leads: own };
  }

  const sharedSummary = (p, r) => `${REGION.get(p.region).name} · ${r.on ? `reminders ${r.lead} min before` : 'reminders off'}`;
  function editionSummary(e) {
    if (!e) return 'nothing saved';
    const n = e.checklist.tasks.length, own = e.leads ? Object.keys(e.leads).length : 0;
    return [`${e.prefs.starred.length} starred`, `${e.prefs.hidden.length} hidden`, n ? `${n} checklist ${n === 1 ? 'task' : 'tasks'}` : 'no checklist tasks',
      own ? `${own} ${own === 1 ? 'event with its own reminder time' : 'events with their own reminder times'}` : null].filter(Boolean).join(' · ');
  }
  const browserSummary = () => [sharedSummary(prefs, rem), ...[...DATASETS.keys()].map((id) => `${editionLabel(id)}: ${editionSummary(editionNow(id))}`)].join('. ');

  function backupText() {
    const editions = {};
    for (const id of DATASETS.keys()) { const e = editionNow(id); if (e) editions[id] = { prefs: e.prefs, checklist: clKept(id, e.checklist), reminderLeads: e.leads }; }
    return Backup.make({ shared: Store.sanitizeShared(prefs, deviceZone()), reminders: rem, editions, version: APP_VERSION, now: nowMs() });
  }

  function renderBackup() {
    $('backup-what').textContent = `This browser now: ${browserSummary()}.`;
    $('backup-out').value = backupText();
    pendingBackup = null;
    $('backup-result').replaceChildren();
  }

  async function copyBackup() {
    const text = backupText(), out = $('backup-out');
    out.value = text;
    try { await navigator.clipboard.writeText(text); toast('Backup copied. Keep it somewhere safe, such as a note or an email to yourself.'); } catch (e) { out.focus(); out.select(); toast('Copying is not allowed here: the backup is selected in the box, so copy it from there.'); }
  }

  function downloadBackup() {
    const name = `wowtracker-settings-${fileDay(nowMs())}.json`;
    saveFile(name, backupText(), 'application/json');
    toast(`Saved ${name}. Open a file under Restore to bring it back.`);
  }

  // The shared settings by what a reader would call them, to say which ones a restore changes.
  const SHARED_LABEL = { region: 'region', theme: 'theme', timeMode: 'times', aheadHours: 'Coming up span', compact: 'compact view', newsCollapsed: 'news choices', newsAll: 'news choices', newsShop: 'news choices' };

  /** Checks a backup and shows, part by part, what restoring it would change. Nothing is written here. */
  function checkBackup(text) {
    const r = Backup.read(text, backupClean), out = $('backup-result');
    pendingBackup = null;
    if (!r.ok) { out.replaceChildren(h('p', { class: 'backup-error', text: `${Backup.ERRORS[r.error]} Nothing was changed.` })); return; }
    pendingBackup = r;
    const items = [];
    if (r.shared) {
      const cur = Store.sanitizeShared(prefs, deviceZone());
      const changes = [...new Set(Object.keys(SHARED_LABEL).filter((k) => !same(cur[k], r.shared[k])).map((k) => SHARED_LABEL[k]))];
      if (!same(rem, r.reminders)) changes.push('reminders');
      items.push(h('li', {}, h('strong', { text: 'Shared settings: ' }), `${sharedSummary(r.shared, r.reminders)}. `, changes.length ? `Changes the ${listText(changes)}.` : 'The same as now.'));
    } else items.push(h('li', {}, h('strong', { text: 'Shared settings: ' }), 'not in this backup, so they stay as they are.'));
    for (const id of DATASETS.keys()) {
      const part = r.editions[id], cur = editionNow(id);
      if (!part) { items.push(h('li', {}, h('strong', { text: `${editionLabel(id)}: ` }), 'not in this backup, so it stays as it is.')); continue; }
      const d = r.dropped[id], lost = d.starred + d.hidden;
      items.push(h('li', {}, h('strong', { text: `${editionLabel(id)}: ` }), `${editionSummary(part)}. `,
        cur && same(cur.prefs, part.prefs) && same(cur.checklist, part.checklist) && (part.leads === null || same(cur.leads, part.leads)) ? 'The same as now.' : `Replaces ${editionSummary(cur)}.`,
        // A backup from before v0.5 says nothing about single events' reminder times: they are kept, not reset.
        part.leads === null && cur && Object.keys(cur.leads).length ? ' This backup is from before events had their own reminder times, so yours stay as they are.' : '',
        lost ? ` ${lost} starred or hidden ${lost === 1 ? 'event is' : 'events are'} not in this version's schedule data and will be left out.` : '',
        d.tasks ? ` ${d.tasks} damaged checklist ${d.tasks === 1 ? 'task' : 'tasks'} will be left out.` : ''));
    }
    if (r.unknown.length) items.push(h('li', {}, h('strong', { text: 'Left out: ' }), `${listText(r.unknown)}, not a game version this WoW Tracker has.`));
    out.replaceChildren(
      h('p', {}, h('strong', { text: 'This backup can be restored. ' }), r.saved ? `Made ${at(r.saved, 'full')}${r.version ? ` with v${r.version}` : ''}. ` : '', 'Restoring it changes this browser like this:'),
      h('ul', { class: 'backup-plan' }, items),
      h('p', { text: `The game version on screen stays ${ED.name}.` }),
      h('p', { class: 'backup-actions' },
        h('button', { type: 'button', class: 'btn small', id: 'backup-apply', text: 'Replace my settings' }),
        h('button', { type: 'button', class: 'btn small', id: 'backup-cancel', text: 'Cancel' })));
    $('backup-apply').focus();
  }

  function cancelBackup() {
    pendingBackup = null;
    $('backup-result').replaceChildren(h('p', { text: 'Nothing was changed.' }));
    $('backup-check').focus();
  }

  /**
   * Writes what the checked backup holds: the shared part if it has one, and each edition it has, each
   * under that edition's own keys; an edition it does not have is left exactly as stored. The edition
   * on screen is not changed.
   */
  function applyBackup() {
    if (!pendingBackup) return;
    const r = pendingBackup;
    pendingBackup = null;
    const writes = [], restored = [];
    // Retail's own choices share the "prefs" key with the shared settings: read once, change only what is restored, write once.
    const stored = Store.read(storage, 'prefs');
    const base = stored !== null && typeof stored === 'object' && !Array.isArray(stored) ? { ...stored } : {};
    let prefsTouched = false;
    if (r.shared) { Object.assign(base, r.shared); prefsTouched = true; writes.push(Store.write(storage, 'reminders', r.reminders)); }
    for (const [id, part] of Object.entries(r.editions)) {
      const key = Store.editionKey('prefs', id), list = clKept(id, part.checklist);
      if (key === 'prefs') { Object.assign(base, part.prefs); prefsTouched = true; } else writes.push(Store.write(storage, key, part.prefs));
      writes.push(Store.write(storage, Store.editionKey('checklist', id), list));
      if (part.leads !== null) writes.push(Store.write(storage, Store.editionKey('reminder-leads', id), part.leads));
      if (id === EDITION) { Object.assign(prefs, part.prefs); checklist = list; clRev++; if (part.leads !== null) leads = part.leads; }
      restored.push(editionLabel(id));
    }
    if (prefsTouched) writes.push(Store.write(storage, 'prefs', base));
    if (r.shared) { Object.assign(prefs, r.shared); rem = r.reminders; }
    if (visitRegion === prefs.region) visitRegion = null; // the restored region is the one a link was showing
    renderLinkNotice();
    const saved = writes.every(Boolean);
    $('backup-in').value = '';
    syncControls();
    render(true);
    renderChecklist(true);
    renderNews();
    if (!prefs.newsCollapsed && !newsState.items.length) loadNews();
    checkReminders(nowMs());
    $('backup-what').textContent = `This browser now: ${browserSummary()}.`;
    $('backup-out').value = backupText();
    const what = [r.shared ? 'the shared settings and reminders' : null, restored.length ? `the stars, hidden events, categories and checklist of ${listText(restored)}` : null].filter(Boolean);
    $('backup-result').replaceChildren(h('p', { text: saved ? `Restored: ${what.join(', and ')}.` : 'Restored for this visit, but this browser is not saving right now, so it lasts only until the page is closed.' }));
    $('backup-check').focus();
  }

  $('backup-in').addEventListener('input', () => { if (pendingBackup || $('backup-result').childNodes.length) { pendingBackup = null; $('backup-result').replaceChildren(); } });
  $('backup-file').addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = ''; // the same file can be opened again
    if (!file) return;
    if (file.size > Backup.MAX_CHARS * 4) { $('backup-result').replaceChildren(h('p', { class: 'backup-error', text: `${Backup.ERRORS['too-big']} Nothing was changed.` })); return; }
    let text = '';
    try { text = await file.text(); } catch (e) { $('backup-result').replaceChildren(h('p', { class: 'backup-error', text: 'That file could not be read. Nothing was changed.' })); return; }
    $('backup-in').value = text.length > Backup.MAX_CHARS ? '' : text;
    checkBackup(text);
  });

  // ---- Footer, About and the untracked list ----

  function renderMeta() {
    const m = DATA.meta, L = CONFIG.links;
    const links = [];
    if (L.labs) links.push(h('a', { href: L.labs, text: 'RadMage Labs' }));
    if (L.github) links.push(h('a', { href: L.github, target: '_blank', rel: 'noopener', text: 'GitHub' }));
    links.push(h('button', { type: 'button', class: 'link-btn', id: 'share-btn', text: 'Share' }));
    links.push(h('button', { type: 'button', class: 'link-btn', id: 'backup-btn', 'aria-haspopup': 'dialog', text: 'Back up settings' }));
    links.push(h('button', { type: 'button', class: 'link-btn', 'data-streamer': true, 'aria-haspopup': 'dialog', text: 'Streamer Mode' }));
    if (L.streamerTools) links.push(h('a', { href: L.streamerTools, text: 'Streamer Tools' }));
    if (L.feedback) links.push(h('a', { href: L.feedback, target: '_blank', rel: 'noopener', text: 'Feedback' }));
    if (L.coffee) links.push(h('a', { href: L.coffee, target: '_blank', rel: 'noopener', text: 'Buy me a coffee' }));
    $('footer-links').replaceChildren(...links);
    if (!L.labs) $('labs-link').removeAttribute('href');
    $('revision').textContent = `Schedule data r${m.datasetRevision} · patch ${m.patch} · reviewed ${isoDay(m.reviewedOn)}`;
    const predicted = EVENTS.filter((e) => e.status === 'predicted').length;
    // Confirmed events whose start time is predicted in one region (Europe's holidays, one Americas bonus week).
    const timeIn = (r) => EVENTS.filter((e) => e.status === 'confirmed' && e.schedules[r] && e.schedules[r].status === 'predicted').length;
    const eu = timeIn('eu'), us = timeIn('us');
    const head = `Schedule data r${m.datasetRevision}, reviewed ${isoDay(m.reviewedOn)} for patch ${m.patch} (game build ${m.clientBuild}), covering dates through ${isoDay(m.coversUntil)}. `;
    // An edition whose regions read the game's calendar on a server clock says which clock, and how sure that is.
    const clocks = DATA.regions.filter((x) => x.serverZone && x.serverZone.name);
    // What is known only by date, and a launch Blizzard gave itself, do not rest on that clock.
    const byDate = EVENTS.filter((e) => Object.values(e.schedules).every((s) => s.type === 'days')), launched = EVENTS.filter((e) => e.live);
    const named = (label, list) => (list.length ? ` ${label}: ${list.map((e) => e.name).join(', ')}.` : '');
    $('about-data').textContent = clocks.length
      ? head + `${EVENTS.length} events, ${EVENTS.length - byDate.length - launched.length} of them on the dates and hours of the game's own calendar data, which gives them in server time. This page reads that as ${clocks.map((x) => `${x.serverZone.name} (${x.name})`).join(' and ')}`
        + `${clocks.every((x) => x.serverZone.status === 'predicted') ? ', from what players have seen; Blizzard has not said, so each of those is a Predicted time' : ''}.${named('Known only by date, with no hour', byDate)}${named('From Blizzard, to the minute', launched)} Each event says why, names its source and the date it was last checked.`
      : head + `${EVENTS.length} events: ${EVENTS.length - predicted} confirmed and ${predicted} predicted. For ${eu} of the confirmed ones the start time on European realms is predicted${us ? `, and for ${us} the start time on the Americas' realms` : ''}. Each one names its source and the date it was last checked.`;
    if (!RETAIL) $('about-intro').textContent = `A ${m.game} dashboard for scheduled events: what is in its scheduled window now and what starts next, in your local time. ${resetsKnownIn(DATA) ? '' : knownReset(resets().weekly) ? 'Its daily reset time is not published, so this page does not count down to it.' : 'Its daily and weekly reset times are not published, so this page does not count down to them.'}`.trim();
    $('untracked').textContent = DATA.untracked.length
      ? 'Not shown as times, because no verified schedule exists: ' + DATA.untracked.map((u) => `${u.name} (${u.reason})`).join('; ') + '.'
      : '';
  }

  // ---- News (isolated: nothing here can stop the timers) ----

  // Open by default, under the resets. Saved headlines show at once; a newer copy is asked for only
  // after the dashboard has drawn, and never while news is collapsed. The list is rebuilt only when
  // the headlines or a news setting change, never on the one-second tick.
  let newsState = { items: [], fetchedAt: null, status: 'idle' };
  function renderNews() {
    try {
      const open = !prefs.newsCollapsed, toggle = $('news-toggle'), more = $('news-all');
      toggle.textContent = open ? 'Collapse' : 'Show news';
      toggle.setAttribute('aria-expanded', String(open));
      $('news').classList.toggle('is-collapsed', !open);
      $('news-body').hidden = !open;
      if (!open) { more.hidden = true; return; }
      const when = newsState.fetchedAt ? new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(newsState.fetchedAt) : '';
      const home = h('a', { href: News.BLIZZARD_NEWS, target: '_blank', rel: 'noopener noreferrer', text: 'Blizzard News' });
      const note = {
        idle: [], loading: ['Loading headlines...'],
        ok: ['From ', home, `, updated ${when}.`],
        stale: [`Blizzard did not answer; these are the headlines saved ${when}. `, home],
        failed: ['Headlines cannot load here. Read them on ', home, '.'],
      }[newsState.status];
      $('news-note').replaceChildren(...note);
      const all = News.visible(newsState.items, prefs.newsShop);
      const rows = News.shown(newsState.items, prefs.newsShop, prefs.newsAll).map((i) => h('li', {},
        i.dateMs ? h('time', { datetime: new Date(i.dateMs).toISOString(), text: formats().newsDay.format(i.dateMs) }) : h('span', { class: 'no-date' }),
        h('a', { href: i.link, target: '_blank', rel: 'noopener noreferrer' }, i.title, h('span', { class: 'sr-only', text: ' (opens a new tab)' })),
        i.category ? h('span', { class: 'cat', text: i.category }) : null));
      // While the first copy loads, three empty lines hold the space so nothing below jumps.
      if (!rows.length && newsState.status === 'loading') for (let n = 0; n < News.PREVIEW; n++) rows.push(h('li', { class: 'ph', 'aria-hidden': 'true' }));
      $('news-list').replaceChildren(...rows);
      more.hidden = all.length <= News.PREVIEW;
      more.textContent = prefs.newsAll ? 'Show fewer' : `Show all ${all.length}`;
      more.setAttribute('aria-expanded', String(prefs.newsAll));
      // Store posts are left out by default; the button says how many and brings them back.
      const shop = newsState.items.slice(0, News.KEEP_ITEMS).filter(News.isShop).length;
      $('news-shop').hidden = !shop && !prefs.newsShop;
      $('news-shop').textContent = prefs.newsShop ? 'Hide shop posts' : `Show ${shop} shop ${shop === 1 ? 'post' : 'posts'}`;
      $('news-shop').setAttribute('aria-pressed', String(prefs.newsShop));
    } catch (e) { /* the news section never breaks the page */ }
  }

  /** Only where config.js says news.json is passed through; elsewhere it would only ever be a 404. */
  const newsHere = () => News.canAsk(location.protocol, location.hostname, CONFIG.newsHosts);

  /** The saved copy, shown before anything is asked for (it may be old; loadNews decides). */
  function seedNews() {
    try {
      const cache = News.sanitizeCache(Store.read(storage, 'news'));
      if (cache) newsState = { items: cache.items, fetchedAt: cache.fetchedAt, status: 'ok' };
      // With nothing saved, the first paint already holds the space the headlines will take.
      else newsState.status = newsHere() ? 'loading' : 'failed';
    } catch (e) { /* no saved copy */ }
  }

  let newsBusy = false, newsTried = -Infinity;
  /** The first load waits until the browser is idle after drawing the dashboard. */
  function scheduleNews() {
    if (prefs.newsCollapsed) return;
    newsTried = Date.now();
    const go = () => loadNews();
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(go, { timeout: 1500 });
    else setTimeout(go, 200);
  }

  async function loadNews() {
    if (newsBusy || prefs.newsCollapsed) return;
    newsBusy = true;
    newsTried = Date.now();
    try {
      const cache = News.sanitizeCache(Store.read(storage, 'news'));
      if (cache) newsState = { items: cache.items, fetchedAt: cache.fetchedAt, status: 'ok' };
      if (cache && News.isFresh(cache, Date.now())) { renderNews(); return; }
      if (!newsHere()) { newsState.status = newsState.items.length ? 'stale' : 'failed'; renderNews(); return; }
      newsState.status = newsState.items.length ? 'ok' : 'loading'; renderNews();
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), News.TIMEOUT_MS);
      let items = [];
      try {
        const res = await fetch(News.NEWS_PATH, { credentials: 'omit', cache: 'no-store', signal: ctl.signal });
        if (res.ok) items = News.parseNews(await res.json());
      } finally { clearTimeout(timer); }
      if (items.length) {
        const fresh = { fetchedAt: Date.now(), items };
        Store.write(storage, 'news', fresh);
        newsState = { items, fetchedAt: fresh.fetchedAt, status: 'ok' };
      } else newsState.status = newsState.items.length ? 'stale' : 'failed';
    } catch (e) {
      newsState.status = newsState.items.length ? 'stale' : 'failed';
    } finally { newsBusy = false; }
    renderNews();
  }

  // ---- Clock check against this site's own address (skipped when opened from a file) ----

  async function sampleClock() {
    const url = new URL(location.href);
    url.hash = '';
    url.searchParams.set('clock', String(Date.now()));
    const sentMs = Date.now();
    const res = await fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'omit' });
    return { sentMs, receivedMs: Date.now(), date: res.headers.get('Date'), age: res.headers.get('Age') };
  }
  let clockBusy = false, lastCheck = -Infinity;
  async function checkClock(minGapMs) {
    if (!/^https?:$/.test(location.protocol) || clockBusy || performance.now() - lastCheck < (minGapMs || 0)) return;
    clockBusy = true; lastCheck = performance.now();
    const before = clockOffset;
    try {
      const first = await sampleClock();
      await new Promise((ok) => setTimeout(ok, Clock.SAMPLE_GAP_MS));
      const est = Clock.estimateClock([first, await sampleClock()]);
      clockOffset = est ? est.offsetMs : 0;
      const n = $('clock-notice');
      n.hidden = !(est && est.applied);
      if (est && est.applied) n.textContent = `Your device clock is ${S.duration(Math.abs(est.offsetMs))} ${est.offsetMs > 0 ? 'slow' : 'fast'}; the times here are corrected for it.`;
    } catch (e) { /* no correction: the device clock is used as it is */ }
    finally { clockBusy = false; }
    if (clockOffset !== before) render(true);
  }

  // ---- Ticking: in step with whole seconds; recheck the clock after sleep or a clock change ----

  let timer = 0, lastWall = Date.now(), lastSteady = performance.now();
  function tick() {
    const wall = Date.now(), steady = performance.now();
    const resumed = Clock.detectResume(lastWall, lastSteady, wall, steady);
    if (resumed) checkClock(resumed === 'clock-jump' ? 5000 : 60000);
    lastWall = wall; lastSteady = steady;
    render(Boolean(resumed));
    checkReminders(nowMs()); // after sleep or a clock change too: what has started is never shown late
    refreshUpcoming(nowMs(), Boolean(resumed)); // the open Reminders dialog follows the clock
    refreshDetails(nowMs(), Boolean(resumed)); // and so do open event details
    if (!prefs.newsCollapsed && Date.now() - newsTried > News.REFRESH_MS) loadNews();
    timer = setTimeout(tick, 1000 - (nowMs() % 1000) + 5);
  }
  document.addEventListener('visibilitychange', () => { clearTimeout(timer); tick(); });

  // ---- Streamer Mode (overlays for OBS): its files load the first time it is opened and cost nothing before that ----

  const STREAMER_FILES = ['js/streamer-core.js', 'js/streamer-source.js', 'js/streamer-dialog.js'];
  let streamer = null;
  function loadStreamer() {
    const load = (src) => new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = `${src}?v=${APP_VERSION}`; s.onload = ok; s.onerror = () => fail(new Error(src));
      document.head.append(s);
    });
    return STREAMER_FILES.reduce((before, src) => before.then(() => load(src)), Promise.resolve())
      .then(() => window.StreamerDialog.create({ source: window.StreamerSource, now: nowMs, options: () => ({ region: region(), edition: EDITION }) }));
  }
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest && ev.target.closest('[data-streamer]');
    if (!b) return;
    try { (await (streamer = streamer || loadStreamer())).open(b); } catch (e) {
      streamer = null; // a dropped connection: the next press tries again
      toast('Streamer Mode did not load. Check your connection and try again.');
    }
  });

  applyLink(false); // a share link's region and event, before the first drawing
  syncControls();
  renderMeta();
  seedNews();
  renderNews();
  render(true);
  scheduleNews(); // before the first tick, so the tick does not ask for news ahead of the dashboard
  tick();
  checkClock(0);
  setInterval(() => checkClock(60000), 6 * 3600000);
})();
