import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectDomesticRss, domesticFeedCount } from './domestic-rss';

const ago = (min:number) => new Date(Date.now() - min*60000).toISOString();
const rss = (rows:string) => '<?xml version="1.0"?><rss><channel>'+rows+'</channel></rss>';
const story = (url:string, date:string, title = '군포시 &amp; 산본동 소식') =>
  '<item><title><![CDATA['+title+']]></title><link>'+url+'</link>'+
  '<pubDate><![CDATA['+date+']]></pubDate><description>수집 금지 발췌문</description></item>';
const mapEntry = (url:string, date:string, title = '서울시 새 정책') =>
  '<url><loc>'+url+'</loc><lastmod>'+ago(1)+'</lastmod><news:news><news:title>'+title+
  '</news:title><news:publication_date>'+date+'</news:publication_date></news:news></url>';

async function simulate(response:(url:URL)=>Response) {
  const original = globalThis.fetch;
  const visited = new Set<string>();
  let active=0, peak=0;
  try {
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      assert.equal(init?.redirect, 'manual');
      assert.equal(init?.credentials, 'omit');
      assert.ok(init?.signal);
      assert.ok(url.startsWith('https://'));
      visited.add(url);
      peak=Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return response(new URL(url));
    }) as typeof fetch;
    const result=await collectDomesticRss();
    assert.equal(result.feeds.length,domesticFeedCount);
    assert.equal(visited.size,result.feeds.filter(f=>f.status!=='disabled').length);
    assert.ok(peak<=6);
    return result;
  } finally {
    globalThis.fetch=original;
  }
}

test('domestic RSS accepts the designated Korean local clock and only verified article hosts', async () => {
  const kst = new Date(Date.now()+9*3600000-60000).toISOString().slice(0,19).replace('T',' ');
  const domain = 'https://www.kgnews.co.kr/';
  const sample = rss([
    story(domain+'story',kst), story(domain+'story#fragment',ago(10)),
    story('https://www.kgnews.co.kr.invalid/story',ago(10)), story('https://guest@www.kgnews.co.kr/story',ago(10)),
    story('https://www.kgnews.co.kr:8443/story',ago(10)), story('javascript:alert(1)',ago(10)),
    story(domain+'future',ago(-60)), story(domain+'past',ago(73*60)),
    story(domain+'missing',''), story(domain+'day',ago(10).slice(0,10)), story(domain+'english',ago(10),'English edition'),
  ].join(''));
  const {items}=await simulate(url=>new Response(url.hostname==='www.kgnews.co.kr'?sample:
    rss(story('https://www.donga.com/not-local',kst))));
  assert.deepEqual(items,[{
    title:'군포시 & 산본동 소식', source:'경기신문', url:domain+'story', snippet:'',
    publicationDatetime:new Date(kst.replace(' ','T')+'+09:00').toISOString(),
    sourceCountry:'KR', country:'', language:'ko',
  }]);
});

test('news sitemaps use news publication time, never lastmod, and keep the newest 30 eligible rows', async () => {
  const host='https://news.kbs.co.kr/story/';
  const xml='<urlset>'+mapEntry(host+'missing','')+mapEntry(host+'foreign',ago(1),'English')+
    mapEntry(host+'future',ago(-5))+mapEntry('https://example.org/story',ago(1))+
    Array.from({length:35},(_,i)=>mapEntry(host+i,ago(45-i))).join('')+'</urlset>';
  const {items,feeds}=await simulate(url=>new Response(url.hostname==='news.kbs.co.kr'?xml:'<sitemapindex/>'));
  assert.equal(feeds.find(f=>f.source==='KBS')?.status,'ok');
  assert.equal(items.length,30);
  assert.equal(items[0].url,host+'34');
  assert.equal(items.at(-1)?.url,host+'5');
  assert.ok(items.every(i=>i.source==='KBS'&&i.sourceCountry==='KR'&&!i.snippet));
});

test('failed responses stay visible and cannot mask good publishers', async () => {
  const {items,feeds}=await simulate(url=>{
    switch(url.hostname) {
      case 'www.kgnews.co.kr': return new Response('blocked',{status:403});
      case 'www.joongboo.com': return new Response(null,{status:302,headers:{Location:'https://example.org/'}});
      case 'www.ggtimes.co.kr': return new Response('x'.repeat(2*1024*1024+1));
      case 'www.jjan.kr': return new Response('<html></html>');
      case 'www.seoul.co.kr': return new Response(rss(story('https://www.seoul.co.kr/story',ago(3))));
      default: return new Response(rss(''));
    }
  });
  const status=(name:string)=>feeds.find(f=>f.source===name)?.status;
  assert.equal(status('경기신문'),'http_403');
  assert.equal(status('중부일보'),'http_302');
  assert.equal(status('경기타임스'),'too_large');
  assert.equal(status('전북일보'),'invalid_feed');
  assert.equal(status('동아일보'),'empty');
  assert.equal(items.length,1);
  assert.equal(items[0].source,'서울신문');
});

test('a single transient failure is retried once without retrying blocked feeds',async()=>{
  let attempts=0,blocked=0;
  const {feeds}=await simulate(url=>{
    if(url.hostname==='www.kgnews.co.kr'){
      if(++attempts===1)throw new Error('connection lost');
      return new Response(rss(story('https://www.kgnews.co.kr/story',ago(2))));
    }
    if(url.hostname==='www.seoul.co.kr'){
      blocked++;
      return new Response(null,{status:403});
    }
    return new Response(rss(''));
  });
  assert.equal(attempts,2);
  assert.equal(blocked,1);
  const entry=feeds.find(f=>f.source==='경기신문');
  assert.ok(entry?.checkedAt&&entry.newestAt&&entry.count===1);
});
