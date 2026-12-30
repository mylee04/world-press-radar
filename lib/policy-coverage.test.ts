import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PolicyCoverage } from '../components/policy-coverage';
import { policyCoverage, policyCoverageCsv, publisherCountry } from './policy-coverage';
import type { AnalysisHit } from './press-analysis';

function hit(id:string, country:string, relevant:AnalysisHit['relevant']='candidate',tone='판정 유보'): AnalysisHit {
  return {
    profile:'공공 교통', profileId:'first',relevant,score:.81,terms:['버스'],
    row:{
      article:{
        title:'군포시 광역버스 환승 할인 지원 사업 시행',snippet:'private snippet',url:'https://example.org/'+id,
        source:'언론사 '+id,sourceCountry:country,country:'KR',language:'ko',publicationDatetime:'2026-12-30T15:00:00Z',
      },
      match:{kind:'review',hit:'',against:'',urgent:'',tone,topic:'',learned:'',similarity:null},
      model:'local',rule:'test',at:'2026-12-30T17:00:00Z',decisions:[],
    },
  };
}

test('country names and aliases use publisher metadata only, with unknown origins separate',()=>{
  assert.equal(publisherCountry('대한민국'),'KR');
  assert.equal(publisherCountry('South Korea'),'KR');
  assert.equal(publisherCountry('United Kingdom'),'GB');
  assert.equal(publisherCountry('프랑스'),'FR');
  assert.equal(publisherCountry('France'),'FR');
  assert.equal(publisherCountry('ZZ'),'');
  const data = policyCoverage([hit('a','United States'),hit('b','KR'),hit('c',''),hit('d','unknown')]);
  assert.deepEqual(data.countries.map(c=>c.code),['KR','US','']);
  assert.deepEqual([data.domestic,data.foreign,data.unknown],[1,1,2]);
  assert.equal(data.countries[2].stories.length,1);
});

test('the policy verdict is independent from the source decision, with rejected records outside all metrics',()=>{
  const original = hit('a','KR');
  original.row.decisions.push({choice:'include',at:original.row.at,reviewer:'검수자',reason:'원래 선정'});
  const list=[original,hit('a?utm_source=duplicate','KR'),hit('b','JP','confirmed'),hit('c','DE','rejected')];
  const data=policyCoverage(list);
  assert.deepEqual(data.counts,{included:2,candidate:1,confirmed:1,rejected:1});
  assert.equal(data.rejected.length,1);
  assert.equal(policyCoverage(list,'confirmed').countries[0].code,'JP');
  assert.equal(policyCoverage(list,'candidate').countries[0].code,'KR');
  assert.equal(policyCoverage(list,'rejected').countries.length,0);
});

test('per-country stories and unique outlets use normalized names and exclude missing models from tone counts',()=>{
  const items = [hit('a','US','confirmed','부정 가능성'),hit('b','us','candidate','긍정 가능성'),hit('c','US'),
    hit('d','US','candidate','부정 가능성'),hit('e','US','candidate','부정 가능성')];
  items[1].row.article.source='  언론사  A  ';
  items[2].row.article.source='';
  items[2].row.article.publicationDatetime='2027-01-04T15:00:00Z';
  items[3].row.article.title='다른 기사';
  items[3].row.model='keyword-only';
  items[4].row.article.language='ja';
  const country=policyCoverage(items).countries[0];
  assert.equal(country.sources,3);
  assert.equal(country.articles,5);
  assert.equal(country.stories.length,4);
  assert.equal(country.assessed,3);
  assert.deepEqual(country.tones,{positive:0,negative:1,mixed:1,undecided:1,unknown:1});
  assert.equal(country.stories[0].evidence[0],items[0]);
});

test('CSV contains only aggregates, escapes topic formulas, and demo markup omits links',()=>{
  const hits=[hit('a','KR'),hit('b','US','rejected')];
  const csv=policyCoverageCsv(policyCoverage(hits),true,' =test()\n정책');
  assert.equal(csv.split('\r\n').length,2);
  assert.match(csv,/' =test\(\) 정책/);
  assert.match(csv,/가상 예시/);
  assert.doesNotMatch(csv,/example.org|private snippet|군포시|공공 교통|미국/);
  const html=(demo:boolean)=>renderToStaticMarkup(createElement(PolicyCoverage,{hits,demo,onDecision:()=>{}}));
  assert.doesNotMatch(html(true),/example.org|private snippet/);
  assert.match(html(false),/href="https:\/\/example.org\/a"/);
  assert.match(html(false),/주제 유사도 0.81/);
  assert.doesNotMatch(html(false),/example.org\/b/);
});
