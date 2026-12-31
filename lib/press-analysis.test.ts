import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectStudy, createStudy, decideStudy, dayMs, hitFor, pruneStudies, type StudyWatch } from './press-analysis';
import { scoreRows, type Corpus, type Screened } from './press-match';

const t=Date.parse('2026-12-30T10:00:00+09:00'),now=t+5000;
const q={kind:'release',name:'시내버스 개편',agency:'한빛시',aliases:['transit pass'],start:t,end:t+dayMs,profiles:['a','b']};
const w:StudyWatch={id:'a',criteria:{name:'한빛시 언론',keywords:['한빛시'],topics:[],alerts:[],exclusions:[]},auto:false,input:'kr',rows:[],revision:1};
function row(title:string,at=t,url='https://example.org/1'):Screened{
  return scoreRows(w.criteria,[{url,title,publicationDatetime:new Date(at).toISOString(),
    source:'언론',sourceCountry:'KR',country:'KR',language:'ko',snippet:'제거할 본문'}],new Map(),'model',[],new Date(now).toISOString())[0];
}
function make(patch:Record<string,unknown>={}){
  return createStudy({...q,...patch},['a','b'],now,'report');
}

test('profile allowlist and exact distribution window, including future publications',()=>{
  assert.throws(()=>make({profiles:['a','unknown']}));
  assert.throws(()=>make({agency:''}));
  assert.throws(()=>make({end:t+7*dayMs+1}));
  for(const at of [t-1,now+1,q.end])assert.equal(hitFor(make(),w,row(q.name,at),new Map(),now),undefined);
  assert.equal(hitFor(make(),w,row(q.name,q.end),new Map(),q.end+1),undefined);
  assert.equal(hitFor(make(),{...w,id:'unknown'},row(q.name),new Map(),now),undefined);
  const r=row('NEW TRANSIT PASS in Seoul');
  assert.equal(hitFor(make(),w,r,new Map(),now)?.score,null);
  assert.equal(hitFor(make(),w,row('transit passenger'),new Map(),now),undefined);
});

test('cross-language threshold and publisher restrictions do not create a human verdict',()=>{
  const other=row('Expanded bus routes');
  const v:Corpus=new Map([[q.name,[1,0]],[other.article.title,[0.6,0.8]]]);
  assert.equal(hitFor(make(),w,other,v,now),undefined);
  const s=make({kind:'policy'});
  assert.equal(hitFor(s,w,other,v,now),undefined);
  v.set(other.article.title,[0.78,Math.sqrt(1-0.78**2)]);
  assert.equal(hitFor(make(),w,other,v,now),undefined);
  assert.equal(hitFor(make({kind:'policy',strictTerms:true}),w,other,v,now),undefined);
  const h=hitFor(s,w,other,v,now)!;
  assert.equal(h.score,0.78);
  assert.equal(h.relevant,'candidate');
  assert.equal(h.row.article.snippet,'');
  other.article.source='한국일보';
  assert.equal(hitFor(s,w,other,v,now),undefined);
  other.article.title=q.name;
  assert.equal(hitFor(s,w,other,v,now)?.score,null);
  other.decisions=[{choice:'exclude',reviewer:'담당',reason:'무관',at:new Date(now).toISOString()}];
  assert.equal(hitFor(s,w,other,v,now),undefined);
});

test('duplicate URL, stale editor, changed article, decision reset and retention',()=>{
  const s=make(), item=row(q.name);
  const v=new Map();
  collectStudy(s,w,[item],v,now);
  const command={revision:s.revision,title:q.name,url:item.article.url,at:item.at,reviewer:'담당',result:'confirmed'};
  decideStudy(s,command,now);
  collectStudy(s,{...w,id:'b'},[row(q.name,t,item.article.url+'?utm_medium=rss')],v,now+1);
  assert.equal(s.hits.length,1);
  assert.equal(s.hits[0].relevant,'confirmed');
  assert.throws(()=>decideStudy(s,command,now+1));
  decideStudy(s,{...command,revision:s.revision,result:'candidate'},now+1);
  assert.equal(s.hits[0].relevant,'candidate');
  decideStudy(s,{...command,revision:s.revision},now+2);
  const changed={...row(q.name+' 보완'),at:new Date(now+1).toISOString()};
  collectStudy(s,w,[changed],v,now+3);
  assert.equal(s.hits[0].relevant,'candidate');
  assert.throws(()=>decideStudy(s,{...command,revision:s.revision},now+4));
  const owner={...w,studies:[s]};
  assert.ok(pruneStudies([owner,{...w,id:'b'}],now+7*dayMs));
  assert.equal(s.hits.length,0);
  assert.ok(pruneStudies([owner],now+7*dayMs));
  assert.equal(owner.studies.length,0);
});

test('project cap preserves adjudicated evidence as new matches arrive',()=>{
  const s=make(), one=row(q.name);
  collectStudy(s,w,[one],new Map(),now);
  decideStudy(s,{revision:s.revision,url:one.article.url,title:q.name,at:one.at,reviewer:'가상',result:'rejected'},now+1);
  collectStudy(s,w,Array.from({length:110},(_,i)=>row(q.name,t+1,'https://example.org/p/'+i)),new Map(),now+2);
  assert.equal(s.hits.length,100);
  assert.equal(s.limited,true);
  assert.equal(s.hits[0].relevant,'rejected');
});

test('incidental feed matches are pruned while direct mentions and reviewed evidence survive',()=>{
  const s=make({kind:'policy'});
  const entries=[row(q.name),row(q.name,t,'https://example.org/2'),row(q.name,t,'https://example.org/3')];
  collectStudy(s,w,entries,new Map(),now);
  s.hits[0].terms=[];s.hits[0].score=0.69;
  s.hits[1].terms=[];s.hits[1].score=0.56;s.hits[1].relevant='confirmed';
  const owner={...w,studies:[s]};
  assert.equal(pruneStudies([owner,{...w,id:'b'}],now),true);
  assert.deepEqual(s.hits.map(h=>h.relevant),['confirmed','candidate']);
  assert.equal(s.hits[1].terms[0],q.name);
});

test('Korean release aliases allow different word spacing without matching inside another name',()=>{
  const s=make({aliases:['바람 문화재단'],strictTerms:true});
  const hit=(title:string)=>hitFor(s,w,row(title),new Map(),now);
  assert.deepEqual(hit('바람문화재단이 전시를 주관')?.terms,['바람 문화재단']);
  assert.equal(hit('산바람 문화재단이 전시를 주관'),undefined);
  assert.deepEqual(hit('시내 버스개편 일정 발표')?.terms,[q.name]);
});
