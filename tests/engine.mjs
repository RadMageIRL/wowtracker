// Engine tests: the schedule math in js/schedule.js against instants worked out by hand from the
// published daylight-saving dates (US: 2026-03-08 and 2026-11-01; EU: 2026-03-29 and 2026-10-25),
// never against the engine's own output. Run by tests/run.mjs.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const S = createRequire(import.meta.url)('../js/schedule.js');
const utc = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');
const MIN = 60000, HOUR = 3600000, DAY = 86400000;

export function engineTests(test) {
  // ---- Zones ----

  test('wall times in Los Angeles map to UTC on both sides of the 2026 US changes', () => {
    assert.equal(iso(S.wallToUtc('America/Los_Angeles', 2026, 3, 7, 8, 0)), '2026-03-07T16:00:00Z'); // PST, UTC-8
    assert.equal(iso(S.wallToUtc('America/Los_Angeles', 2026, 3, 9, 8, 0)), '2026-03-09T15:00:00Z'); // PDT, UTC-7
    assert.equal(iso(S.wallToUtc('America/Los_Angeles', 2026, 10, 31, 8, 0)), '2026-10-31T15:00:00Z');
    assert.equal(iso(S.wallToUtc('America/Los_Angeles', 2026, 11, 2, 8, 0)), '2026-11-02T16:00:00Z');
  });

  test('a skipped wall time (02:30 on 2026-03-08 in Los Angeles) lands after the jump, at 03:30 PDT', () => {
    assert.equal(iso(S.wallToUtc('America/Los_Angeles', 2026, 3, 8, 2, 30)), '2026-03-08T10:30:00Z');
  });

  test('a repeated wall time (01:30 on 2026-11-01 in Los Angeles) is the first one, 01:30 PDT', () => {
    assert.equal(iso(S.wallToUtc('America/Los_Angeles', 2026, 11, 1, 1, 30)), '2026-11-01T08:30:00Z');
  });

  test('Paris wall times follow CET and CEST, including the repeated 02:30 on 2026-10-25', () => {
    assert.equal(iso(S.wallToUtc('Europe/Paris', 2026, 3, 28, 5, 0)), '2026-03-28T04:00:00Z');
    assert.equal(iso(S.wallToUtc('Europe/Paris', 2026, 3, 30, 5, 0)), '2026-03-30T03:00:00Z');
    assert.equal(iso(S.wallToUtc('Europe/Paris', 2026, 10, 25, 2, 30)), '2026-10-25T00:30:00Z');
  });

  test('offsets read from the zone database: -420/-480 in Los Angeles, +330 in Kolkata, +630/+660 at Lord Howe', () => {
    assert.equal(S.offsetMin('America/Los_Angeles', utc('2026-07-01T00:00:00Z')), -420);
    assert.equal(S.offsetMin('America/Los_Angeles', utc('2026-12-01T00:00:00Z')), -480);
    assert.equal(S.offsetMin('Asia/Kolkata', utc('2026-12-01T00:00:00Z')), 330);
    assert.equal(S.offsetMin('Australia/Lord_Howe', utc('2026-07-01T00:00:00Z')), 630);
    assert.equal(S.offsetMin('Australia/Lord_Howe', utc('2026-12-01T00:00:00Z')), 660);
    assert.equal(S.offsetMin('UTC', utc('2026-12-01T00:00:00Z')), 0);
  });

  // ---- Resets ----

  const weeklyUtc = { type: 'weekly', weekday: 2, time: '15:00', zone: 'UTC' };
  const dailyUtc = { type: 'daily', time: '15:00', zone: 'UTC' };
  const weeklyLa = { type: 'weekly', weekday: 2, time: '08:00', zone: 'America/Los_Angeles' };

  test('a weekly reset fixed in UTC stays at 15:00 UTC across the US change', () => {
    assert.equal(iso(S.nextReset(weeklyUtc, utc('2026-10-28T01:00:00Z'))), '2026-11-03T15:00:00Z');
    assert.equal(iso(S.nextReset(weeklyUtc, utc('2026-11-03T15:00:00Z'))), '2026-11-10T15:00:00Z');
    assert.equal(iso(S.previousReset(weeklyUtc, utc('2026-10-28T01:00:00Z'))), '2026-10-27T15:00:00Z');
  });

  test('a weekly reset fixed in Los Angeles time moves from 15:00 to 16:00 UTC when PDT ends', () => {
    assert.equal(iso(S.nextReset(weeklyLa, utc('2026-10-28T00:00:00Z'))), '2026-11-03T16:00:00Z');
    assert.equal(iso(S.previousReset(weeklyLa, utc('2026-10-28T00:00:00Z'))), '2026-10-27T15:00:00Z');
  });

  test('reset boundaries: one millisecond before is still "next", the instant itself is "previous"', () => {
    const t = utc('2026-10-27T15:00:00Z');
    assert.equal(iso(S.nextReset(weeklyUtc, t - 1)), '2026-10-27T15:00:00Z');
    assert.equal(iso(S.nextReset(weeklyUtc, t)), '2026-11-03T15:00:00Z');
    assert.equal(iso(S.previousReset(weeklyUtc, t)), '2026-10-27T15:00:00Z');
    assert.equal(iso(S.previousReset(weeklyUtc, t - 1)), '2026-10-20T15:00:00Z');
    assert.equal(iso(S.nextReset(dailyUtc, t)), '2026-10-28T15:00:00Z');
    assert.equal(iso(S.nextReset(dailyUtc, t - 1)), '2026-10-27T15:00:00Z');
  });

  test('every daily reset in a 400-day sweep is exactly one day after the last (UTC rule)', () => {
    let t = utc('2026-01-01T00:00:00Z');
    let prev = S.nextReset(dailyUtc, t);
    for (let i = 0; i < 400; i++) {
      const next = S.nextReset(dailyUtc, prev);
      assert.equal(next - prev, DAY, iso(prev));
      prev = next;
    }
  });

  test('a monthly reset on day 1 lands on the first of each month, including after a 31-day month', () => {
    const m = { type: 'monthly', day: 1, time: '15:00', zone: 'UTC' };
    assert.equal(iso(S.nextReset(m, utc('2026-10-28T00:00:00Z'))), '2026-11-01T15:00:00Z');
    assert.equal(iso(S.nextReset(m, utc('2026-12-01T15:00:00Z'))), '2027-01-01T15:00:00Z');
    assert.equal(iso(S.nextReset(m, utc('2027-01-31T23:00:00Z'))), '2027-02-01T15:00:00Z');
    assert.equal(iso(S.previousReset(m, utc('2026-10-28T00:00:00Z'))), '2026-10-01T15:00:00Z');
  });

  // ---- Windows ----

  const dates = { type: 'dates', windows: [
    { start: '2026-10-18T17:00:00Z', end: '2026-11-01T17:00:00Z' },
    { start: '2026-12-16T18:00:00Z', end: '2027-01-02T18:00:00Z' },
  ] };

  test('dated windows are half-open: on at the start instant, off at the end instant', () => {
    assert.equal(S.currentWindow(dates, utc('2026-10-18T17:00:00Z') - 1), null);
    assert.equal(iso(S.currentWindow(dates, utc('2026-10-18T17:00:00Z')).start), '2026-10-18T17:00:00Z');
    assert.ok(S.currentWindow(dates, utc('2026-11-01T17:00:00Z') - 1));
    assert.equal(S.currentWindow(dates, utc('2026-11-01T17:00:00Z')), null);
  });

  test('a window that ends exactly when a range starts is not in that range (a reset week does not list last week)', () => {
    assert.deepEqual(S.windows(dates, utc('2026-11-01T17:00:00Z'), utc('2026-11-08T17:00:00Z')), []);
    assert.equal(S.windows(dates, utc('2026-11-01T17:00:00Z') - 1, utc('2026-11-08T17:00:00Z')).length, 1);
  });

  test('dated windows overlapping a range are all returned in order, and none outside it', () => {
    assert.deepEqual(S.windows(dates, utc('2026-10-01T00:00:00Z'), utc('2027-02-01T00:00:00Z')).map((w) => iso(w.start)), ['2026-10-18T17:00:00Z', '2026-12-16T18:00:00Z']);
    assert.deepEqual(S.windows(dates, utc('2026-11-02T00:00:00Z'), utc('2026-12-01T00:00:00Z')), []);
  });

  const dmf = { type: 'monthlyNth', n: 1, weekday: 0, time: '00:01', zone: 'America/Los_Angeles', durationMin: 7 * 1440 };

  test('the first Sunday of each month, from November 2026 to March 2027', () => {
    const w = S.windows(dmf, utc('2026-10-28T00:00:00Z'), utc('2027-03-31T00:00:00Z'));
    assert.deepEqual(w.map((x) => iso(x.start)), [
      '2026-11-01T07:01:00Z', // Sun Nov 1, still PDT at 00:01
      '2026-12-06T08:01:00Z', // PST from here
      '2027-01-03T08:01:00Z',
      '2027-02-07T08:01:00Z',
      '2027-03-07T08:01:00Z', // the US change is a week later, on 2027-03-14
    ]);
    assert.ok(w.every((x) => x.end - x.start === 7 * DAY));
  });

  test('a month that starts on a Sunday uses the 1st; a first-Sunday window open across a month end is still found', () => {
    const feb = S.windows(dmf, utc('2026-02-01T00:00:00Z'), utc('2026-02-02T00:00:00Z'));
    assert.equal(iso(feb[0].start), '2026-02-01T08:01:00Z'); // 2026-02-01 is a Sunday
    const spanning = { type: 'monthlyNth', n: 1, weekday: 0, time: '00:01', zone: 'UTC', durationMin: 7 * 1440 };
    // 2026-03-01 is a Sunday; that window runs to 2026-03-08.
    assert.equal(iso(S.currentWindow(spanning, utc('2026-03-07T12:00:00Z')).start), '2026-03-01T00:01:00Z');
  });

  const every = { type: 'every', periodMin: 60, offsetMin: 0, durationMin: 15 };

  test('an hourly 15-minute window: open at :00, closed at :15, and the next one at the hour', () => {
    const t = utc('2026-10-28T10:00:00Z');
    assert.equal(S.currentWindow(every, t - 1), null);
    assert.equal(iso(S.currentWindow(every, t).start), '2026-10-28T10:00:00Z');
    assert.equal(S.currentWindow(every, t + 15 * MIN), null);
    assert.ok(S.currentWindow(every, t + 15 * MIN - 1));
    assert.deepEqual(S.windows(every, t + 20 * MIN, t + 3 * HOUR).map((w) => iso(w.start)), ['2026-10-28T11:00:00Z', '2026-10-28T12:00:00Z']);
  });

  test('a first-Sunday rule respects until: no window starts at or after it', () => {
    const bounded = Object.assign({}, dmf, { until: '2027-01-03T08:01:00Z' });
    assert.deepEqual(S.windows(bounded, utc('2026-10-28T00:00:00Z'), utc('2027-06-01T00:00:00Z')).map((x) => iso(x.start)), ['2026-11-01T07:01:00Z', '2026-12-06T08:01:00Z']);
  });

  test('"every" respects from and until', () => {
    const bounded = Object.assign({}, every, { from: '2026-10-28T10:00:00Z', until: '2026-10-28T12:00:00Z' });
    assert.deepEqual(S.windows(bounded, utc('2026-10-28T00:00:00Z'), utc('2026-10-29T00:00:00Z')).map((w) => iso(w.start)), ['2026-10-28T10:00:00Z', '2026-10-28T11:00:00Z']);
  });

  // ---- Happening now and Coming up ----

  const ev = (id, schedules, name) => ({ id, name: name || id, schedules });
  const A = ev('a', { us: dates });
  const B = ev('b', { us: dmf, eu: Object.assign({}, dmf, { zone: 'Europe/Paris' }) });
  const C = ev('c', { eu: dates });

  test('overlapping events are all happening, soonest to end first, and only in their regions', () => {
    const t = utc('2026-11-01T12:00:00Z'); // inside A (ends 17:00 Nov 1) and B (Nov 1-8)
    assert.deepEqual(S.happening([B, A, C], 'us', t).map((i) => i.event.id), ['a', 'b']);
    assert.deepEqual(S.happening([B, A, C], 'eu', t).map((i) => i.event.id), ['c', 'b']);
  });

  test('Coming up lists starts strictly after now and up to the span, inclusive', () => {
    const start = utc('2026-11-01T07:01:00Z');
    assert.deepEqual(S.upcoming([B], 'us', start, DAY), []); // starting right now is Happening, not Coming up
    assert.deepEqual(S.upcoming([B], 'us', start - 1, DAY).map((i) => iso(i.start)), ['2026-11-01T07:01:00Z']);
    assert.deepEqual(S.upcoming([B], 'us', start - HOUR, HOUR).map((i) => iso(i.start)), ['2026-11-01T07:01:00Z']);
    assert.deepEqual(S.upcoming([B], 'us', start - HOUR - 1, HOUR), []);
  });

  test('the next window of each event, one per event, soonest first', () => {
    const t = utc('2026-10-28T00:00:00Z');
    assert.deepEqual(S.nextOf([A, B], 'us', t, 90 * DAY).map((i) => `${i.event.id} ${iso(i.start)}`), ['b 2026-11-01T07:01:00Z', 'a 2026-12-16T18:00:00Z']);
  });

  test('an event with no schedule in the region is never listed', () => {
    const t = utc('2026-10-20T00:00:00Z');
    assert.deepEqual(S.happening([C], 'us', t), []);
    assert.deepEqual(S.upcoming([C], 'us', t, 90 * DAY), []);
    assert.equal(S.scheduleFor(C, 'us'), null);
  });

  // ---- Rotations: a name for each window of a repeating schedule ----

  test('a rotation names each window in turn from its offset, wraps both ways, and leaves schedules without one unnamed', () => {
    const names = { list: ['A', 'B', 'C'], everyMin: 30, offsetMin: 0, shift: 0 };
    const s = { type: 'every', periodMin: 30, offsetMin: 0, durationMin: 10, names };
    const ws = S.windows(s, 0, 4 * 30 * MIN);
    assert.deepEqual(ws.map((w) => [w.start / MIN, w.end / MIN, w.name]), [[0, 10, 'A'], [30, 40, 'B'], [60, 70, 'C'], [90, 100, 'A']]);
    assert.equal(S.rotationName(names, -30 * MIN), 'C', 'before the offset it counts backwards');
    assert.equal(S.rotationName(names, -90 * MIN), 'A');
    assert.equal(S.rotationName({ ...names, shift: 2 }, 0), 'C');
    // A slower rotation over a faster schedule: the name holds for every window of its step.
    const weekly = { type: 'every', periodMin: 60, offsetMin: 0, durationMin: 10, names: { list: ['X', 'Y'], everyMin: 180, offsetMin: 120, shift: 0 } };
    assert.deepEqual(S.windows(weekly, 0, 6 * HOUR).map((w) => w.name), ['Y', 'Y', 'X', 'X', 'X', 'Y']);
    assert.deepEqual(S.windows({ ...s, names: undefined }, 0, 31 * MIN).map((w) => 'name' in w), [false, false]);
    assert.equal(S.currentWindow(s, 35 * MIN).name, 'B');
    assert.equal(S.upcoming([{ id: 'r', name: 'R', schedules: { us: s } }], 'us', 0, 60 * MIN)[0].name, 'B', 'upcoming carries the name');
  });

  // ---- Display helpers ----

  test('durations read as seconds, minutes, hours or days and never go negative', () => {
    assert.equal(S.duration(45000), '45s');
    assert.equal(S.duration(12 * MIN + 5000), '12m 05s');
    assert.equal(S.duration(HOUR + 5 * MIN + 59000), '1h 05m');
    assert.equal(S.duration(2 * DAY + 4 * HOUR + 59 * MIN), '2d 4h');
    assert.equal(S.duration(-5000), '0s');
  });

  test('Today and Tomorrow follow the calendar of the display zone, not UTC', () => {
    const now = utc('2026-10-28T03:00:00Z'); // 8 PM Oct 27 in Los Angeles, 03:00 Oct 28 UTC
    assert.equal(S.dayLabel(utc('2026-10-28T06:00:00Z'), now, 'America/Los_Angeles'), 'Today');
    assert.equal(S.dayLabel(utc('2026-10-28T08:00:00Z'), now, 'America/Los_Angeles'), 'Tomorrow');
    assert.equal(S.dayLabel(utc('2026-10-28T08:00:00Z'), now, 'UTC'), 'Today');
    assert.equal(S.dayLabel(utc('2026-10-29T00:00:00Z'), now, 'UTC'), 'Tomorrow');
    assert.equal(S.dayLabel(utc('2026-10-29T07:00:00Z'), now, 'America/Los_Angeles', 'en-US'), 'Thursday, Oct 29'); // two days on: a weekday, not Tomorrow
    assert.equal(S.dayKey(utc('2026-10-28T06:59:59Z'), 'America/Los_Angeles'), '2026-10-27');
    assert.equal(S.dayKey(utc('2026-10-28T07:00:00Z'), 'America/Los_Angeles'), '2026-10-28');
  });

  // The Weekly overview's span text, written as the page writes it in English.
  const fmtIn = (zone) => {
    const f = { full: new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), time: new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }) };
    return (ms, kind) => f[kind].format(ms);
  };
  const span = (zone, from, to, start, end) => S.weekSpanText({ start: utc(start), end: utc(end) }, utc(from), utc(to), zone, fmtIn(zone)).replace(/ /g, ' ');
  test('the Weekly overview names the date of each end: a week-long bonus event no longer reads "Wed 5:00 AM to Wed 4:00 AM"', () => {
    const eu = ['Europe/Berlin', '2026-11-11T04:00:00Z', '2026-11-18T04:00:00Z'];
    assert.equal(span(...eu, '2026-11-11T04:00:00Z', '2026-11-18T03:00:00Z'), 'Wed, Nov 11, 5:00 AM to Wed, Nov 18, 4:00 AM');
    assert.equal(span(...eu, '2026-11-11T04:00:00Z', '2026-11-18T04:00:00Z'), 'all week', 'exactly the column');
    assert.equal(span(...eu, '2026-11-01T09:00:00Z', '2026-11-25T09:00:00Z'), 'all week', 'longer than the column');
    assert.equal(span(...eu, '2026-11-01T09:00:00Z', '2026-11-13T09:00:00Z'), 'until Fri, Nov 13, 10:00 AM', 'began in an earlier week');
    assert.equal(span(...eu, '2026-11-16T09:00:00Z', '2026-11-30T09:00:00Z'), 'from Mon, Nov 16, 10:00 AM', 'runs into the next week');
    assert.equal(span(...eu, '2026-11-12T04:00:00Z', '2026-11-18T04:00:00Z'), 'Thu, Nov 12, 5:00 AM to Wed, Nov 18, 5:00 AM', 'ends at the column\'s end');
  });
  test('the Weekly overview: within one day the date is said once; across midnight both dates; an end at midnight is the next day\'s', () => {
    const eu = ['Europe/Berlin', '2026-11-11T04:00:00Z', '2026-11-18T04:00:00Z'];
    assert.equal(span(...eu, '2026-11-15T13:00:00Z', '2026-11-15T15:00:00Z'), 'Sun, Nov 15, 2:00 PM to 4:00 PM');
    assert.equal(span(...eu, '2026-11-14T22:30:00Z', '2026-11-15T00:30:00Z'), 'Sat, Nov 14, 11:30 PM to Sun, Nov 15, 1:30 AM');
    assert.equal(span(...eu, '2026-11-14T21:00:00Z', '2026-11-14T23:00:00Z'), 'Sat, Nov 14, 10:00 PM to Sun, Nov 15, 12:00 AM');
    assert.equal(span(...eu, '2026-11-11T23:00:00Z', '2026-11-12T23:00:00Z'), 'Thu, Nov 12, 12:00 AM to Fri, Nov 13, 12:00 AM', 'a whole day, never "12:00 AM to 12:00 AM"');
    // The same instants read in Sydney fall on other days: the reader's own calendar decides.
    assert.equal(span('Australia/Sydney', '2026-11-11T04:00:00Z', '2026-11-18T04:00:00Z', '2026-11-14T21:00:00Z', '2026-11-14T23:00:00Z'), 'Sun, Nov 15, 8:00 AM to 10:00 AM');
  });
  test('the Weekly overview across daylight saving: the local hours on each side of the change, in a week that holds it', () => {
    const us = ['America/Chicago', '2026-10-27T15:00:00Z', '2026-11-03T15:00:00Z'];
    assert.equal(span(...us, '2026-10-31T23:00:00Z', '2026-11-01T12:00:00Z'), 'Sat, Oct 31, 6:00 PM to Sun, Nov 1, 6:00 AM', 'CDT to CST');
    assert.equal(span(...us, '2026-11-01T07:00:00Z', '2026-11-08T07:00:00Z'), 'from Sun, Nov 1, 1:00 AM', 'the Faire opens at the change');
    assert.equal(span(...us, '2026-10-27T15:00:00Z', '2026-11-03T14:00:00Z'), 'Tue, Oct 27, 10:00 AM to Tue, Nov 3, 8:00 AM', 'a bonus week: 10 AM CDT to 8 AM CST');
    const eu = ['Europe/Paris', '2027-03-24T04:00:00Z', '2027-03-31T04:00:00Z'];
    assert.equal(span(...eu, '2027-03-24T04:00:00Z', '2027-03-31T03:00:00Z'), 'Wed, Mar 24, 5:00 AM to Wed, Mar 31, 5:00 AM', 'CET to CEST: the same wall hour, a week less an hour');
    assert.equal(span(...eu, '2027-03-27T23:30:00Z', '2027-03-28T01:30:00Z'), 'Sun, Mar 28, 12:30 AM to 3:30 AM', 'across the skipped hour, one day');
  });

  // The quick filters' Today and This week.
  const range = (r) => r.map((t) => new Date(t).toISOString().replace('.000Z', 'Z'));
  test('Today is the reader\'s calendar day, midnight to midnight on their own clock: 25 hours when clocks go back, 23 when they go forward', () => {
    assert.deepEqual(range(S.dayRange(utc('2026-11-10T18:00:00Z'), 'America/Chicago')), ['2026-11-10T06:00:00Z', '2026-11-11T06:00:00Z']);
    assert.deepEqual(range(S.dayRange(utc('2026-11-10T05:59:59Z'), 'America/Chicago')), ['2026-11-09T06:00:00Z', '2026-11-10T06:00:00Z'], 'a second before midnight is still yesterday');
    assert.deepEqual(range(S.dayRange(utc('2026-11-10T06:00:00Z'), 'America/Chicago')), ['2026-11-10T06:00:00Z', '2026-11-11T06:00:00Z'], 'midnight itself is today');
    assert.deepEqual(range(S.dayRange(utc('2026-11-01T12:00:00Z'), 'America/Chicago')), ['2026-11-01T05:00:00Z', '2026-11-02T06:00:00Z']);
    assert.deepEqual(range(S.dayRange(utc('2027-03-14T12:00:00Z'), 'America/Chicago')), ['2027-03-14T06:00:00Z', '2027-03-15T05:00:00Z']);
    assert.deepEqual(range(S.dayRange(utc('2026-10-25T12:00:00Z'), 'Europe/Paris')), ['2026-10-24T22:00:00Z', '2026-10-25T23:00:00Z']);
    assert.deepEqual(range(S.dayRange(utc('2026-11-10T23:30:00Z'), 'UTC')), ['2026-11-10T00:00:00Z', '2026-11-11T00:00:00Z']);
    assert.deepEqual(range(S.dayRange(utc('2026-11-10T23:30:00Z'), 'Australia/Sydney')), ['2026-11-10T13:00:00Z', '2026-11-11T13:00:00Z']);
  });

  test('This week is the week of a weekly rule that holds now: from the reset at or before it to the next one', () => {
    const us = { type: 'weekly', weekday: 2, time: '15:00', zone: 'UTC' };
    assert.deepEqual(range(S.weekRange(us, utc('2026-11-10T18:00:00Z'))), ['2026-11-10T15:00:00Z', '2026-11-17T15:00:00Z']);
    assert.deepEqual(range(S.weekRange(us, utc('2026-11-10T15:00:00Z'))), ['2026-11-10T15:00:00Z', '2026-11-17T15:00:00Z'], 'the reset instant starts a week');
    assert.deepEqual(range(S.weekRange(us, utc('2026-11-10T14:59:59Z'))), ['2026-11-03T15:00:00Z', '2026-11-10T15:00:00Z']);
    // A calendar week (Monday to Monday on the reader's clock) across the European change of October 25, 2026: 169 hours.
    const monday = { type: 'weekly', weekday: 1, time: '00:00', zone: 'Europe/Paris' };
    assert.deepEqual(range(S.weekRange(monday, utc('2026-10-22T12:00:00Z'))), ['2026-10-18T22:00:00Z', '2026-10-25T23:00:00Z']);
  });
  // What open event details follow: where a window stands, and the next moment that changes.
  test('a window is before its start, on from the start itself until the end, and after from the end itself; no window has no phase', () => {
    const w = { start: utc('2026-11-08T20:30:00Z'), end: utc('2026-11-08T21:00:00Z') };
    assert.equal(S.phase(w, w.start - 1), 'before');
    assert.equal(S.phase(w, w.start), 'on', 'the start instant is already on');
    assert.equal(S.phase(w, w.end - 1), 'on');
    assert.equal(S.phase(w, w.end), 'after', 'the end instant is already after');
    assert.equal(S.phase(null, w.start), 'none');
  });

  test('the next moment something changes is the first start or end still ahead, never one at or behind now, across several windows and missing ones', () => {
    const a = { start: utc('2026-11-08T20:30:00Z'), end: utc('2026-11-08T21:00:00Z') };
    const b = { start: utc('2026-11-08T13:00:00Z'), end: utc('2026-11-08T20:45:00Z') }; // the other region's: on now, ends first
    assert.equal(iso(S.nextBoundary([a], a.start - 1)), '2026-11-08T20:30:00Z');
    assert.equal(iso(S.nextBoundary([a], a.start)), '2026-11-08T21:00:00Z', 'at the start the next change is the end');
    assert.equal(iso(S.nextBoundary([a, b], a.start)), '2026-11-08T20:45:00Z', 'the nearer of the two');
    assert.equal(iso(S.nextBoundary([b, a], a.start)), '2026-11-08T20:45:00Z', 'in either order');
    assert.equal(iso(S.nextBoundary([a, null], utc('2026-11-08T20:45:00Z'))), '2026-11-08T21:00:00Z', 'a region without the event is passed over');
    assert.equal(S.nextBoundary([a, b], a.end), Infinity, 'nothing ahead once both have ended');
    assert.equal(S.nextBoundary([null, null], 0), Infinity);
    assert.equal(S.nextBoundary([], 0), Infinity);
  });

  test('a moment without an end: found when it falls in the range, next until its instant, never happening, and on from then for good', () => {
    const t = utc('2027-02-04T23:00:00Z'), s = { type: 'dates', windows: [{ start: '2027-02-04T23:00:00Z' }] }, e = { id: 'm', name: 'M', schedules: { us: s } };
    const w = { start: t, end: t, moment: true };
    assert.deepEqual(S.windows(s, t, t + 1), [w]);
    assert.deepEqual(S.windows(s, t + 1, t + DAY), []);
    assert.deepEqual(S.windows(s, t - DAY, t), []);
    assert.deepEqual(S.nextOf([e], 'us', t - 1, DAY), [{ event: e, ...w }]);
    assert.deepEqual(S.upcoming([e], 'us', t - 1, DAY), [{ event: e, ...w }]);
    for (const now of [t - 1, t, t + 1]) assert.deepEqual(S.happening([e], 'us', now), [], iso(now));
    assert.deepEqual(S.nextOf([e], 'us', t, DAY), []);
    assert.deepEqual([S.phase(w, t - 1), S.phase(w, t), S.phase(w, t + 400 * DAY)], ['before', 'on', 'on']);
    assert.deepEqual([S.nextBoundary([w], t - 1), S.nextBoundary([w], t)], [t, Infinity]);
    assert.equal(S.weekSpanText({ start: t, end: t, moment: true }, t - DAY, t + DAY, 'UTC', (ms, kind) => `${iso(ms)} ${kind}`), 'from 2027-02-04T23:00:00Z full');
  });

  test('days without an hour: a window is only what is certain, from the end of the day it changes to the start of the next one, across a clock change too', () => {
    const s = { type: 'days', zone: 'America/Chicago', windows: [{ from: '2027-03-09', to: '2027-03-16', name: 'A' }, { from: '2027-03-16', to: '2027-03-23' }] };
    // By hand: March 10 begins at 06:00 UTC (CST), March 16 and 17 at 05:00 UTC (CDT, from March 14).
    assert.deepEqual(S.windows(s, utc('2027-03-01T00:00:00Z'), utc('2027-04-01T00:00:00Z')).map((w) => [iso(w.start), iso(w.end), iso(w.days.opens), w.name]), [
      ['2027-03-10T06:00:00Z', '2027-03-16T05:00:00Z', '2027-03-09T06:00:00Z', 'A'], ['2027-03-17T05:00:00Z', '2027-03-23T05:00:00Z', '2027-03-16T05:00:00Z', undefined]]);
    const e = { id: 'd', name: 'D', schedules: { us: s } };
    assert.deepEqual(S.happening([e], 'us', utc('2027-03-12T00:00:00Z'))[0].days.to, '2027-03-16', 'the dates travel with the item');
  });

  test('a window that starts as the US clocks go back (2026-11-01 07:00 UTC) changes phase at that instant, an hour of wall time notwithstanding', () => {
    // 06:59:59 UTC is 1:59:59 AM CDT; 07:00:00 UTC is 1:00:00 AM CST. The phase and the next change are instants, not wall times.
    const w = { start: utc('2026-11-01T07:00:00Z'), end: utc('2026-11-01T07:30:00Z') };
    assert.deepEqual([S.wallClock('America/Chicago', w.start - 1000).h, S.wallClock('America/Chicago', w.start).h], [1, 1], 'the same wall hour on both sides');
    assert.equal(S.phase(w, w.start - 1000), 'before');
    assert.equal(S.nextBoundary([w], w.start - 1000) - (w.start - 1000), 1000, 'one second away, not an hour and a second');
    assert.equal(S.phase(w, w.start), 'on');
    // And a week-long one across the European change of 2027-03-28 ends at its instant.
    const eu = { start: utc('2027-03-24T04:00:00Z'), end: utc('2027-03-31T03:00:00Z') };
    assert.equal(S.phase(eu, utc('2027-03-31T02:59:59Z')), 'on');
    assert.equal(S.phase(eu, utc('2027-03-31T03:00:00Z')), 'after');
  });
}
