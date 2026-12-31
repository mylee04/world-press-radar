import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { IncomingMessage } from 'node:http';
import { briefCommand, finishDelivery, prepareDelivery, type Board, type BriefWatch, type Brief } from './press-briefing';
import { defaultSchedule, latestPrepared } from './press-schedule';
import { pressRequest } from './press-service';
import { deliveryTarget, deliverBriefWithReceipt } from './press-delivery';
import { dispatchBrief } from './press-publication';

const clip={title:'안전 대책',source:'가상신문',date:'2026-12-30',page:'3면',summary:'모의 훈련',
  image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAwCAIAAAD/zu84AAAASElEQVR4nO3RMRHAMAwEQTv8oYVCKBhDIJwbdbsAXjOn/X5nTXpG15cDF/wgSZQkShIliZJESaIkUZIoSZQkShIliZJEaTzRD5MeAvf5cMxKAAAAAElFTkSuQmCC'};
const project={version:1,clips:[clip]};
const sha=(s:string|Uint8Array)=>createHash('sha256').update(s).digest('hex');
const destination={watchId:'profile',tokenHash:'unit',secret:'test-only',label:'시험함',url:'https://receiver.invalid/'};
const configure=(formats?:unknown)=>{process.env.WPR_REPORT_DELIVERIES=JSON.stringify([{...destination,formats}]);};
const target=()=>deliveryTarget('profile','unit');
const identity=(b:Brief)=>({key:b.key,created:b.created,version:b.version});

test('approved clips stay policy-scoped, out of polling, withdrawn on changes and removed with the issue',async()=>{
  const old=process.env.WPR_STATE_DIR;
  const dir=mkdtempSync(join(tmpdir(),'press-editions-'));
  try{
    process.env.WPR_STATE_DIR=dir;
    const policy={tokenHash:'unit',tenant:'test',roles:new Set<'admin'|'read'>(['admin','read']),maxLimit:200};
    const key=sha(JSON.stringify(['unit','test',['admin','read'],null,null,null,null,200]));
    const folder=join(dir,'press-monitor');
    mkdirSync(folder);
    const file=join(folder,key+'.json');
    const current=latestPrepared(defaultSchedule,Date.now()-3600000);
    const w:BriefWatch={id:'profile',criteria:{name:'내부용',keywords:['정책'],topics:[],alerts:[],exclusions:[]},
      input:'kr',auto:false,revision:1,rows:[]};
    briefCommand(w,{op:'create',day:current.day,edition:current.edition,revision:0},Date.now());
    writeFileSync(file,JSON.stringify([w]));
    const ask=(data:object,tokenHash='unit')=>{
      const req=Readable.from([Buffer.from(JSON.stringify({action:'brief',id:w.id,...data}))]) as IncomingMessage;
      req.headers={'content-type':'application/json'};req.method='POST';
      return pressRequest(req,{...policy,tokenHash},new URL('http://localhost/api/press?scope=kr'));
    };
    let b=w.desk!.reports[0];
    const change=async(data:object,status=200)=>{
      const result=await ask({...identity(b),...data});
      assert.equal(result.status,status);
      if(status===200)b=(result.body as Board).selected!;
    };
    const list={action:'library',op:'list'};
    await change({op:'attach',project},400);
    await change({op:'attach',project:{...project,clips:[{...clip,image:'file:///no'}]},storageRights:true},400);
    await change({op:'attach',project,storageRights:true});
    assert.equal(b.plates?.count,1);
    assert.ok(!readFileSync(file,'utf8').includes(clip.title));
    assert.ok(!JSON.stringify((await ask({op:'open'})).body).includes(clip.image));
    const read={op:'plates',...identity(b),plateId:b.plates!.id};
    assert.deepEqual((await ask(read)).body,{clips:[clip]});
    assert.equal((await ask(read,'other')).status,400);
    await change({op:'publish',confirm:true},400);
    const approve={op:'approve',reviewer:'내부 검수자',basis:'내부 계약명',edits:[],rights:true};
    await change(approve,400);
    await change({...approve,plateRights:true,plateId:b.plates!.id});
    await change({op:'attach',project,storageRights:true},400);
    await change({op:'publish',confirm:true});
    const book={action:'library',op:'read',key:b.key,publishedAt:b.publishedAt,approvedAt:b.approvedAt};
    const result=await ask(book);
    assert.equal(result.status,200);
    assert.ok(JSON.stringify(result.body).includes(clip.image));
    assert.doesNotMatch(JSON.stringify(result.body),/내부 검수자|내부 계약명/);
    assert.deepEqual((await ask(list,'other')).body,{access:'manager',staffMode:undefined,books:[]});
    assert.equal((await ask(book,'other')).status,400);
    await change({op:'withdraw',confirm:true});
    assert.equal((await ask(book)).status,400);
    await change({op:'publish',confirm:true});
    await change({op:'revise'});
    assert.deepEqual((await ask(list)).body,{access:'manager',staffMode:undefined,books:[]});
    await change({op:'detach'});
    assert.deepEqual(readdirSync(join(folder,key+'.plates')),[]);
    await change({op:'attach',project,storageRights:true});
    assert.equal((await ask({action:'remove'})).status,200);
    assert.deepEqual(readdirSync(join(folder,key+'.plates')),[]);
  }finally{
    rmSync(dir,{recursive:true,force:true});
    if(old===undefined)delete process.env.WPR_STATE_DIR;else process.env.WPR_STATE_DIR=old;
  }
});

test('only the configured files with exact digest acknowledgements can complete a scheduled delivery',async()=>{
  const original=globalThis.fetch;
  const prev=process.env.WPR_REPORT_DELIVERIES;
  try{
    configure();
    const legacy=target()!;
    for(const invalid of [[],['pdf','pdf'],['zip'],'pdf',null]){
      configure(invalid);assert.equal(target(),undefined);
    }
    configure(['hwpx','ebook']);
    const t=target()!;
    assert.notEqual(t.id,legacy.id);
    const now=Date.now(),issue=latestPrepared(defaultSchedule,now-3600000);
    const w:BriefWatch={id:'profile',criteria:{name:'가상 기관',keywords:[],topics:[],exclusions:[],alerts:[]},
      input:'kr',revision:1,auto:false,rows:[{
        article:{title:'내부 전용 원제',url:'https://example.org/1',source:'예시신문',sourceCountry:'KR',country:'',
          language:'ko',publicationDatetime:new Date(issue.end-1).toISOString(),snippet:''},
        match:{kind:'candidate',hit:'기관',against:'',urgent:'',similarity:null,topic:'',learned:'',tone:'미판정'},
        at:new Date(now).toISOString(),model:'test',rule:'fixture',decisions:[]}]};
    let b=briefCommand(w,{op:'create',day:issue.day,edition:issue.edition,revision:0},now).selected!;
    b=briefCommand(w,{op:'approve',...identity(b),edits:[{include:true,urgent:false,summary:'승인한 사실'}],
      reviewer:'내부검수자',basis:'비공개계약',rights:true},now).selected!;
    const queue={op:'queue',targetId:t.id,confirm:true};
    assert.throws(()=>briefCommand(w,{...queue,...identity(b)},now,t));
    let calls=0;
    globalThis.fetch=(async (url:string,init:RequestInit)=>{
      const req=new Request(url,init);
      const body=await req.formData();
      const meta=JSON.parse(body.get('metadata') as string);
      assert.equal(meta.deliveryId,req.headers.get('Idempotency-Key'));
      assert.deepEqual(meta.files.map((f:{format:string})=>f.format),['hwpx','ebook']);
      for(const f of meta.files){
        const file=body.get(f.format) as File;
        const bytes=new Uint8Array(await file.arrayBuffer());
        assert.equal(file.name,f.name);
        assert.equal(sha(bytes),f.sha256);
        assert.equal(bytes.length,f.bytes);
        const text=new TextDecoder().decode(bytes);
        assert.match(text,/승인한 사실/);
        assert.doesNotMatch(text,/내부 전용 원제|비공개계약|내부검수자/);
      }
      calls++;
      if(calls===1)return new Response('OK');
      if(calls===2)meta.files[0].sha256='wrong';
      if(calls===3)meta.deliveryId='wrong';
      return Response.json({deliveryId:meta.deliveryId,files:meta.files});
    }) as typeof fetch;
    assert.equal((await deliverBriefWithReceipt(w.id,'unit',t.id,'id',{})).ok,false);
    for(let i=0;i<4;i++){
      b=briefCommand(w,{...queue,...identity(b),formats:t.formats},now,t).selected!;
      const job=prepareDelivery(w,b,now)!;
      if(!i){
        assert.equal((await dispatchBrief(w,b,'','unit',job,()=>false)).ok,false);
        configure(['ebook']);
        assert.equal((await dispatchBrief(w,b,'','unit',job,()=>true)).ok,false);
        configure(t.formats);
      }
      const r=await dispatchBrief(w,b,'','unit',job,()=>true);
      finishDelivery(b,r.ok,r.at,r.status,r.files);
      assert.equal(b.status,i===3?'sent':'failed');
    }
    assert.equal(calls,4);
    assert.equal(b.deliveries?.at(-1)?.files?.length,2);
  }finally{
    globalThis.fetch=original;
    if(prev===undefined)delete process.env.WPR_REPORT_DELIVERIES;else process.env.WPR_REPORT_DELIVERIES=prev;
  }
});
