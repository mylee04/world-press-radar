import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { pressRequest, retainRows } from './press-service';
import { exampleWatches } from './press-risk-example';
import { initialFilter, overdue, pruneRisks, publishedKst, recordRiskRun, riskCommand, riskCsv, riskGroups, riskSummary,
  type RiskBoard, type RiskWatch } from './press-risk';

const now=Date.now();
function example(){
  const watches=exampleWatches(now);
  const board=riskCommand(watches,{op:'open'},now);
  const {url,profile,title,at,publicationDatetime,decisionVersion}=board.items[0];
  const q={op:'review',url,profile,title,at,publicationDatetime,decisionVersion,version:0,status:'false_positive',
    reviewer:'검수 담당',reason:'동명 기사'};
  return {watches,board,q};
}

test('groups reprints while keeping reviews separate between profiles and articles',()=>{
  const {watches,board,q}=example();
  assert.equal(board.items.length,6);
  assert.equal(riskGroups(board,initialFilter).length,5);
  const other={...structuredClone(watches[0]),id:'another'};
  const result=riskCommand([...watches,other],q,now);
  assert.equal(result.items.filter(h=>h.status===q.status).length,1);
  assert.deepEqual(riskSummary(watches[0]).dismissed,[q.url]);
  assert.equal(riskSummary(other).dismissed.length,0);
  assert.equal(riskGroups(result,{...initialFilter,status:'false_positive'}).length,1);
  assert.equal(watches[0].rows[0].decisions.length,0);
  assert.throws(()=>riskCommand(watches,q,now));
  const reopened=riskCommand(watches,{...q,version:1,status:'open'},now);
  assert.equal(reopened.items[0].history.length,2);
  assert.equal(riskSummary(watches[0]).dismissed.length,0);
});

test('rejects stale identities and bad commands, reopens when editorial decisions change',()=>{
  const {watches,q}=example();
  for(const invalid of [{url:'x'},{title:'x'},{publicationDatetime:''},{profile:'x'},{status:'constructor'},
    {reason:' '},{status:'assigned',assignee:'A',due:now},{reviewer:''},{decisionVersion:1}])
    assert.throws(()=>riskCommand(watches,{...q,...invalid},now));
  riskCommand(watches,q,now);
  watches[0].rows[0].decisions.push({choice:'priority',at:q.at,reason:'재검토',reviewer:'검수자'});
  assert.equal(riskCommand(watches,{op:'open'},now).items[0].status,'open');
  assert.deepEqual(riskSummary(watches[0]).dismissed,[]);
  const old=watches[0].rows[0];
  const changed={...old,decisions:[],at:new Date(now).toISOString(),article:{...old.article,title:'수정 '+old.article.title}};
  watches[0].rows=retainRows([changed],[old],new Set([q.url])).rows;
  assert.equal(watches[0].rows[0].article.title,changed.article.title);
  assert.equal(pruneRisks(watches[0],now),true);
  assert.equal(watches[0].riskBook!.cases.length,0);
});
test('tracks assigned deadlines, validates saved searches and removes expired run statistics',()=>{
  const {watches,q}=example();
  const assigned=riskCommand(watches,{...q,status:'assigned',assignee:'홍보팀',due:now+10},now);
  assert.equal(overdue(assigned.items[0],now),false);
  const save={...initialFilter,op:'saveFilter',keyword:'홍보팀',status:'overdue',name:'기한'};
  const result=riskCommand(watches,save,now+11);
  assert.equal(riskGroups(result,result.filters[0]).length,1);
  assert.throws(()=>riskCommand(watches,save,now));
  assert.throws(()=>riskCommand(watches,{...save,name:'타 기관',profile:'missing'},now));
  assert.equal(riskCommand(watches,{op:'removeFilter',id:result.filters[0].id},now).filters.length,0);
  recordRiskRun(watches[0],now,false);
  const p=riskCommand(watches,{op:'open'},now).profiles[0];
  assert.deepEqual([p.runs,p.full,p.partialRuns,p.errors],[2,0,1,1]);
  pruneRisks(watches[0],now+86400000);
  assert.equal(watches[0].riskBook!.runs.length,0);
});
test('redacts excerpts and private notes from CSV, handles missing times and spreadsheet formulas',()=>{
  const {watches,q}=example();
  watches[0].rows[0].article.snippet='private excerpt';
  const board=riskCommand(watches,q,now);
  assert.doesNotMatch(JSON.stringify(board),/private excerpt/);
  const item={...board.items[0],title:' =1+1',publicationDatetime:''};
  assert.equal(publishedKst(item),'발행 시각 미확인');
  const csv=riskCsv([item],false);
  assert.match(csv,/' =1\+1/);
  assert.doesNotMatch(csv,/검수 담당|동명 기사/);
});

test('API persists only for the authorized profile, refuses cross-scope edits and hides history in normal views',async()=>{
  const {watches,q}=example();
  const previous=process.env.WPR_STATE_DIR;
  const temp=mkdtempSync(join(tmpdir(),'wpr-risk-'));
  try{
    process.env.WPR_STATE_DIR=temp;
    const p={tokenHash:'test',tenant:'fixture',roles:new Set<'admin'|'read'>(['admin','read']),maxLimit:200};
    const key=createHash('sha256').update(JSON.stringify([p.tokenHash,p.tenant,['admin','read'],null,null,null,null,p.maxLimit])).digest('hex');
    watches.push({...watches[0],id:'same-article-in-second-profile'});
    const dir=join(temp,'press-monitor');
    mkdirSync(dir);
    writeFileSync(join(dir,key+'.json'),JSON.stringify(watches));
    const ask=(body?:object,scope='risk',policy=p)=>{
      const req=Readable.from([Buffer.from(JSON.stringify(body||{}))]) as IncomingMessage;
      req.headers={'content-type':'application/json'};req.method=body?'POST':'GET';
      return pressRequest(req,policy,new URL('http://localhost/api/press?scope='+scope));
    };
    const cmd={action:'risk',...q};
    assert.equal((await ask(cmd,'world')).status,400);
    assert.equal((await ask({action:'remove',id:q.profile})).status,400);
    assert.equal((await ask(cmd)).status,200);
    assert.equal((await ask(cmd)).status,400);
    const saved=(await ask()).body as RiskBoard;
    assert.equal(saved.items[0].status,q.status);
    assert.equal(saved.items.find(h=>h.profile==='same-article-in-second-profile'&&h.url===q.url)?.status,'open');
    assert.equal(((await ask(undefined,'risk',{...p,tenant:'other'})).body as RiskBoard).items.length,0);
    const normal=(await ask(undefined,'kr')).body as {watch:RiskWatch};
    assert.equal(normal.watch.riskBook,undefined);
    assert.deepEqual(normal.watch.riskSummary?.dismissed,[q.url]);
  }finally{
    if(previous===undefined)delete process.env.WPR_STATE_DIR;else process.env.WPR_STATE_DIR=previous;
    rmSync(temp,{recursive:true,force:true});
  }
});
