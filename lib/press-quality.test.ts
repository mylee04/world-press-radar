import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import type { BriefWatch } from './press-briefing';
import type { Screened } from './press-match';
import { expireEvidence, lookupEvidence, observe, webKey, type EvidenceResult } from './press-observation';
import { batchCsv, compare, evidenceKeys, liveInput, period, qualityCsv, type EvaluationInput } from './press-quality';
import { parseReference, parseObserved, parseReceipts, type ReferenceRow } from './press-reference';
import { pressRequest } from './press-service';

const agency='가상기관', source='예시신문';
const start=Date.parse('2026-12-30T00:00:00+09:00'),day=86400000,end=start+day;
const url=(n:number)=>'https://example.org/article?id='+n;
function ref(n:number,relevant=true,published=start):ReferenceRow{
  return {agency,source,published,id:url(n),relevant,kind:'web'};
}
function observed(n:number,selected:boolean,collected=start+1000){
  return {agency,source,id:url(n),kind:'web' as const,published:start,selected,collected};
}
function fixture(changes:Partial<EvaluationInput>={}):EvaluationInput{
  return {agency,start,end,now:end+10000,gold:[ref(1)],observations:[],slots:[],warnings:[],provenance:'독립 표본',...changes};
}
function watch():BriefWatch{
  return {id:'test-web',input:'kr',criteria:{name:agency,keywords:['private-criteria'],topics:[],exclusions:[],alerts:[]},
    auto:true,revision:1,rows:[]};
}
function article(n:number,kind:Screened['match']['kind']='exclude',t=start):Screened{
  const at=new Date(t).toISOString();
  return {at,rule:'original-rule',model:'original-model',decisions:[],
    article:{url:url(n)+'&utm_source=test',title:'private-title',snippet:'private-body',source,
      sourceCountry:'KR',language:'ko',publicationDatetime:at,country:''},
    match:{kind,hit:'private-hit',against:'',urgent:'',similarity:null,topic:'',learned:'',tone:''}};
}

test('quality separates collection gaps from selection errors and excludes unlabelled observations',()=>{
  const report=compare(fixture({
    gold:[ref(1),ref(2),ref(3),ref(4),ref(5,false),ref(6,false),ref(7,false),ref(8,false),ref(9,false)],
    observations:[observed(1,true),observed(2,false),observed(4,true,end),observed(5,true),
      observed(6,false),observed(7,false),observed(9,true,end+1),observed(10,true)],
  }));
  assert.deepEqual(report.items.map(x=>x.result),['hit','rejected','absent','late','falseAlarm','correct','correct','unseen','unseen']);
  const t=report.total;
  assert.deepEqual([t.tp,t.fp,t.fn,t.tn,t.uncollected,t.late,report.outside],[1,1,1,2,1,1,1]);
  assert.deepEqual([t.coverage,t.recall,t.miss,t.screenRecall,t.precision,t.noise,t.falseRate].map(m=>[m.value,m.total]),
    [[2,4],[1,4],[3,4],[1,2],[1,2],[1,2],[1,3]]);
  assert.equal(t.falseRate.label,'33.3%');
  assert.match(qualityCsv(report),/관련 · 기간 후 수집/);
});

test('inclusive KST days, deadlines and receipts use the same exclusive upper bound',()=>{
  assert.deepEqual(period('2026-12-30','2026-12-30'),{start,end});
  assert.throws(()=>period('2026-02-29','2026-03-01'));
  assert.throws(()=>period('2026-12-31','2026-12-30'));
  const report=compare(fixture({
    gold:[ref(1),ref(2,true,start-1),ref(3,false,end),{...ref(4,false,end-1),kind:'broadcast'}],
    slots:[{key:'A',state:'접수',due:start,received:start},{key:'B',state:'접수',due:end-1,received:end},
      {key:'C',state:'미확인',due:start+1000},{key:'D',state:'미접수',due:end}],
  }));
  assert.deepEqual(report.groups.map(g=>[g.kind,g.count]),[['web',1],['broadcast',1]]);
  assert.equal(report.skipped,2);
  assert.deepEqual([report.delivery.onTime,report.delivery.late,report.delivery.missing,report.delivery.total],[1,1,1,3]);
  assert.equal(report.ontime.label,'33.3%');
  const draft=compare(fixture({now:start+1000,gold:[ref(1),ref(2,true,start+1001)]}));
  assert.equal(draft.skipped,1);
  assert.match(draft.warnings.join(' '),/중간 결과/);
});
test('zero denominators are unavailable, not a perfect score or zero percent',()=>{
  const report=compare(fixture({gold:[ref(1,false)]}));
  assert.equal(report.items[0].result,'unseen');
  for(const m of [report.total.coverage,report.total.recall,report.total.falseRate,report.total.precision,report.ontime])
    assert.equal(m.label,'산출 불가');
  assert.equal(compare(fixture()).total.recall.label,'0.0%');
  assert.throws(()=>compare(fixture({gold:[ref(2,true,end)]})));
});
test('reject mismatched agency, medium, publication day, source and duplicate evidence',()=>{
  const row=observed(1,true),slot={key:'morning',state:'미접수',due:start};
  for(const patch of [{agency:'타기관'},{kind:'print' as const},{published:end},{source:'타매체'}])
    assert.throws(()=>compare(fixture({observations:[{...row,...patch}]})));
  assert.throws(()=>compare(fixture({slots:[{...slot,agency:'타기관'}]})));
  assert.throws(()=>compare(fixture({slots:[slot,slot]})));
  assert.throws(()=>compare(fixture({gold:[ref(1),ref(1,false)]})));
  assert.throws(()=>compare(fixture({observations:[row,row]})));
});

