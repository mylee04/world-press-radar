import assert from 'node:assert/strict';
import { test } from 'node:test';
import { domesticSample, editionWindow, latestIssue, selectDomestic } from './domestic-desk';
import { approved, readBatch, storyGroups, type Filters } from './foreign-monitor';
import { apiSearch } from './foreign-query';

const filters: Filters = { from:'', to:'', keywords:'', publisher:'', lang:'', foreignOnly:false };

test('adjacent KST editions partition midnight and calendar-year rollover without gaps', () => {
  const times = [
    '2026-12-31T17:59:59.999', '2026-12-31T18:00:00', '2027-01-01T00:00:00',
    '2027-01-01T07:59:59.999', '2027-01-01T08:00:00', '2027-01-01T17:59:59.999', '2027-01-01T18:00:00',
  ];
  const { entries } = readBatch([{ items: times.map((t,i)=>({
    title:String(i), url:'https://example.org/'+i, publicationDatetime:t+'+09:00',sourceCountry:'KR',
  })) }]);
  const morning=selectDomestic(entries,{...filters,from:'2027-01-01'},'조간','2027-01-01');
  const evening=selectDomestic(entries,filters,'석간','2027-01-01');
  assert.deepEqual(morning.map(e=>e.article.title),['1','2','3']);
  assert.deepEqual(evening.map(e=>e.article.title),['4','5']);
  assert.equal(latestIssue(entries),'2027-01-02');
  assert.equal(editionWindow('조간','2027-02-29'),null);
  assert.deepEqual(selectDomestic(entries,filters,'조간',''),[]);
  const dates=editionWindow('조간','2027-01-01')!;
  const params = new URL(apiSearch({...dates,keywords:'군포시'},0),'https://example.org').searchParams;
  assert.equal(params.get('publication_from'),'2026-12-30T15:00:00.000Z');
  assert.equal(params.get('publication_to'),'2027-01-01T14:59:59.999Z');
});

test('domestic selection follows outlet origin, while unclassified items stay unapproved', () => {
  const { entries } = readBatch([{items:['US','KR','대한민국',''].map((sourceCountry,i)=>({
    title:'군포시', source:i===1?'경기':'보도', country:i===1?'US':'KR',
    sourceCountry, url:'https://example.org/'+i,
  }))}]);
  assert.equal(selectDomestic(entries,filters,'전체','').length,2);
  assert.equal(selectDomestic(entries,filters,'전체','','',true).length,3);
  assert.equal(selectDomestic(entries,filters,'전체','','경기').length,1);
  assert.equal(selectDomestic(entries,filters,'석간','2026-12-30').length,0);
  assert.equal(entries.some(approved),false);
});

test('Gunpo demo contains separate morning, evening and republication examples',()=>{
  const {entries,demo}=domesticSample();
  assert.equal(demo,true);
  assert.equal(entries.some(approved),false);
  assert.equal(entries.every(row=>row.review.lang==='ko'),true);
  const day=latestIssue(entries);
  assert.equal(day,'2026-12-30');
  const morning=selectDomestic(entries,filters,'조간',day);
  assert.equal(morning.length,5);
  assert.equal(storyGroups(morning).length,4);
  assert.equal(selectDomestic(entries,filters,'석간',day).length,4);
});
