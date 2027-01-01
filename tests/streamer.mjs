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
      if (open) { on++; assert.deepEqual([row.state, row.until], ['on', open.end], `${e.id} ${new Date(now).toISOString()}`); } else {
        const w = S.nextOf([e], options.region, now, 400 * S.DAY)[0];
        if (w) { next++; assert.deepEqual([row.state, row.until], ['next', w.start], `${e.id} ${new Date(now).toISOString()}`); } else assert.equal(row.state, 'none');
      }
    } });
    assert.ok(on > 100 && next > 100, `${on} on, ${next} next`);
  });

  test('Streamer Mode: where the data ends an overlay says "Not known yet", or "Ended" for what is over for good, alone and in every list, and never shows something that has ended or starts past the limit', () => {
    const late = Date.parse('2028-02-01T00:00:00Z'), lists = ['all-events', ...Object.values(DATA).flatMap((d) => d.categories.map((c) => `all-${c.id}`))];
    for (const [edition, data] of Object.entries(DATA)) for (const region of ['us', 'eu']) {
      const options = { edition, region }, has = (id) => Source.groups.some((g) => g.items.some((i) => i.id === id)) && Source.available(id, options);
      const ids = [...data.events.map((e) => e.id), ...lists.filter((id, i) => lists.indexOf(id) === i)].filter(has);
      assert.ok(ids.length > data.events.length, 'events and lists');
      for (const id of ids) assert.deepEqual(Source.rows(id, late, { options, count: 10 }), [{ state: 'none', text: id === 'aqir-invasion' ? 'Ended' : 'Not known yet' }], `${id} ${region}`);
      // Around every limit: at it, just before, and a day on each side.
      for (const c of data.categories) { const limit = Date.parse(c.knownUntil[region]); for (const now of [limit - S.DAY, limit - 1, limit, limit + 1, limit + S.DAY]) for (const e of data.events.filter((x) => x.category === c.id)) {
        const [row] = Source.rows(e.id, now, { options, count: 1 });
        if (row.state === 'next') assert.ok(row.until > now && row.until < limit, `${e.id} ${region} ${new Date(now).toISOString()}: next`);
        else if (row.state === 'on') assert.ok(row.until > now && S.happening([e], region, now).length === 1, `${e.id} ${region}: on`);
        else assert.equal(row.text, e.id === 'aqir-invasion' ? 'Ended' : 'Not known yet');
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
