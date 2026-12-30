import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreRows, type Choice, type Watch } from './press-match';
import { riskSignals, riskTopics, type RiskTopic } from './press-risk-topics';

const watch:Watch={
  id:'fixture',revision:1,auto:true,input:'kr',rows:[],
  criteria:{
    name:'가상 기관',keywords:['군포시','Gunpo','軍浦市'],context:['산본역'],topics:[],
    alerts:['화재','대피','수사','민원','긴급','특별 점검','evacuation'],exclusions:['동명 상점'],
  },
};
const time='2026-12-30T09:00:00Z';
function item(title:string,choice?:Choice,snippet='') {
  const [row]=scoreRows(watch.criteria,[{
    title,snippet,source:'가상신문',sourceCountry:'KR',country:'KR',language:'ko',
    publicationDatetime:time,url:'https://example.org/1',
  }],new Map(),'local',[],time);
  if (choice) row.decisions.push({choice,at:time,reviewer:'담당자',reason:'검수 메모'});
  return row;
}
const classify=(title:string,choice?:Choice)=>riskSignals(watch,item(title,choice));

test('categories require title evidence and a strong action outranks an incidental issue',()=>{
  const cases:[RiskTopic,string,boolean][]=[
    ['safety','군포시 공장 화재로 주민 30명 대피',true],
    ['cyber','군포시 개인정보 2만 건 유출',true],
    ['integrity','계약 논란에 경찰, 군포시청 압수수색',true],
    ['finance','군포시 예산 삭감에 주민 반발',false],
    ['disruption','군포시 전산망 마비로 민원 접수 차질',true],
    ['public','군포시 정책에 상인 반발',false],
    ['other','군포시 도로 특별 점검',false],
  ];
  assert.equal(cases.length,Object.keys(riskTopics).length);
  for (const [category,title,material] of cases) {
    const r=classify(title);
    assert.equal(r?.category,category,title);
    assert.equal(r.direct,true);
    assert.equal(r.material,material);
    assert.equal(r.priority,material?'high':'normal');
    assert.match(r.reasons.join(' '),/제목 검색어 · 군포시/);
  }
  assert.equal(classify('군포시 공공도서관 개관'),null);
});

test('context, previous snippet matches and model tone do not establish material impact',()=>{
  const location=classify('산본역 정전으로 승객 80명 대피');
  assert.equal(location?.direct,false);
  assert.equal(location.material,false);
  assert.equal(location.priority,'normal');
  assert.ok(location.reasons.some(r=>r.includes('산본역')));
  const incidental=classify('Gunpower confirms a data breach');
  assert.equal(incidental?.direct,false);
  assert.equal(incidental.material,false);
  const snippet=item('인근 도시 문화제 개막',undefined,'군포시 화재 발생');
  snippet.article.snippet='';
  const old=riskSignals(watch,snippet);
  assert.equal(old?.direct,false);
  assert.equal(old.material,false);
  assert.equal(old.category,'other');
  assert.equal(old.priority,'low');
  const tone=item('군포시 공공도서관 개관');
  tone.match.tone='부정 가능성';
  assert.equal(riskSignals(watch,tone)?.priority,'low');
  tone.model='keyword-only';
  assert.equal(riskSignals(watch,tone),null);
});

test('latest verdict controls eligibility and urgency without asserting an event',()=>{
  const title='군포시 공장 화재 발생';
  for (const choice of ['exclude','mute'] as const) assert.equal(classify(title,choice),null);
  assert.equal(classify('부산시 대피 명령'),null);
  assert.equal(classify('부산시 대피 명령','include')?.material,false);
  const muted=item(title);
  muted.match.learned='mute';
  assert.equal(riskSignals(watch,muted),null);
  const row=item('정례 회의 개최','priority');
  const human=riskSignals(watch,row);
  assert.equal(human?.priority,'high');
  assert.equal(human.material,false);
  assert.doesNotMatch(JSON.stringify(human),/검수 메모/);
  row.decisions.push({...row.decisions[0],choice:'reset'});
  assert.equal(riskSignals(watch,row),null);
  assert.equal(classify('군포시 동명 상점 화재 발생')?.material,false);
});

test('prevention, training, awards and misleading Korean substrings do not raise incident candidates',()=>{
  for (const title of [
    '군포시 화재 예방 캠페인', '군포시 공장 화재 발생 가정 대피 훈련', '군포시 재난 대응 교육', '군포시 대피 교육',
    '군포시 민원 처리 우수사례 대상 수상', '군포시 긴급 복지 지원', '군포시 민원실 연장 운영',
    '군포시 문화재 보존 사업 추진', 'Gunpo hosts evacuation drill', 'Gunpo receives fraud prevention award',
  ]) assert.equal(classify(title),null,title);
  const manual=classify('군포시 주민 대피 훈련','priority');
  assert.equal(manual?.priority,'high');
  assert.equal(manual.material,false);
  assert.equal(classify('군포시 소방 훈련 도중 1명 사망')?.material,true);
});

test('denials, speculative events and completed recovery are explicitly qualified',()=>{
  for (const title of [
    '군포시 개인정보 2만 건 유출 의혹', '군포시청 압수수색 사실무근', '군포시 전산망 마비 후 복구 완료', '군포시 0명 사망',
    '군포시 대피 명령 해제', 'Gunpo denies reports of a citywide outage', 'Gunpo did not issue an evacuation order',
    'Gunpo could face a mass blackout', 'Gunpo evacuation order lifted',
  ]) {
    const signal=classify(title);
    assert.equal(signal?.priority,'low',title);
    assert.equal(signal.material,false);
    assert.ok(signal.reasons.some(x=>/부인|종결|의혹/.test(x)));
  }
});

test('international titles use local lexical signals even without a configured alert',()=>{
  const cases:[string,RiskTopic,boolean][]=[
    ['Gunpo confirms a data breach','cyber',true],
    ['Police raid Gunpo city hall','integrity',true],
    ['Gunpo contract terminated','finance',true],
    ['Floodwater triggers evacuation of a shopping arcade in Gunpo','safety',true],
    ['Gunpo faces public backlash','public',false],
    ['軍浦市内で火災、避難呼びかけ','safety',false],
    ['軍浦市发生停电，居民疏散','safety',false],
  ];
  for (const [title,category,material] of cases) {
    const signal=classify(title);
    assert.equal(signal?.category,category,title);
    assert.equal(signal.material,material,title);
  }
});
