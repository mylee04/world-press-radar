import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import type {IncomingMessage} from 'node:http';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Readable} from 'node:stream';
import {accessFor,canPerform,parsePressAccess,pressOperation,type PressAccess} from './press-access';
import {updateEvents,readEvents} from './press-audit';
import {pressRequest,rssAllowed} from './press-service';

const policy={tokenHash:'fixture',roles:new Set<'read'|'admin'>(['read']),tenant:'a',maxLimit:200};
const editor={...policy,pressAccess:'editor' as const};
const manager={...policy,pressAccess:'manager' as const};
const admin={...policy,roles:new Set<'read'|'admin'>(['read','admin'])};
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const prefix=sha(JSON.stringify(['fixture','a',['read'],null,null,null,null,200]));

test('news read access is distinct from press editing and delivery, and neither grants unrestricted RSS',()=>{
  assert.equal(accessFor(policy),'viewer');
  assert.equal(accessFor(admin),'manager');
  assert.equal(accessFor({...admin,pressAccess:parsePressAccess('unknown')}),'viewer');
  assert.equal(parsePressAccess('editor'),'editor');
  assert.equal(rssAllowed(manager),false);
  assert.equal(rssAllowed({...admin,allowedCountries:['kr']}),false);
  assert.equal(rssAllowed(admin),true);
  for (const op of ['approve','revise','settings','publish','withdraw','queue','cancel','correction']){
    const action=pressOperation({action:'brief',op});
    assert.ok(canPerform('manager',action));
    assert.ok(!canPerform('editor',action)&&!canPerform('viewer',action));
  }
  assert.equal(pressOperation({action:'brief.open'}),'invalid');
  assert.ok(!canPerform('manager','invalid'));
});

test('same account permissions, distinct tenants and policy-specific audit records remain isolated',async()=>{
  const previous=process.env.WPR_STATE_DIR;
  const dir=mkdtempSync(join(tmpdir(),'press-role-'));
  process.env.WPR_STATE_DIR=dir;
  try{
    const folder=join(dir,'press-monitor');
    mkdirSync(folder);
    const data=join(folder,prefix+'.json');
    writeFileSync(data,JSON.stringify([{id:'sample',revision:1,input:'kr-news',auto:false,rows:[],
      criteria:{name:'비공개 이름',keywords:['개인정보'],topics:[],alerts:[],exclusions:[]}}]));
    const ask=(p:typeof policy & {pressAccess?:PressAccess},q?:object,scope='kr')=>{
      const req=Readable.from([Buffer.from(JSON.stringify(q??{}))]) as IncomingMessage;
      req.method=q?'POST':'GET';req.headers={'content-type':'application/json'};
      return pressRequest(req,p,new URL('http://localhost/api/press?scope='+scope));
    };
    const before=readFileSync(data,'utf8');
    assert.match(JSON.stringify((await ask(policy)).body),/비공개 이름/);
    const change={action:'auto',id:'sample',auto:true,reviewer:'비공개 이름'};
    assert.equal((await ask(policy,change)).status,403);
    assert.equal((await ask(editor,{action:'brief',op:'queue',id:'sample'})).status,403);
    assert.equal((await ask(editor,{action:'remove',id:'sample'})).status,403);
    assert.equal((await ask({...policy,roles:new Set()})).status,403);
    assert.equal(readFileSync(data,'utf8'),before);
    assert.equal((await ask(editor,change)).status,200);
    assert.equal(JSON.parse(readFileSync(data,'utf8'))[0].auto,true);
    for(const other of [{...manager,tenant:'b'},{...manager,tokenHash:'fixture2'},{...manager,allowedSources:['제한']}]) {
      assert.doesNotMatch(JSON.stringify((await ask(other)).body),/비공개 이름/);
      assert.equal((await ask(other,{action:'remove',id:'sample'})).status,400);
      assert.equal((await ask(other,{action:'brief',op:'open',id:'sample'})).status,400);
    }
    assert.equal((await ask(editor,undefined,'audit')).status,403);
    assert.equal((await ask(manager,{action:'remove',id:'sample'})).status,200);
    const audit=await ask(manager,undefined,'audit');
    assert.equal(audit.status,200);
    assert.deepEqual((audit.body as {events:{status:number}[]}).events.map(e=>e.status),[403,403,403,200,200]);
    assert.doesNotMatch(JSON.stringify(audit.body),/sample|비공개|개인정보|fixture/);
    assert.deepEqual(JSON.parse(readFileSync(data,'utf8')),[]);
  }finally{
    if(previous===undefined)delete process.env.WPR_STATE_DIR;else process.env.WPR_STATE_DIR=previous;
    rmSync(dir,{recursive:true,force:true});
  }
});

test('audit keeps at most 500 events per access scope and expires them after seven days',()=>{
  const dir=mkdtempSync(join(tmpdir(),'press-audit-'));
  try{
    const file=join(dir,'fixture.events'),now=Date.now();
    const event={access:'editor' as const,operation:'decision',status:200};
    writeFileSync(file,JSON.stringify(Array.from({length:500},(_,i)=>({...event,at:now-500+i}))));
    updateEvents(file,now,event);
    const log=readEvents(file,now);
    assert.equal(log.length,500);assert.equal(log[0].at,now-499);
    updateEvents(file,now+7*86400000);
    assert.deepEqual(readEvents(file,now+7*86400000),[]);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
