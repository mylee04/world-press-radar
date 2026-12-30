import {test} from 'node:test';
import assert from 'node:assert/strict';
import {briefCommand, type BriefWatch, type Suggestion} from './press-briefing';
import {checkedDraft,parseSummaryRequest,startSummary,summarizing} from './press-summary';
import {outline} from './press-overview';
import {domesticReport} from './domestic-report';
import sample from '../data/domestic-preview.json';
import type {Screened} from './press-match';

const now=Date.parse('2026-12-30T09:00:00Z');
function issue(){
  const w:BriefWatch={id:'test',revision:1,criteria:sample.criteria,input:'kr',rows:sample.rows as Screened[],auto:true};
  const b=briefCommand(w,{op:'create',day:'2026-12-30',edition:'조간',revision:0},now).selected!;
  return {w,b};
}
const model='로컬 모의 모델';
const output=(summary:string)=>JSON.stringify({summary,model});

test('summary request requires live draft identity and explicit permission for input text',()=>{
  const {b}=issue();
  const input={index:0,created:b.created,version:b.version,text:'검토 대상 문장을 기사 작성자가 명시적으로 허가한 경우만 분석합니다.'};
  assert.throws(()=>parseSummaryRequest(b,input));
  assert.throws(()=>parseSummaryRequest(b,{...input,index:40,permitted:true}));
  assert.throws(()=>parseSummaryRequest(b,{...input,version:98,permitted:true}));
  assert.equal(parseSummaryRequest(b,{...input,permitted:true}).text,input.text);
  assert.throws(()=>checkedDraft(output('최종 규모는 31억 원이다.'),'3억 원 배정'));
  assert.throws(()=>checkedDraft(output('군포시가 내년부터 무료 배차를 시행한다.'),'군포시, 무료 운행 검토'));
  const s=checkedDraft(output('군포시는 배차 간격을 10분으로 조정하는 방안을 검토한다.'),'군포시, 무료 운행 검토','배차 간격 10분');
  assert.equal(s.source,'text');
});

test('background inference groups equal headlines, never replaces manual text or sends full articles',async()=>{
  const {b}=issue();
  b.edits[0].summary='편집 중인 내용';
  const seen=new Set<string>();
  const values:Suggestion[]=[];
  const generate=async(title:string,body?:string)=>{
    assert.equal(body,undefined);
    assert.ok(!seen.has(title));
    seen.add(title);
    return output('가상의 내용으로 심의를 진행한다.');
  };
  const collect=(i:number,s:Suggestion)=>{values.push(s);return true;};
  assert.ok(startSummary('profile',b,{},collect,generate));
  assert.equal(startSummary('profile',b,{},collect,generate),false);
  for(let i=0;i<30&&summarizing('profile',b);i++)await new Promise(r=>setTimeout(r,2));
  assert.equal(seen.size,new Set(b.rows.slice(1).map(r=>r.article.title)).size);
  assert.equal(values.length,b.rows.length-1);
  assert.ok(values.every(s=>s.source==='title'&&s.summary));
  assert.equal(b.edits[0].summary,'편집 중인 내용');
});

test('overview uses included editorial text only and daily print keeps both editions',()=>{
  const {w,b}=issue();
  const edits=b.edits.map((e,i)=>({...e,include:i!==0,summary:i===0?'제외 자료':'확인된 보도입니다.'}));
  const draft={...b,edits,suggestions:{0:{source:'title' as const,model,summary:'미검수 제목'}}};
  const {overview,total}=outline(draft);
  assert.ok(!overview.includes('제외')&&!overview.includes('미검수')&&overview.includes('확인된'));
  assert.equal(total,b.rows.length-1);
  function approve(x:typeof b){
    return briefCommand(w,{op:'approve',key:x.key,created:x.created,version:x.version,edits:x.edits,
      reviewer:'담당',basis:'가상 예시',rights:true,overview},now);
  }
  approve(draft);
  const pm=briefCommand(w,{op:'create',day:b.issue.day,edition:'석간',revision:0},now).selected!;
  const daily=approve({...pm,edits:pm.edits.map(e=>({...e,summary:'석간 요약'}))}).daily!;
  const report=domesticReport({...daily,scheduled:daily.issue,daily:true,demo:true,label:'기관 브리핑'});
  assert.equal(report?.issue,b.issue.day+' 일간');
  assert.equal(report?.items.length,daily.entries.length);
  assert.equal(report?.overview,daily.overview);
});

test('automatic summaries leave unchecked review rows for on-demand processing',async()=>{
  const {b}=issue();
  b.edits.forEach((e,i)=>e.include=i===0);
  const processed:number[]=[];
  const store=(i:number)=>{processed.push(i);return true;};
  const generate=async()=>output('지역 관련 보도입니다.');
  assert.ok(b.rows.length>1);
  assert.equal(startSummary('automatic',b,{includedOnly:true},store,generate),true);
  while(summarizing('automatic',b))await new Promise(resolve=>setTimeout(resolve,5));
  assert.deepEqual(processed,[0]);
  assert.equal(startSummary('automatic',b,{index:1},store,generate),true);
  while(summarizing('automatic',b))await new Promise(resolve=>setTimeout(resolve,5));
  assert.deepEqual(processed,[0,1]);
});
