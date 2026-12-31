import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Article } from './foreign-monitor';
import {
  evidenceCsv, feedback, feedbackReason, feedbackSummary, parseCriteria, scoreRows, screen,
  screeningTexts, selectedRow, semanticInput,
  type Choice, type Corpus, type Screened,
} from './press-match';
import { retainRows } from './press-service';

const profile = parseCriteria({
  name: ' 서울시 ', keywords: ['Seoul', ' 서울 ', '서울', 'US'], topics: ['교통'],
  exclusions: ['Seoul BBQ'], alerts: ['evacuation'],
});
const at = '2026-12-30T01:00:00Z';
function article(title: string, id = '1'): Article {
  return {title, url: 'https://example.org/' + id, country: '', sourceCountry: 'JP',
    source: 'Test', snippet: '', publicationDatetime: at, language: 'en'};
}
function score(item: Article): Screened {
  return scoreRows(profile, [item], new Map(), 'test', [], at)[0];
}
function decision(choice: Choice) {
  return {choice, at, reviewer: '담당자', reason: '원문 대조'};
}

test('criteria normalize, deduplicate and reject invalid or unbounded queries', () => {
  assert.equal(profile.name, '서울시');
  assert.deepEqual(profile.keywords, ['Seoul', '서울', 'US']);
  assert.throws(() => parseCriteria({...profile, keywords: [], topics: []}));
  assert.throws(() => parseCriteria({...profile, alerts: ['x\ny']}));
  assert.throws(() => parseCriteria({...profile, keywords: Array(61).fill('test')}));
});

test('matches multilingual text in titles or snippets while respecting short Latin boundaries', () => {
  const classify = (title: string, snippet='') => screen(profile, {...article(title), snippet}, new Map());
  assert.equal(classify('ＳＥＯＵＬ transit').hit, 'Seoul');
  assert.equal(classify('교통', '서울시에서 발표').hit, '서울');
  assert.equal(classify('Industrial news').hit, '');
  assert.equal(classify('New US policy').hit, 'US');
  assert.equal(classify('Seoul BBQ opens').kind, 'exclude');
  assert.equal(classify('Seoul BBQ evacuation').kind, 'review');
  assert.equal(classify('Seoul evacuation').urgent, 'evacuation');
  assert.equal(classify('Paris evacuation').urgent, '');
});

test('semantic candidates are independent of keywords and never auto-approved', () => {
  const item = article('The capital introduces a commuter pass');
  const classify = (similarity: number) => screen(profile, item,
    new Map([[item.title, [1,0]], ['교통', [similarity, Math.sqrt(1 - similarity ** 2)]]]));
  assert.equal(classify(.56).kind, 'candidate');
  assert.equal(classify(.39).kind, 'review');
  assert.equal(classify(.38).kind, 'exclude');
  assert.equal(classify(.8).hit, '');
  assert.equal(classify(.8).topic, '교통');
  assert.equal(selectedRow(score(article('Seoul rail fares'))), false);
});

test('follow and mute apply to similar stories until reset, without matching their own URL', () => {
  const prior = score(article('Transport changes', 'prior'));
  const next = article('Metro changes');
  const keyword = article('Seoul train disruptions');
  const corpus: Corpus = new Map([[prior.article.title,[1,0]], [next.title,[.8,.6]], [keyword.title,[.8,.6]]]);
  prior.decisions.push(decision('follow'));
  assert.equal(screen(profile, next, corpus, [prior]).kind, 'candidate');
  assert.equal(screen(profile, prior.article, corpus, [prior]).learned, '');
  assert.equal(selectedRow(prior), true);
  prior.decisions.push(decision('mute'));
  assert.equal(screen(profile, keyword, corpus, [prior]).kind, 'exclude');
  assert.equal(selectedRow(prior), false);
  prior.decisions.push(decision('reset'));
  assert.equal(screen(profile, keyword, corpus, [prior]).kind, 'candidate');
  assert.equal(screen(profile, next, corpus, [prior]).kind, 'exclude');
});

function judged(title:string,choice:Choice,id=title) {
  const row=score(article(title,id));
  row.decisions.push(decision(choice));
  return row;
}

