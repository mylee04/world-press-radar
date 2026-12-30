import assert from 'node:assert/strict';
import { test } from 'node:test';
import { radarFeedback, radarMatches, radarMaxBytes, readRadarImport, type RadarFilters } from './radar-import';

const category = {name:'재무',is_material:false,priority:null,sub_categories:[
  {name:'채무',is_material:true,priority:0,sub_categories:[]},
]};
const record = {
  title:'검토용 예시',external_id:'id_123',source:{name:'기관지'},url:'https://example.org/main',
  is_clustered:true,publication_datetime:'2026-12-30T16:30:00+09:00',
  categories:[{name:'환경',is_material:true}],sub_articles:[{external_id:'sub',url:'https://example.org/other'}],
  company_articles:[
    {company:{name:'가나다',country:'KR',customer_reference:'private-reference'},via_sub_article:'sub',categories:[category]},
    {company:{name:'다른 회사'},via_sub_article:null,categories:[{name:'노무',is_material:true}]},
  ], snippet:'private-excerpt',body:'secret-body',access_token:'secret-token',
};
const parse = (v:unknown) => readRadarImport(JSON.stringify(v));
const filter:RadarFilters = {company:'가나다',category:'채무',material:true,status:''};

test('maps SDK pages and nested company evidence without retaining the cursor or private fields', () => {
  const first = {results:[record],next_key:'private-cursor',total_results:2};
  const result = parse(first);
  const [a] = result.articles;
  assert.equal(result.partial,true);
  assert.equal(a.companies[0].via,0);
  assert.equal(a.links[0],'https://example.org/other');
  assert.equal(a.at,Date.parse('2026-12-30T07:30:00Z'));
  assert.equal(a.clustered,true);
  assert.deepEqual(a.companies[0].categories[1],{path:'재무 › 채무',material:true,priority:0});
  assert.doesNotMatch(JSON.stringify(result),/private-|secret-/);
  assert.equal(parse([first,{results:[{...record,external_id:'new'}],next_key:''}]).partial,false);
  assert.equal(parse([record,record]).duplicates,1);
  assert.throws(() => parse([record,{...record,title:'충돌'}]));
});

test('filters match one company and one category, with article-level classifications kept separate', () => {
  const [a] = parse([record]).articles;
  assert.equal(radarMatches(a,filter),true);
  assert.equal(radarMatches(a,{...filter,category:'환경'}),false);
  assert.equal(radarMatches(a,{...filter,category:'노무'}),false);
  assert.equal(radarMatches(a,{...filter,company:'',category:'환경'}),true);
  assert.equal(radarMatches(a,{...filter,status:'pending'},'risk_confirmed'),false);
  assert.equal(radarMatches(a,{...filter,status:'false_positive'},'false_positive'),true);
});

test('exports only valid IDs and feedback types belonging to the imported batch', () => {
  const ids = ['id_123','id-2','id-3',undefined,'https://token','sk-test'];
  const {articles} = parse(ids.map(external_id => ({...record,external_id})));
  assert.deepEqual(articles.map(a => a.id),['id_123','id-2','id-3','','','']);
  const payload = radarFeedback(articles,new Map([['id_123','risk_confirmed'],['id-2','no_risk'],
    ['id-3','false_positive'],['','risk_confirmed'],['other_id','no_risk']]));
  assert.deepEqual(payload,[{article:'id_123',feedback_type:'risk_confirmed'},{article:'id-2',feedback_type:'no_risk'},
    {article:'id-3',feedback_type:'false_positive'}]);
});

test('unsafe links stay inert, limits and malformed files fail without echoing their contents', () => {
  const [a] = parse([{...record,url:'javascript:alert(1)',sub_articles:[
    {url:'https://a:b@example.org/'},{url:'https://example.org/?access_token=SECRET'},{url:'data:text/html,test'}]}]).articles;
  assert.equal(a.url,'');
  assert.deepEqual(a.links,['','','']);
  assert.throws(() => readRadarImport('SECRET'),e => e instanceof Error && !e.message.includes('SECRET'));
  assert.throws(() => readRadarImport(' '.repeat(radarMaxBytes+1)),/5MB/);
  assert.throws(() => parse(Array(501).fill(record)));
  assert.throws(() => parse([{...record,publication_datetime:'2026-02-30T01:00:00Z'}]));
  assert.throws(() => parse([{...record,categories:[{name:'오류',is_material:'false'}]}]));
  let nested:unknown = category;
  for (let i=0;i<6;i++) nested = {...category,sub_categories:[nested]};
  assert.throws(() => parse([{...record,categories:[nested]}]),/분류 단계/);
});
