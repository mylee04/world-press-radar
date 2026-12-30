import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectForeignRss } from './foreign-rss';

const minute = 60_000;
const when = (ago: number) => new Date(Date.now() - ago * minute).toISOString();
const item = (link: string, date: string) => `<item><title>Example</title><link>${link}</link>
  <description>Not needed for matching</description><pubDate>${date}</pubDate></item>`;

test('pilot reads only enabled atlas feeds, retaining the most recent 30 dated headlines per feed', async () => {
  const original = globalThis.fetch;
  const visited: string[] = [];
  let active = 0;
  let maxActive = 0;
  const xml = `<?xml version="1.0"?><?xml-stylesheet href="noop"?>
    <rss><channel>${Array.from({length: 31}, (_, i) =>
      item('https://example.org/story/' + i, when(40 - i))).join('')}
      ${item('https://example.org/story/30', when(50))}
    </channel></rss><!-- publisher note -->`;
  try {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      visited.push(url);
      assert.equal(init?.redirect, 'manual');
      assert.equal(init?.credentials, 'omit');
      assert.ok(init?.signal);
      maxActive = Math.max(maxActive, ++active);
      await new Promise(resolve => setTimeout(resolve, 1));
      active--;
      return new Response(xml);
    }) as typeof fetch;
    const {items, feeds} = await collectForeignRss();
    assert.ok(visited.length > 0 && visited.length <= 18);
    assert.ok(visited.every(url => url.startsWith('https://') && !url.includes('example.org')));
    assert.ok(maxActive <= 3);
    assert.equal(items.length, visited.length * 30);
    assert.ok(feeds.every(f => f.status === 'disabled' || (f.status === 'ok' && f.count === 30)));
    assert.ok(items.every(i => i.sourceCountry && i.language && !i.snippet && !i.country));
    assert.ok(items.every(i => !i.url.endsWith('/0')));
    assert.equal(items[0].url, 'https://example.org/story/30');
  } finally {
    globalThis.fetch = original;
  }
});

test('rejects inferred dates, invalid links and oversized or non-feed responses without masking other sources', async () => {
  const original = globalThis.fetch;
  const day = when(30).slice(0,10);
  const xml = `<rss><channel>
    ${item('https://example.org/' + day + '/inferred', '')}
    ${item('https://example.org/timezone', when(2).slice(0, -1))}
    ${item('https://example.org/old', when(73 * 60))}
    ${item('https://example.org/future', when(-10))}
    ${item('https://user:pass@example.org/', when(1))}
    ${item('javascript:alert(1)', when(1))}
    ${item('https://example.org/ok', when(2))}
  </channel></rss>`;
  let n = 0;
  try {
    globalThis.fetch = (async () => {
      switch (++n) {
        case 1: return new Response('error', {status: 503});
        case 2: return new Response('<html><body>no RSS</body></html>');
        case 3: return new Response('x'.repeat(1_048_577));
        case 4: return new Response('<rss></rss>');
        case 5: throw new Error('network error');
        default: return new Response(xml);
      }
    }) as typeof fetch;
    const {items, feeds} = await collectForeignRss();
    assert.deepEqual(feeds.filter(f => f.status !== 'disabled').slice(0,5).map(f => f.status),
      ['http_503', 'invalid_feed', 'too_large', 'empty', 'error']);
    assert.ok(items.length > 0 && items.every(i => i.url === 'https://example.org/ok'));
  } finally {
    globalThis.fetch = original;
  }
});