function compare(title:string, history:Screened[], topic=0, criteria=profile, id='next') {
  const corpus: Corpus=new Map(history.map(r=>[r.article.title,[0.9,Math.sqrt(0.19)]]));
  corpus.set(title,[1,0]);
  corpus.set('교통',[topic,Math.sqrt(1-topic**2)]);
  return scoreRows(criteria,[article(title,id)],corpus,'test',history,at)[0];
}

test('profile decisions promote only one step with independent, consistent neighbors and never select a row',()=>{
  const pair=[judged('New subway pass','include'),judged('Rail fares','priority')];
  const title='Metro tickets';
  const next=compare(title,pair);
  assert.equal(next.match.kind,'review');
  assert.equal(selectedRow(next),false);
  assert.equal(next.match.urgent,'');
  assert.deepEqual(next.match.feedback,{support:2,oppose:0,confidence:'medium',closest:.9,effect:'promote'});
  assert.ok(feedbackReason(next.match.feedback!).includes('관련 2건'));
  assert.equal(compare(title,pair,.46).match.kind,'candidate');
  assert.equal(compare(title,[...pair,judged('Transit cards','include')]).match.feedback?.confidence,'high');
  assert.equal(compare(title,[]).match.kind,'exclude');
  assert.equal(compare(title,pair,.46,{...profile,context:['산본역']}).match.kind,'exclude');
  assert.equal(compare('산본역 이용료',pair,.46,{...profile,context:['산본역']}).match.kind,'candidate');
  assert.equal(compare('Seoul BBQ',pair).match.kind,'exclude');
  pair[0].decisions.push(decision('reset'));
  assert.equal(compare(title,pair).match.feedback?.confidence,'low');
  assert.equal(compare(title,pair).match.kind,'exclude');
});

test('negative feedback can lower semantic candidates to review without hiding keyword or urgency matches',()=>{
  const misses=[judged('Food fair','exclude'),judged('Barbecue','exclude')];
  const next=compare('Market',misses,.72);
  assert.equal(next.match.kind,'review');
  assert.equal(next.match.feedback?.effect,'demote');
  assert.equal(compare('Market',misses,.45).match.kind,'review');
  assert.equal(compare('Seoul market',misses,.72).match.kind,'candidate');
  assert.equal(compare('Market evacuation',misses,.72).match.kind,'candidate');
  assert.equal(compare('Market evacuation',misses,.72).match.urgent,'evacuation');
  assert.equal(compare('Market',misses,.72).match.learned,'');
});

test('contradictions, duplicate copies and the article itself do not create false consensus',()=>{
  const first=judged('Bus tickets','include','first');
  const second=judged('Metro fares','priority','second');
  const mixed=compare('Trains',[first,second,judged('Tram ride','exclude')]);
  assert.equal(mixed.match.feedback?.confidence,'mixed');
  assert.equal(mixed.match.kind,'exclude');
  const both=compare('Trains',[judged('Rail','follow'),judged('Trams','mute')],.42);
  assert.equal(both.match.kind,'review');
  assert.equal(both.match.learned,'');
  assert.equal(both.match.feedback?.confidence,'mixed');
  assert.equal(compare('Trains',[first,second],0,profile,'second?utm_source=feed#news').match.feedback?.support,1);
  assert.equal(compare('Trains',[first,judged('BUS   TICKETS','include','copy')]).match.kind,'exclude');
  assert.equal(compare('Trains',[first,judged('Trains','include','copy')]).match.kind,'exclude');
  assert.equal(compare('Trains',[first,second,judged('Tram ride','mute')],.6).match.learned,'mute');
  assert.equal(feedback([first,{...first,decisions:[{...decision('reset'),at:'2026-12-31T01:00:00Z'}]}]).length,0);
});

