// Streamer Mode in WoW Tracker: its timers against js/schedule.js and the datasets, and its page. The checks all
// trackers share are in streamer-shared.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { coreTests, fileTests, readmeTests, sourceTests } from './streamer-shared.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url);
const Core = require('../js/streamer-core.js'), Source = require('../js/streamer-source.js'), S = require('../js/schedule.js'), CE = require('../js/calendar-entry.js');
const DATA = { retail: require('../events-data.js'), forever: require('../forever-data.js') };
const file = (p) => readFileSync(join(ROOT, p), 'utf8');
const FROM = Date.parse('2026-12-28T00:00:03Z'), MOMENTS = Array.from({ length: 40 }, (_, i) => FROM + i * 31 * 3600000 + i * 977000);

export function streamerTests(test, VERSION) {
  fileTests(test, join(ROOT, 'js'));
  coreTests(test, Core);
  readmeTests(test, Core, Source, file('README.md'));
  sourceTests(test, Core, Source, { ids: JSON.parse(file('tests/fixtures/streamer-ids.json')), from: FROM, days: 30, step: 3 * 3600000 + 7000 });

  const each = (fn) => { for (const edition of ['retail', 'forever']) for (const region of ['us', 'eu']) for (const now of MOMENTS) fn(DATA[edition], { edition, region }, now); };

  test('Streamer Mode: the resets are the schedule\'s own, and one nobody has published is never given a time', () => {
    let unpublished = 0;
    each((data, options, now) => { for (const [id, kind] of [['daily-reset', 'daily'], ['weekly-reset', 'weekly'], ['trading-post', 'monthly']]) {
      if (!Source.available(id, options)) continue;
      const r = data.resets[options.region][kind], [row] = Source.rows(id, now, { options, count: 1 });
      if (!r || !r.rule) { unpublished++; assert.deepEqual([row.state, row.until, row.text], ['none', undefined, 'Not published']); } else assert.equal(row.until, S.nextReset(r.rule, now));
    } });
    assert.ok(unpublished > 0, 'WoW: Forever has such resets');
  });

  test('Streamer Mode: every event has the window the page finds for it, in both regions and both game versions', () => {
    let on = 0, next = 0;
    each((data, options, now) => { for (const e of data.events) {
      const [row] = Source.rows(e.id, now, { options, count: 1 }), open = S.happening([e], options.region, now)[0];
      if (open) { on++; assert.deepEqual([row.state, open.days ? row.change : row.until], ['on', open.end], `${e.id} ${new Date(now).toISOString()}`); } else {
        const w = S.nextOf([e], options.region, now, 400 * S.DAY)[0];
        if (w) { next++; assert.deepEqual([row.state, w.days ? row.change : row.until], ['next', w.start], `${e.id} ${new Date(now).toISOString()}`); } else assert.equal(row.state, 'none');
      }
    } });
    assert.ok(on > 100 && next > 100, `${on} on, ${next} next`);
  });

  test('Streamer Mode: a Curse Surge has its place as its name and the event below it; no name of the next year is longer than an overlay is wide', () => {
    const row = (id, region, iso) => Source.rows(id, Date.parse(iso), { options: { edition: 'retail', region }, count: 5 });
    for (const region of ['us', 'eu']) for (const [iso, hours] of [['2027-01-01T20:10:00Z', 0], ['2027-01-01T20:40:00Z', 1]]) {
      const w = S.happening([DATA.retail.events.find((e) => e.id === 'curse-surge')], region, Date.parse(iso))[0], [r] = row('curse-surge', region, iso);
      assert.deepEqual([`Curse Surge: ${r.name}`, r.detail, r.tag, r.state], [w.name, 'Curse Surge, The Coiled Isle, five locations in turn', 'Predicted', 'on'], `${region} ${hours}`);
      assert.ok(row('all-events', region, iso).some((x) => x.name === r.name && x.detail === r.detail), 'the same in a list');
    }
    const long = new Set();
    each((data, options, now) => { for (const e of data.events) for (const r of Source.rows(e.id, now, { options, count: 1 })) if ((r.name || '').length > 34) long.add(r.name); });
    assert.deepEqual([...long], []);
  });

  test('Streamer Mode: Call to Arms shows its battleground and a date, never a countdown, and turns over only when it is certain; Hardcore counts down to its moment and is Live from it', () => {
    const row = (id, region, iso) => Source.rows(id, Date.parse(iso), { options: { edition: 'forever', region }, count: 1 })[0], cta = (region, iso) => { const r = row('call-to-arms', region, iso); return [r.state, r.name, r.text, r.until, r.tag, r.detail]; };
    const week = (state, name, text) => [state, `Call to Arms: ${name}`, text, undefined, 'Predicted', 'Battlegrounds'];
    assert.deepEqual(cta('us', '2027-01-08T12:00:00Z'), week('on', 'Arathi Basin', 'until Jan 12'));
    assert.deepEqual(cta('us', '2027-01-12T05:59:59Z'), week('on', 'Arathi Basin', 'until Jan 12'), 'to the end of Monday, server time');
    assert.deepEqual(cta('us', '2027-01-12T06:00:00Z'), week('next', 'Warsong Gulch', 'from Jan 12'), 'on the day it changes: neither is called on');
    assert.deepEqual(cta('us', '2027-01-13T06:00:00Z'), week('on', 'Warsong Gulch', 'until Jan 19'));
    assert.deepEqual(cta('eu', '2027-01-12T22:59:59Z'), week('next', 'Warsong Gulch', 'from Jan 12'));
    assert.deepEqual(cta('eu', '2027-01-12T23:00:00Z'), week('on', 'Warsong Gulch', 'until Jan 19'));
    for (const region of ['us', 'eu']) {
      const at = Date.parse('2027-02-04T23:00:00Z'), before = row('hardcore-ruleset-launch', region, '2027-02-04T22:59:59Z');
      assert.deepEqual([before.state, before.until, before.tag, before.detail, before.text], ['next', at, '', 'Launch', undefined], region);
      assert.deepEqual(row('hardcore-ruleset-launch', region, '2027-02-04T23:00:00Z'), { state: 'none', text: 'Live' });
    }
  });

  test('Streamer Mode: where the data ends an overlay says "Not known yet", "Ended" for what is over for good or "Live" for what launched, alone and in every list, and never shows something that has ended or starts past the limit', () => {
    const late = Date.parse('2028-02-01T00:00:00Z'), lists = ['all-events', ...Object.values(DATA).flatMap((d) => d.categories.map((c) => `all-${c.id}`))];
    for (const [edition, data] of Object.entries(DATA)) for (const region of ['us', 'eu']) {
      const options = { edition, region }, has = (id) => Source.groups.some((g) => g.items.some((i) => i.id === id)) && Source.available(id, options);
      const ids = [...data.events.map((e) => e.id), ...lists.filter((id, i) => lists.indexOf(id) === i)].filter(has);
      assert.ok(ids.length > data.events.length, 'events and lists');
      for (const id of ids) assert.deepEqual(Source.rows(id, late, { options, count: 10 }), [{ state: 'none', text: id === 'aqir-invasion' ? 'Ended' : id === 'hardcore-ruleset-launch' ? 'Live' : 'Not known yet' }], `${id} ${region}`);
      // Around every limit: at it, just before, and a day on each side.
      for (const c of data.categories) { const limit = Date.parse(c.knownUntil[region]); for (const now of [limit - S.DAY, limit - 1, limit, limit + 1, limit + S.DAY]) for (const e of data.events.filter((x) => x.category === c.id)) {
        const [row] = Source.rows(e.id, now, { options, count: 1 });
        // Known only by date: no countdown at all, and the last week it has may run past the limit, never begin there.
        if (row.text && row.state !== 'none') { assert.ok(e.id === 'call-to-arms' && row.until === undefined && row.change > now, e.id); if (row.state === 'next') assert.ok(S.nextOf([e], region, now, 10 * S.DAY)[0].days.opens < limit); }
        else if (row.state === 'next') assert.ok(row.until > now && row.until < limit, `${e.id} ${region} ${new Date(now).toISOString()}: next`);
        else if (row.state === 'on') assert.ok(row.until > now && S.happening([e], region, now).length === 1, `${e.id} ${region}: on`);
        else assert.equal(row.text, e.id === 'aqir-invasion' ? 'Ended' : e.id === 'hardcore-ruleset-launch' ? 'Live' : 'Not known yet');
      } }
    }
  });

  test('Streamer Mode: a predicted event says Predicted in an overlay too, in the words of the page, alone and in a list', () => {
    let tagged = 0;
    each((data, options, now) => { for (const row of Source.rows('all-events', now, { options, count: 10 })) {
      const e = data.events.find((x) => row.name === x.name) || data.events.find((x) => Source.rows(x.id, now, { options, count: 1 })[0].name === row.name);
      const label = CE.predictedLabel(CE.statusFor(e, options.region)).replace(/[()]/g, '').trim();
      assert.equal(row.tag, label, e.id); if (label) tagged++;
    } });
    assert.ok(tagged > 0);
    for (const e of DATA.retail.events.concat(DATA.forever.events)) for (const region of ['us', 'eu']) {
      const options = { region, edition: DATA.retail.events.includes(e) ? 'retail' : 'forever' }, [row] = Source.rows(e.id, FROM, { options, count: 1 });
      if (row.state !== 'none') assert.equal(Boolean(row.tag), Boolean(CE.predictedLabel(CE.statusFor(e, region))), `${e.id} ${region}`);
    }
  });

  test('Streamer Mode: overlay.html stays out of search results, loads only this site\'s files and nothing of the page', () => {
    const html = file('overlay.html'), retail = DATA.retail.meta.datasetRevision, forever = DATA.forever.meta.datasetRevision;
    assert.match(html, /<meta name="robots" content="noindex">/);
    assert.match(html, /default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'/);
    assert.match(html, /<body><\/body>/);
    const files = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((x) => x !== 'data:,');
    for (const f of files) { assert.match(f, /^[\w./-]+\?[vr]=[\w.]+$/, f); assert.ok(existsSync(join(ROOT, f.split('?')[0])), f); assert.ok(f.endsWith(f.startsWith('events-data') ? `?r=${retail}` : f.startsWith('forever-data') ? `?r=${forever}` : `?v=${VERSION}`), f); }
    assert.ok(!files.some((f) => /app\.js|store\.js|news\.js|style\.css|dialog/.test(f)));
    assert.match(files.at(-1), /^js\/overlay\.js/, 'the starter comes last');
  });

  test('Streamer Mode: the page names it in a button, loads none of it before it is opened, and the sitemap leaves the overlay out', () => {
    const html = file('index.html'), app = file('js/app.js');
    assert.match(html, /<button[^>]*data-streamer[^>]*aria-haspopup="dialog"/); assert.ok(!/src="js\/(streamer|overlay)/.test(html));
    assert.match(app, /const STREAMER_FILES = \['js\/streamer-core\.js', 'js\/streamer-source\.js', 'js\/streamer-dialog\.js'\]/);
    if (existsSync(join(ROOT, 'sitemap.xml'))) assert.ok(!/overlay/.test(file('sitemap.xml')));
  });
}
