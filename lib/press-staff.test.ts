import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import type {IncomingMessage} from 'node:http';
import {parseStaffLibrary,staffLibraryFor} from './press-staff';
import {pressRequest} from './press-service';
import {latestPrepared,defaultSchedule} from './press-schedule';
import {scoreRows} from './press-match';
import {briefCommand,type BriefWatch} from './press-briefing';
import {createStudy} from './press-analysis';

type Account=Parameters<typeof pressRequest>[1];
const manager:Account={roles:new Set(['read']),tokenHash:'owner',tenant:'a',pressAccess:'manager',maxLimit:200,staffLibrary:{mode:'manager',group:'team'}};
const reader:Account={...manager,tokenHash:'employee',pressAccess:'viewer',staffLibrary:{mode:'reader',group:'team'}};
const accounts=[manager,reader];

test('staff access requires an explicit group, a unique manager and matching restrictions',()=>{
  assert.equal(parseStaffLibrary({mode:'reader',group:' '}),undefined);
  assert.equal(parseStaffLibrary({mode:'reader',group:'team'})?.group,'team');
  assert.equal(staffLibraryFor(reader,accounts)?.owner,manager);
  for(const change of [{tenant:'b'},{tenant:null},{staffLibrary:undefined},{allowedSources:['limited']},
    {staffLibrary:{mode:'reader' as const,group:'elsewhere'}},{pressAccess:'editor' as const}]){
    const other={...reader,...change};
    assert.equal(staffLibraryFor(other,[manager,other]),undefined);
  }
  assert.equal(staffLibraryFor(reader,[...accounts,{...manager,tokenHash:'two'}]),undefined);
});

test('employees only read the posted approval. Revocation and revised approval retire prior access',async()=>{
  const prev=process.env.WPR_STATE_DIR,dir=mkdtempSync(join(tmpdir(),'wpr-staff-'));
  try{
    process.env.WPR_STATE_DIR=dir;
    const folder=join(dir,'press-monitor');
    mkdirSync(folder);
    const key=createHash('sha256').update(JSON.stringify(['owner','a',['read'],null,null,null,null,200])).digest('hex');
    const file=join(folder,key+'.json');
    const now=Date.now(),issue=latestPrepared({...defaultSchedule,weekdays:false},now-3600000);
    const w:BriefWatch={id:'one',criteria:{name:'시정',keywords:['자료'],topics:[],alerts:[],exclusions:[]},input:'kr-news',rows:[],
      auto:false,revision:1,desk:{schedule:{...defaultSchedule,weekdays:false},since:0,revision:1,reports:[]}};
    w.rows=scoreRows(w.criteria,[{url:'https://example.org/1',title:'기관 자료 발표',country:'KR',language:'ko',source:'가상 신문',
      publicationDatetime:new Date(issue.end-60000).toISOString(),sourceCountry:'KR',snippet:''}],new Map(),'fixture',[],new Date(now).toISOString());
    let b=briefCommand(w,{op:'create',day:issue.day,edition:issue.edition,revision:1},now).selected!;
    const ref=()=>({key:b.key,created:b.created,version:b.version});
    b=briefCommand(w,{op:'approve',...ref(),rights:true,edits:[{include:true,summary:'직원용 요약',urgent:false}],
      reviewer:'비공개 검수자',basis:'비공개 공급 계약'},now).selected!;
    b=briefCommand(w,{op:'publish',...ref(),confirm:true},now).selected!;
    const study=createStudy({name:'시정 소식',kind:'policy',start:now-1000,end:now+10000,profiles:[w.id],aliases:[]},[w.id],now,'statistics');
    writeFileSync(file,JSON.stringify([{...w,studies:[study]}]));
    async function ask(p:Account,op:string,extra:object={},scope='kr'){
      const req=Readable.from([Buffer.from(JSON.stringify({action:scope==='analysis'?'analysis':'library',op,...extra}))]) as IncomingMessage;
      req.method='POST';req.headers={'content-type':'application/json'};
      return pressRequest(req,p,new URL('http://localhost/api/press?scope='+scope),accounts);
    }
    const edition={key:b.key,id:w.id,publishedAt:b.publishedAt,approvedAt:b.approvedAt};
    assert.deepEqual((await ask(reader,'list')).body,{access:'viewer',staffMode:'reader',books:[]});
    assert.equal((await ask(reader,'read',edition)).status,400);
    assert.equal((await ask(reader,'post',{...edition,rights:true})).status,403);
    assert.equal((await ask(manager,'post',edition)).status,400);
    const posted=await ask(manager,'post',{...edition,rights:true});
    assert.equal(posted.status,200);
    const [book]=(posted.body as {books:{staffAt:number}[]}).books;
    assert.ok(book.staffAt);
    const address={...edition,staffAt:book.staffAt};
    assert.equal((await ask(reader,'read',edition)).status,400);
    assert.equal((await ask({...reader,tenant:'b'},'read',address)).status,400);
    const data=await ask(reader,'read',address);
    assert.equal(data.status,200);
    assert.match(JSON.stringify(data.body),/직원용 요약/);
    assert.doesNotMatch(JSON.stringify(data.body),/비공개/);
    assert.equal((await ask(manager,'unpost',address)).status,200);
    assert.equal((await ask(reader,'read',address)).status,400);
    assert.equal((await ask(manager,'post',{...edition,rights:true})).status,200);
    const [current]=JSON.parse(readFileSync(file,'utf8'));
    assert.ok(current.desk.reports[0].staffPost);
    briefCommand(current,{...ref(),op:'revise'},Date.now());
    assert.equal(current.desk.reports[0].staffPost,undefined);
    const track={id:study.id,revision:study.revision};
    assert.equal((await ask({...manager,pressAccess:'editor'},'track',track,'analysis')).status,403);
    const stats=await ask(manager,'track',track,'analysis');
    assert.equal(stats.status,200);
    assert.equal((await ask(manager,'track',track,'analysis')).status,400);
    assert.equal((await ask(reader,'open',{},'analysis')).status,200);
    assert.deepEqual(((await ask(reader,'open',{},'analysis')).body as {periods:unknown[]}).periods,[]);
    const [stored]=(stats.body as {periods:{enabled:number}[]}).periods;
    assert.equal((await ask(manager,'forget',{id:study.id,enabled:stored.enabled+1},'analysis')).status,400);
    assert.equal((await ask(manager,'forget',{id:study.id,enabled:stored.enabled},'analysis')).status,200);
  }finally{
    if(prev===undefined)delete process.env.WPR_STATE_DIR;else process.env.WPR_STATE_DIR=prev;
    rmSync(dir,{recursive:true,force:true});
  }
});