test('bounded ordinary examples preserve explicit controls and title-only inputs while blocked publishers bypass inference',()=>{
  const history=Array.from({length:50},(_,i)=>judged('Example '+i,'include'));
  history.push(judged('Keep following','follow'));
  assert.equal(feedback(history).length,41);
  const restricted={...article('Seoul event'),url:'https://news.hankookilbo.com./event'};
  const byName={...article('Seoul visit'),source:'한국일보',url:''};
  const titled={...article('Rail policy'),source:'',url:''};
  const excluded=judged('Seoul visit','include');
  excluded.article.source='한국일보';
  assert.equal(semanticInput(restricted),false);
  assert.equal(semanticInput(byName),false);
  assert.equal(semanticInput(titled),true);
  assert.deepEqual(screeningTexts(profile,[restricted,byName],history),[]);
  const texts=screeningTexts(profile,[restricted,byName,titled],[excluded,...history]);
  assert.ok(texts.includes('Keep following') && texts.includes('Rail policy'));
  assert.ok(!texts.includes('Seoul visit') && !texts.includes('Seoul event'));
  const corpus:Corpus=new Map([[restricted.title,[1,0]],[titled.title,[1,0]],['교통',[1,0]]]);
  const [blocked,allowed]=scoreRows(profile,[restricted,titled],corpus,'test',history,at);
  assert.equal(blocked.model,'keyword-only');
  assert.equal(blocked.match.feedback,undefined);
  assert.equal(blocked.match.kind,'candidate');
  assert.equal(allowed.match.similarity,1);
});

test('outcomes compare retained prior adjustments only against subsequent active decisions',()=>{
  const good=[judged('Buses','priority'),judged('Trains','include')];
  const bad=[judged('Food','exclude'),judged('Markets','exclude')];
  const selected=compare('Tickets',good);
  const rejected=compare('Streets',good);
  const pending=compare('Cars',good);
  const restored=compare('Parking',bad,.8);
  selected.decisions.push(decision('include'));
  rejected.decisions.push(decision('exclude'));
  restored.decisions.push(decision('exclude'),decision('reset'));
  const rows=[selected,rejected,pending,restored,...good,...bad];
  const stats=feedbackSummary(rows);
  assert.deepEqual(stats.promote,{total:3,reviewed:2,agreed:1});
  assert.deepEqual(stats.demote,{total:1,reviewed:0,agreed:0});
  const csv=evidenceCsv({id:'x',criteria:profile,auto:true,input:'rss',revision:1,rows});
  assert.ok(csv.includes('관련 2건') && csv.includes('하향'));
  assert.ok(!csv.includes('Tickets') && !csv.includes('Parking'));
});

test('retention strips excerpts, preserves decisions and does not extend first-seen time', () => {
  const fresh = score({...article('Seoul report'), snippet: 'do not save'});
  const reviewed = retainRows([fresh], []).rows[0];
  assert.equal(reviewed.article.snippet, '');
  assert.equal(fresh.article.snippet, 'do not save');
  const refresh = {...fresh, at:'2026-12-31T01:00:00Z'};
  assert.equal(retainRows([refresh],[reviewed]).rows[0].at, at);
  reviewed.decisions.push(decision('exclude'));
  const many = Array.from({length:205}, (_,i) => score(article('Seoul policy', 'new'+i)));
  const result = retainRows([refresh, ...many], [reviewed]);
  assert.equal(result.trimmed, true);
  assert.equal(result.rows.length, 200);
  assert.deepEqual(result.rows.filter(r => r.article.url === fresh.article.url), [reviewed]);
  const misses = many.map(row => score({...row.article, title:'Paris'}));
  const sample = retainRows(misses, []).rows;
  assert.equal(new Set(sample.map(r => r.article.url)).size, 5);
});

test('evidence CSV escapes formula cells and newlines, keeps every review, omits article text', () => {
  const row = score({...article('Seoul report'), snippet:'private excerpt', source:'\t=TEST()'});
  row.decisions.push({...decision('priority'), reviewer:'@name', reason:'a,"b"\nc'}, decision('reset'));
  const csv = evidenceCsv({id:'x', criteria:{...profile,name:'＋TEST'}, auto:false, input:'news', revision:2, rows:[row]});
  assert.equal(csv.split('\r\n').length, 3);
  for (const value of ["' =TEST()", "'@name", "'＋TEST", 'a,""b"" c', '긴급', '판정 취소']) assert.ok(csv.includes(value));
  assert.ok(!csv.includes('private excerpt') && !csv.includes('Seoul report'));
});