test('full scan evidence preserves first predictions beyond 200 exclusions and supports browser keys without raw content',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'quality-log-'));
  const file=join(dir,'sample.observations'),w=watch();
  try{
    const rows=Array.from({length:235},(_,n)=>article(n));
    const invalid=article(400);
    invalid.article.publicationDatetime='';
    observe(file,w,[...rows,article(235,'review'),article(236,'candidate'),invalid],start+1);
    const changed=article(234,'candidate');
    changed.model='replacement-model';
    observe(file,w,[changed],start+2);
    observe(file,w,null,start+3);
    const gold=parseReference(['기관,매체유형,매체명,발행시각,기사ID,관련여부',
      ...[234,235,236,400].map(i=>[agency,'웹',source,'2026-12-30T00:00:00+09:00',url(i)+'&utm_source=gold','관련'].join(','))].join('\n'));
    const keys=await evidenceKeys(w.id,gold);
    assert.equal(keys[0],webKey(w.id,rows[234].article.url));
    assert.notEqual(keys[0],webKey('different',rows[234].article.url));
    const evidence=lookupEvidence(file,w,keys,start+4);
    assert.equal(evidence.total,237);
    assert.deepEqual(evidence.found.map(r=>r?.choice??null),['exclude','review','candidate',null]);
    assert.equal(evidence.found[0]?.model,'original-model');
    assert.equal(evidence.found[0]?.collected,start+1);
    assert.deepEqual([evidence.successes,evidence.invalid,evidence.errors],[2,1,1]);
    assert.doesNotMatch(readFileSync(file,'utf8'),/example\.org|private-|utm_source|replacement-model/);
    assert.throws(()=>liveInput(gold,evidence,start-day,start),/기록이 없습니다/);
    assert.throws(()=>liveInput(gold,{...evidence,completed:[]},start,end),/기록이 없습니다/);
    const report=compare(liveInput(gold,evidence,start,end));
    assert.deepEqual(report.items.map(i=>i.result),['rejected','hit','hit','absent']);
    assert.match(report.warnings.join(' '),/실패 1회/);
    assert.throws(()=>liveInput(gold,{...evidence,successes:0},start,end));
    assert.throws(()=>lookupEvidence(file,w,['__proto__'],start+4));
    await assert.rejects(evidenceKeys(w.id,[{...gold[0],kind:'print'}]));
    const original=statSync(file).ino;
    expireEvidence(file,start+day);
    assert.equal(statSync(file).ino,original);
    expireEvidence(file,start+7*day+1);
    assert.equal(Object.keys(JSON.parse(readFileSync(file,'utf8')).articles).length,0);
    assert.equal(lookupEvidence(file,w,keys,start+7*day+1).total,0);
    expireEvidence(file,start+7*day+3);
    assert.equal(existsSync(file),false);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('quality API exposes profile names and requested evidence only within the issuing policy',async()=>{
  const previous=process.env.WPR_STATE_DIR;
  const dir=mkdtempSync(join(tmpdir(),'quality-api-'));
  try{
    process.env.WPR_STATE_DIR=dir;
    const p={tokenHash:'test',tenant:'fixture',roles:new Set<'admin'|'read'>(['admin','read']),maxLimit:200};
    const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
    const folder=join(dir,'press-monitor');
    mkdirSync(folder);
    const key=sha(JSON.stringify([p.tokenHash,p.tenant,['admin','read'],null,null,null,null,p.maxLimit]));
    const w=watch(),now=Date.now()-500;
    const file=join(folder,key+'.'+sha(w.id)+'.observations');
    w.rows=[article(1,'review',now)];
    writeFileSync(join(folder,key+'.json'),JSON.stringify([w]));
    observe(file,w,[...w.rows,article(2,'exclude',now)],now);
    const ask=(body?:object,policy=p,scope='quality')=>{
      const req=Readable.from([Buffer.from(JSON.stringify(body||{}))]) as IncomingMessage;
      req.headers={'content-type':'application/json'};req.method=body?'POST':'GET';
      return pressRequest(req,policy,new URL('http://localhost/api/press?scope='+scope));
    };
    const listing=await ask();
    assert.deepEqual(listing.body,{profiles:[{id:w.id,name:agency,input:w.input}]});
    const cmd={action:'quality',id:w.id,keys:await evidenceKeys(w.id,[ref(1),ref(3)])};
    const result=await ask(cmd);
    assert.equal(result.status,200);
    assert.deepEqual((result.body as EvidenceResult).found.map(x=>x?.choice??null),['review',null]);
    assert.doesNotMatch(JSON.stringify(result.body),/private-|example\.org|utm_source/);
    for(const policy of [{...p,tenant:'other'},{...p,tokenHash:'other'}]){
      assert.deepEqual((await ask(undefined,policy)).body,{profiles:[]});
      assert.equal((await ask(cmd,policy)).status,400);
    }
    assert.equal((await ask({...cmd,keys:[url(1)]})).status,400);
    assert.equal((await ask({...cmd,keys:Array(5001).fill(cmd.keys[0])})).status,400);
    assert.equal((await ask({...cmd,action:'remove'})).status,400);
    assert.equal((await ask(cmd,p,'kr')).status,400);
    assert.equal((await ask({action:'remove',id:w.id},p,'kr')).status,200);
    assert.equal(existsSync(file),false);
    assert.deepEqual((await ask()).body,{profiles:[]});
  }finally{
    if(previous===undefined)delete process.env.WPR_STATE_DIR;else process.env.WPR_STATE_DIR=previous;
    rmSync(dir,{recursive:true,force:true});
  }
});


test('the observed RSS scheme difference matches only the verified publisher path',async()=>{
  const url='www.enewstoday.co.kr/news/articleView.html?idxno=2510028';
  assert.equal(webKey('a','http://'+url),(await evidenceKeys('a',[{...ref(1),id:'https://'+url}]))[0]);
  assert.notEqual(webKey('a','http://example.org/story'),webKey('a','https://example.org/story'));
  assert.notEqual(webKey('a','http://'+url),webKey('a','https://'+url+'3'));
});

test('a 10 working-day trial counts absent days and rejects late schedule substitutions',()=>{
  const interval=period('2027-01-01','2027-01-15');
  const t=interval.start+3*day, due=t+6.5*3600000;
  const sample={...ref(1,true,t),source:'충청뉴스'};
  const input=fixture({...interval,trial:'chungnam',now:interval.end,gold:[sample],
    observations:[{...observed(1,true,t+123),published:t,source:sample.source}],
    slots:[{key:'정시',due,received:due,state:'접수'},{key:'다른 시각',due:due+day+3600000,received:due+day,state:'접수'}],
    corrections:[{key:'1',requested:due,received:due+600000},{key:'2',requested:due}]});
  const result=compare(input);
  assert.equal(result.trial?.required,31);
  assert.equal(result.trial?.missing.length,30);
  assert.deepEqual([result.delivery.total,result.delivery.missing,result.ontime.label],[10,9,'10.0%']);
  assert.equal(result.trial?.sampled,1);
  assert.deepEqual(result.corrections.map(c=>c.state),['10분 이내','10분 경과 · 미접수']);
  assert.match(qualityCsv(result),/R26BK01876473/);
  const merged=compare({...input,observations:parseObserved(batchCsv(result,'observed')),slots:parseReceipts(batchCsv(result,'receipts'))});
  assert.deepEqual(merged.ontime,result.ontime);
  assert.equal(merged.total.tp,1);
  assert.throws(()=>compare({...input,trial:'gunpo'}),/지정 매체/);
  assert.throws(()=>compare({...input,slots:[...input.slots,{key:'중복',due,state:'미확인'}]}),/같은 시각/);
});

test('holiday makeup days, individual article protocol aliases and distinct story IDs',()=>{
  const interval=period('2027-02-05','2027-02-10');
  const result=compare(fixture({...interval,trial:'gunpo',now:interval.end,gold:[{...ref(1,true,interval.start),source:'중부일보'}]}));
  assert.equal(result.trial?.required,36);
  assert.equal(result.delivery.total,2);
  assert.equal(result.delivery.rows[0].due,interval.start+7*3600000);
  for(const site of ['ccnnews','chungnamilbo']){
    const path='://www.'+site+'.co.kr/news/articleView.html?idxno=420263';
    assert.equal(webKey('abc','http'+path),webKey('abc','https'+path));
    assert.notEqual(webKey('abc','http'+path+'&page=2'),webKey('abc','https'+path));
    assert.notEqual(webKey('abc','http'+path),webKey('xyz','https'+path));
  }
});

test('verified HTTP feed IDs resolve from HTTPS references without losing the original ledger key',async()=>{
  const {createHash}=await import('node:crypto');
  for(const host of ['daejeontoday.com','smaeil.com','seoulilbo.com','jeonmae.co.kr']){
    const base='://www.'+host+'/news/articleView.html?idxno=761063';
    const http='http'+base,https='https'+base;
    const existing=createHash('sha256').update('abc\n'+http).digest('hex');
    assert.equal(webKey('abc',https),existing);
    assert.equal(webKey('abc',http),existing);
    assert.deepEqual(await evidenceKeys('abc',[{...ref(1),id:https}]),[existing]);
    const prefix='기관,매체유형,매체명,발행시각,기사ID,관련여부\n';
    const row=(url:string)=>'시범,웹,매체,2027-01-04 05:05,'+url+',관련';
    assert.equal(parseReference(prefix+row(http))[0].id,https);
    assert.throws(()=>parseReference(prefix+row(http)+'\n'+row(https)),/중복/);
    for(const changed of [https+'1',https+'&page=2',https.replace('/news/','/other/'),https.replace(host,host+'.example.org')])
      assert.notEqual(webKey('abc',changed),existing);
    assert.notEqual(webKey('def',https),existing);
  }
});

test('daily cadence replay uses actual appearances, breaks gaps and keeps the original classification',()=>{
  const dir=mkdtempSync(join(tmpdir(),'press-cadence-'));
  const file=join(dir,'sample.observations'),w=watch();
  const due=start+7*3600000,interval=900000;
  w.desk={schedule:{enabled:true,morning:'07:00',evening:'18:00',lead:30,weekdays:true,daily:true},
    since:start-day,revision:1,reports:[]};
  const published=due-98*interval;
  try{
    for(let n=1;n<=98;n++){
      const at=due-(98-n)*interval;
      const rows=[article(1,n===1?'exclude':'candidate',published)];
      if([1,3].includes(n))rows.push(article(2,'review',published));
      if(n===50)rows.push(article(3,'candidate',published));
      if(n===74)rows.push(article(4,'candidate',published));
      if(n===98)rows.push(article(5,'candidate',due-1800000));
      w.scan={at:new Date(at).toISOString(),model:'fixture',input:rows.length,matched:0,excluded:0,partial:n===14,
        feeds:[{source,country:'KR',status:n===14?'timeout':'ok',retried:n===2||n===14,count:rows.length}]};
      observe(file,w,n===4?null:rows,at);
    }
    const keys=[1,2,3,4,5].map(n=>webKey(w.id,url(n)));
    const ev=lookupEvidence(file,w,keys,due+1,'2026-12-30');
    assert.equal(ev.found[0]?.choice,'exclude');
    assert.equal(ev.cadence?.errors,1);
    assert.equal(ev.cadence?.incomplete,false);
    assert.deepEqual(ev.cadence?.sources,[{source,counts:[4,3,3,3,2],retried:2,failed:1,recovered:1,gap:0}]);
    assert.deepEqual(ev.cadence?.matches[1],[true,false,false,false,false]);
    assert.deepEqual(ev.cadence?.matches[4],[false,false,false,false,false]);
    assert.doesNotMatch(JSON.stringify(ev),/spans|private-|example\.org/);
    assert.doesNotMatch(readFileSync(file,'utf8'),/private-|example\.org/);
    assert.equal(lookupEvidence(file,w,keys,due+2).cadence,undefined);
    assert.equal(lookupEvidence(file,w,keys,due+8*day,'2026-12-30').cadence,undefined);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
