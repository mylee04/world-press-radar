import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectDomesticRss, domesticFeedCount, domesticWindow } from './domestic-rss';
import { domesticPublishers } from './domestic-publishers';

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

test('news sitemaps use news publication time, never lastmod, and keep the newest 50 eligible rows', async () => {
  const host='https://news.kbs.co.kr/story/';
  const xml='<urlset>'+mapEntry(host+'missing','')+mapEntry(host+'foreign',ago(1),'English')+
    mapEntry(host+'future',ago(-5))+mapEntry('https://example.org/story',ago(1))+
    Array.from({length:55},(_,i)=>mapEntry(host+i,ago(65-i))).join('')+'</urlset>';
  const {items,feeds}=await simulate(url=>new Response(url.hostname==='news.kbs.co.kr'?xml:'<sitemapindex/>'));
  assert.equal(feeds.find(f=>f.source==='KBS')?.status,'ok');
  assert.equal(items.length,50);
  assert.equal(items[0].url,host+'54');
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

test('ten simultaneous connection failures each get one retry in bounded batches',async()=>{
  const names=['원주신문','원주투데이','굿모닝충청','금강일보','뉴스밴드','뉴스티앤티','대전뉴스','대전시티저널','대전일보','대전투데이'];
  const targets=new Map(domesticPublishers.filter(f=>names.includes(f.source)).map(f=>[f.url,f.source]));
  const calls=new Map<string,number>();
  const {feeds}=await simulate(url=>{
    const source=targets.get(url.href);
    if(!source)return new Response(rss(''));
    const n=(calls.get(source)??0)+1;
    calls.set(source,n);
    if(n===1||source==='원주신문')throw Error('connection lost');
    return new Response(rss(story(url.origin+'/story',ago(2))));
  });
  assert.equal(feeds.filter(f=>f.retried).length,10);
  for(const name of names){
    assert.equal(calls.get(name),2);
    const feed=feeds.find(f=>f.source===name);
    assert.equal(feed?.retried,true);
    assert.equal(feed?.status,name==='원주신문'?'error':'ok');
  }
});

test('an outage larger than two batches skips retries',async()=>{
  const failures=new Set<string>();
  let retries=0;
  const {feeds}=await simulate(url=>{
    if(failures.has(url.href))retries++;
    else if(failures.size>=13)return new Response(rss(''));
    failures.add(url.href);
    throw Error('offline');
  });
  assert.equal(retries,0);
  assert.equal(feeds.filter(f=>f.status==='error').length,13);
  assert.ok(!feeds.some(f=>f.retried));
});

test('only JTBC accepts unprefixed metadata scoped to the news element',async()=>{
  const xml='<urlset><url><loc>https://news.jtbc.co.kr/article/NB123</loc><title>이미지</title>'+
    '<news:news><title>&lt;![CDATA[시청 소식]]&gt;</title><publication_date>'+ago(2)+'</publication_date></news:news></url>'+
    '<url><loc>https://news.jtbc.co.kr/article/NB124</loc><title>사진</title><publication_date>'+ago(1)+'</publication_date></url></urlset>';
  const {items}=await simulate(url=>new Response(url.hostname==='news.jtbc.co.kr'?xml:rss('')));
  assert.deepEqual(items.map(i=>i.title),['시청 소식']);
});

test('curated list templates accept only article-specific links, titles and KST clocks',async()=>{
  const kst=new Date(Date.now()+9*3600000-120000).toISOString().slice(0,16).replace('T',' ');
  const dotted=kst.replaceAll('-','.');
  const mobile='<a href="/a.html?uid=23&sc=&sc2="><span class="main_title">지역 소식</span><span class="etc">'+dotted.replace(' ',' [')+']</span></a>';
  const html=(s:string)=>new Response('<!DOCTYPE html><html>'+s+'</html>');
  const {items,feeds}=await simulate(url=>{
    switch(url.hostname) {
      case 'm.ktin.net':return html(mobile+mobile.replace('/a.html','//other.example/a.html')+'<script>'+mobile.replace('23&','24&')+'</script>');
      case 'www.newspim.com':return html('<article><strong class="subject"><a href="/news/view/123">시의회 소식</a></strong>'+
        '<span class="summary">본문</span><span class="date">'+kst+'</span></article>');
      case 'www.ekn.kr':return html('<article><a href="//www.ekn.kr/web/view.php?key=15"><h1 class="news-list-title">에너지 소식</h1>'+
        '<span class="news-list-date_info">'+dotted+'</span></a></article>');
      case 'm.dailyculture.kr':return html('접근 제한');
      default:return new Response(rss(''));
    }
  });
  assert.deepEqual(items.map(i=>i.title).sort(),['시의회 소식','에너지 소식','지역 소식']);
  assert.equal(items.find(i=>i.source==='경인투데이뉴스')?.url,'https://m.ktin.net/a.html?uid=23');
  assert.ok(items.every(i=>!i.snippet&&i.publicationDatetime===new Date(kst.replace(' ','T')+':00+09:00').toISOString()));
  assert.equal(feeds.find(f=>f.source==='문화매일')?.status,'invalid_feed');
});

test('per-profile watermarks cover bursts, timestamp ties, source rotation and a failed scan',()=>{
  const stamps=Array.from({length:171},(_,i)=>ago(i+1));
  const batch={source:'시험',status:'ok',checkedAt:ago(0),items:stamps.slice(0,150).map((publicationDatetime,i)=>({
    title:'기사 '+i,url:'https://example.org/'+i,source:'시험',sourceCountry:'KR',country:'',language:'ko',snippet:'',publicationDatetime
  })),remaining:stamps.slice(150)};
  const previous=[{source:'시험',newestAt:stamps[72]}];
  assert.equal(domesticWindow([batch]).items.length,50);
  const error=domesticWindow([{...batch,items:[],remaining:[],status:'timeout'}],previous);
  assert.equal(error.feeds[0].cursor,stamps[72]);
  batch.items[73].publicationDatetime=stamps[72];
  const caught=domesticWindow([batch],error.feeds);
  assert.equal(caught.items.length,74);
  assert.equal(caught.feeds[0].gap,false);
  const over=domesticWindow([batch],[{source:'시험',newestAt:stamps[162]}]);
  assert.equal(over.items.length,150);
  assert.equal(over.feeds[0].overflow,13);
  assert.equal(domesticWindow([{...batch,items:batch.items.slice(0,10),remaining:[]}],previous).feeds[0].gap,true);
});