test('release phrases require independent search terms or identifiers and have bounded inputs',()=>{
  const input={...profile,keywords:[],topics:[],anchors:['새뜰공원'],releasePhrases:[' 공원 정비 ','공원 정비']};
  assert.deepEqual(parseCriteria(input).releasePhrases,['공원 정비']);
  assert.throws(()=>parseCriteria({...input,anchors:[],topics:['환경']}));
  assert.throws(()=>parseCriteria({...input,releasePhrases:['문'.repeat(301)]}));
  assert.throws(()=>parseCriteria({...input,releasePhrases:Array(13).fill('새 사업')}));
  assert.throws(()=>parseCriteria({...input,anchors:'새뜰공원'}));
  assert.throws(()=>parseCriteria({...input,ambiguous:['새뜰\n대']}));
});

test('semantic press release review needs corroboration and includes evidence without selecting the article',()=>{
  const phrase='새뜰공원 산책로 재정비';
  const criteria=parseCriteria({...profile,keywords:['해솔시'],topics:[],context:['솔빛동'],anchors:['새뜰공원'],releasePhrases:[phrase]});
  const item={...article('산책길 새 단장'),snippet:'새뜰공원 개장'};
  const key=item.title+' '+item.snippet;
  const vectors:Corpus=new Map([[key,[1,0]],[item.title,[1,0]],[phrase,[.65,Math.sqrt(1-.65**2)]]]);
  assert.ok(screeningTexts(criteria,[item],[]).includes(phrase));
  const rows=scoreRows(criteria,[item],vectors,'test',[],at);
  assert.equal(rows[0].match.kind,'review');
  assert.deepEqual(rows[0].match.release,{phrase,similarity:.65,anchor:'새뜰공원'});
  assert.equal(selectedRow(rows[0]),false);
  const csv=evidenceCsv({id:'test',criteria,rows,revision:2,auto:false,input:'kr-news'});
  assert.ok(csv.includes(phrase)&&csv.includes('0.6500'));
  assert.equal(screen(criteria,article(item.title),vectors).kind,'exclude');
  assert.equal(screen(criteria,item,new Map([[key,[1,0]],[phrase,[.649,0]]])).kind,'exclude');
  assert.equal(screen(criteria,article('해솔시 지원'),vectors).kind,'candidate');
});

test('explicit rules and publisher model restrictions take precedence over release similarity',()=>{
  const item=article('새뜰공원 어린이 놀이터 조성');
  const phrase='놀이터 신설';
  const criteria=parseCriteria({...profile,keywords:[],topics:[],anchors:['새뜰공원'],releasePhrases:[phrase]});
  const vectors:Corpus=new Map([[item.title,[1,0]],[phrase,[1,0]],['다른 공원 놀이터',[1,0]]]);
  assert.equal(screen(criteria,item,vectors).kind,'review');
  assert.equal(screen({...criteria,exclusions:['놀이터']},item,vectors).kind,'exclude');
  assert.equal(screen(criteria,item,vectors,[judged('다른 공원 놀이터','mute')]).kind,'exclude');
  const restricted={...item,source:'한국일보'};
  assert.deepEqual(screeningTexts(criteria,[restricted],[]),[]);
  assert.equal(screen(criteria,restricted,vectors).release,undefined);
  assert.equal(screen(criteria,restricted,vectors).kind,'exclude');
});

test('ambiguous aliases do not establish identity even with topic or history matches',()=>{
  const criteria=parseCriteria({...profile,keywords:['해솔','하늘빛','해솔시'],context:['해솔'],anchors:['별빛재단'],ambiguous:['해솔대','하늘빛']});
  const row=compare('해솔 대학교 교육 사업',[judged('대학 사업','follow')],.98,criteria);
  assert.equal(row.match.hit,'');
  assert.equal(row.match.ambiguous,'해솔대');
  assert.equal(row.match.kind,'exclude');
  assert.equal(screen(criteria,article('배우 하늘빛 출연'),new Map()).kind,'exclude');
  assert.equal(screen(criteria,article('하늘빛 별빛재단 행사'),new Map()).kind,'review');
  assert.equal(screen(criteria,article('해솔대와 해솔시 협약'),new Map()).kind,'candidate');
  assert.equal(screen(criteria,article('해솔시 지원'),new Map()).kind,'candidate');
});

