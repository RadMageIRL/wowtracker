// How far each part of the schedule data reaches, and what needs a refresh soon. For whoever maintains the
// data, on their own machine: it reads data/*.source.json and the clock, and changes nothing. It is not part
// of the build or of the tests on GitHub, whose results must not depend on the day they run.
//
//   node tools/coverage.mjs                     today, with a warning 30 days before a schedule stops
//   node tools/coverage.mjs --on 2027-03-20     as if it were that day
//   node tools/coverage.mjs --warn-days 45
// Exit: 0 everything reaches past the warning, 1 something has stopped or stops soon, 2 a wrong option.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, EDITIONS } from './build-data.mjs';

const S = createRequire(import.meta.url)('../js/schedule.js');
const DAY = 86400000;
const day = (ms) => (ms == null ? 'none' : new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + 'Z');

/**
 * One line per category and region of one dataset at a moment: until (where its schedules stop being known),
 * daysLeft, state ('ended', 'soon' or 'ok'), the last window's end, and the oldest and newest check dates of
 * its events.
 */
export function coverage(src, now, { warnDays = 30 } = {}) {
  const out = [];
  for (const c of src.categories) {
    const events = src.events.filter((e) => e.category === c.id);
    const checked = events.map((e) => e.lastVerified).sort();
    for (const r of src.regions.map((x) => x.id)) {
      const until = Date.parse(c.knownUntil[r]), daysLeft = Math.floor((until - now) / DAY);
      // The last window: of a repeating schedule only its last two days are looked at, which hold at least one.
      const ends = events.map((e) => e.schedules[r]).filter(Boolean).flatMap((s) => (s.type === 'dates' ? s.windows.map((w) => Date.parse(w.end || w.start))
        : s.type === 'days' ? s.windows.map((w) => Date.parse(`${w.to}T00:00:00Z`))
        : S.windows(s, (s.type === 'every' ? Date.parse(s.until) - Math.max(2 * DAY, 2 * s.periodMin * 60000) : until - 62 * DAY), Date.parse(s.until)).map((w) => w.end)));
      out.push({ category: c.id, name: c.name, region: r, until, daysLeft, state: until <= now ? 'ended' : daysLeft < warnDays ? 'soon' : 'ok',
        lastEnd: ends.length ? Math.max(...ends) : null, events: events.length, oldestCheck: checked[0] || null, newestCheck: checked[checked.length - 1] || null, gap: c.gap });
    }
  }
  return out;
}

if (process.argv[1] && process.argv[1].endsWith('coverage.mjs')) {
  const argv = process.argv.slice(2), opt = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] || '' : null; };
  const now = opt('on') === null ? Date.now() : /^\d{4}-\d{2}-\d{2}$/.test(opt('on')) ? Date.parse(`${opt('on')}T12:00:00Z`) : NaN;
  const warnDays = opt('warn-days') === null ? 30 : Number(opt('warn-days') || NaN);
  if (!Number.isFinite(now) || !Number.isInteger(warnDays) || warnDays < 0) { console.error('usage: node tools/coverage.mjs [--on YYYY-MM-DD] [--warn-days N]'); process.exit(2); }
  const WORD = { ended: 'ENDED', soon: 'SOON', ok: 'ok' };
  let due = 0;
  console.log(`Schedule coverage on ${day(now)}, warning ${warnDays} days ahead`);
  for (const e of EDITIONS) {
    const src = JSON.parse(readFileSync(join(ROOT, 'data', `${e.source}.source.json`), 'utf8'));
    console.log(`\n${src.meta.game}, r${src.meta.datasetRevision}: reviewed ${src.meta.reviewedOn}, game build ${src.meta.clientBuild}`);
    for (const x of coverage(src, now, { warnDays })) {
      if (x.state !== 'ok') due++;
      console.log(`  ${WORD[x.state].padEnd(6)}${x.name.padEnd(16)}${x.region}  known until ${day(x.until)} (${x.daysLeft} days), last event ends ${day(x.lastEnd)}, checked ${x.oldestCheck}${x.newestCheck === x.oldestCheck ? '' : ` to ${x.newestCheck}`}`);
    }
    for (const u of src.untracked || []) console.log(`  not tracked: ${u.name}`);
  }
  console.log(due ? `\n${due} need a refresh: see "When a new game build comes out" in the README.` : '\nNothing stops within the warning.');
  process.exit(due ? 1 : 0);
}
