import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ActivityLedger, collectionId } from '../dist/activity-ledger.js';
import { migrateDenseUrlStorage } from '../dist/activity-dense-storage.js';
import { normalizeRegistry } from '../dist/catalog.js';

const catalog = normalizeRegistry({ countries: [
  { code: 'US', name: 'United States', feeds: [{ name: 'A', url: 'https://shared.invalid/rss' },
    { name: 'B', url: 'https://shared.invalid/rss' }, { name: 'D', url: 'https://other.invalid/rss' }] },
  { code: 'CA', name: 'Canada', feeds: [{ name: 'C', url: 'https://shared.invalid/rss' }] }
] });
const at = '2026-12-16T00:00:00.000Z', owner = 'dense-fixture';
const source = name => catalog.sources.find(row => row.name === name);
const article = 'https://publisher.invalid/news/old?articleId=17';
const fresh = 'https://publisher.invalid/news/new?edition=CA';
const preserved = ['metadata', 'registry', 'bindings', 'collections', 'writer_lock', 'request_budget',
  'collection_cycles', 'endpoint_recovery', 'recovery_events', 'host_cooldowns'];
const history = db => Object.fromEntries(preserved.map(table => [table,
  db.prepare(`SELECT * FROM ${table}`).all().map(row => ({ ...row }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]));

test('dense storage preserves mixed baselines, replay, cross-source/country NEW, history and public archives', t => {
  const directory = mkdtempSync(join(tmpdir(), 'wns-dense-ledger-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const paths = ['v2', 'v3'].map(name => join(directory, `${name}.sqlite`));
  const first = [];
  function visit(ledger, minute, names, urls, status = 'working_nonempty') {
    const sources = names.map(source), endpoint = sources[0].endpoints[0];
    const checked_at = new Date(Date.parse(at) + minute * 60000).toISOString();
    const input = { id: collectionId(endpoint.id, checked_at, urls), endpoint, checked_at,
      status, format: 'rss', urls, reason: null, traffic: 'production', http_status: 200 };
    return { input, sources, result: ledger.commit(input, sources, owner, at) };
  }
  for (const path of paths) {
    const ledger = new ActivityLedger(path);
    ledger.acquire(owner, at, 3600); ledger.syncRegistry(catalog, at);
    visit(ledger, 0, ['A', 'C'], [], 'valid_empty');
    const mixed = visit(ledger, 1, ['A', 'B', 'C'], [article]);
    assert.equal(mixed.result.country_new.US, 0);
    assert.equal(mixed.result.country_new.CA, 1);
    assert.deepEqual(mixed.result.baseline_sources, [source('B').id]);
    visit(ledger, 2, ['D'], [], 'valid_empty');
    visit(ledger, 3, ['D'], [article]);
    ledger.db.prepare('INSERT INTO metadata VALUES(?,?)').run('opaque_fixture', '  café 한글\nkeep whitespace  ');
    ledger.release(owner); first.push(mixed); ledger.close();
  }
  const migrate = new DatabaseSync(paths[1]);
  const before = history(migrate);
  migrateDenseUrlStorage(migrate);
  assert.deepEqual(history(migrate), before);
  migrate.close();
  const outcomes = paths.map((path, index) => {
    const ledger = new ActivityLedger(path);
    assert.equal(ledger.urlStorageVersion, index === 0 ? 2 : 3);
    ledger.acquire(owner, at, 3600);
    const replay = ledger.commit(first[index].input, first[index].sources, owner, at);
    assert.equal(replay.replayed, true);
    const result = visit(ledger, 4, ['A', 'B', 'C'], [article, fresh]).result;
    assert.equal(result.country_new.US, 1); assert.equal(result.country_new.CA, 1);
    assert.equal(result.source_new[source('A').id], 1);
    const cross = visit(ledger, 5, ['D'], [fresh]).result;
    assert.equal(cross.source_new[source('D').id], 1); assert.equal(cross.country_new.US, 0);
    const repeat = visit(ledger, 6, ['A', 'B', 'C'], [article, fresh]).result;
    assert.ok(Object.values(repeat.country_new).every(value => value === 0));
    assert.ok(Object.values(repeat.source_new).every(value => value === 0));
    ledger.release(owner);
    const snapshot = ledger.snapshot(catalog, '2026-12-17T00:00:00.000Z');
    const archive = ledger.archive(catalog, join(directory, `archive-${index}`), '2026-12-17T00:00:00.000Z');
    const output = { replay, result, cross, repeat, history: history(ledger.db), snapshot, archive };
    ledger.close();
    const reopened = new ActivityLedger(path); assert.deepEqual(history(reopened.db), output.history); reopened.close();
    return output;
  });
  assert.deepEqual(outcomes[0], outcomes[1]);
});