test('agency context distinguishes a district alias from university names and unrelated verb forms',async()=>{
  const {agencyCriteria}=await import('./agency-presets');
  const c=parseCriteria(agencyCriteria.chungnam);
  const rows=scoreRows(c,['내포 청년 정주 대책','충남대와 공주대 총장 회의','위험을 내포한 조치','충남도와 충남대 공동 사업'].map(title=>({
    title,source:'매체',sourceCountry:'KR',language:'ko',country:'',url:'https://example.org/article',snippet:'',publicationDatetime:'2026-12-30T01:00:00Z'
  })),new Map(),'keyword-only',[],new Date().toISOString());
  assert.deepEqual(rows.map(r=>r.match.kind),['review','exclude','exclude','candidate']);
});

const municipality = parseCriteria({
  name:'바람도 모의 검수', keywords:['바람도'], context:['도지사','도청','푸른골'],
  anchors:['산울군','소리문화재단','솔빛진흥원'], ambiguous:['바람대학교'],
  exclusions:['공연 예매'], alerts:['긴급'], topics:[],
  releasePhrases:['바람도가 달토끼과학관에서 천체관측 프로그램을 운영한다.'],
});

test('a generic office is not a location and a second independent clue still works',()=>{
  const check=(title:string)=>screen(municipality,article(title),new Map());
  assert.equal(check('다른 도지사 긴급 회의').kind,'exclude');
  assert.equal(check('휴대전화 도청 논란').kind,'exclude');
  assert.equal(check('도청 회의에 푸른골 주민 참여').context,'푸른골');
  assert.equal(check('도지사, 산울군 방문').kind,'review');
  assert.equal(check('바람도청 도지사 간담회').kind,'candidate');
  assert.equal(check('바람대학교, 타 지역 도청과 협약').kind,'exclude');
});

test('configured partners with evidence of an official role enter review only',()=>{
  const check=(title:string,snippet='')=>screen(municipality,{...article(title),snippet},new Map());
  assert.equal(check('산울군청, 전통시장 자체 점검').kind,'exclude');
  assert.equal(check('신입사원, 솔빛진흥원 출신').kind,'exclude');
  assert.equal(check('소리문화재단 인근에서 사고').kind,'exclude');
  assert.equal(check('소리 문화 재단과 공동 주관하는 전시회').kind,'review');
  const result=check('산울군, 기술 협력 발표','솔빛진흥원이 공동으로 참여한다.');
  assert.equal(result.kind,'review');
  assert.equal(result.context,'솔빛진흥원');
  assert.equal(check('소리문화재단 주최 공연 예매').kind,'exclude');
});

test('a specific venue in an agency release needs corroboration and semantic support',()=>{
  const phrase=municipality.releasePhrases![0];
  function check(title:string,similarity=.84,release=phrase,source='매체'){
    return screen({...municipality,releasePhrases:[release]},{...article(title),source},
      new Map([[title,[1,0]],[release,[similarity,Math.sqrt(1-similarity**2)]]]));
  }
  const title='달토끼과학관 천체관측 행사 개막';
  assert.equal(check(title).kind,'review');
  assert.equal(check(title).release?.anchor,'달토끼과학관');
  assert.equal(check(title,.4).kind,'exclude');
  assert.equal(check(title,.95,phrase,'한국일보').kind,'exclude');
  assert.equal(check(title,.95,phrase.replace('바람도','다른도')).kind,'exclude');
  assert.equal(check('달토끼과학관 신임 관장').kind,'exclude');
  assert.equal(check('다른 과학관 천체관측 프로그램 운영').kind,'exclude');
  assert.equal(check('바람대학교 달토끼과학관 천체관측').kind,'exclude');
  assert.equal(check('달토끼과학관 천체관측 공연 예매').kind,'exclude');
});
