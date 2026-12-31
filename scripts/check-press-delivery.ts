// bun scripts/check-press-delivery.ts
// Exercise the real HTTPS multipart path with a one-use local trust root and synthetic data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { briefCommand, correctionResult, finishDelivery, firstReceipt, prepareDelivery,
  type Attachment, type BriefWatch } from '../lib/press-briefing';
import { deliveryTarget } from '../lib/press-delivery';
import { dispatchBrief } from '../lib/press-publication';
import { defaultSchedule, latestPrepared } from '../lib/press-schedule';

async function exercise(directory:string) {
  const stored=new Map<string,{files:Attachment[];at:number}>();
  const now=Date.now();
  const issue=latestPrepared(defaultSchedule,now-3_600_000);
  const watch:BriefWatch={id:'local',criteria:{name:'모의 검수',keywords:[],topics:[],exclusions:[],alerts:[]},
    input:'kr',revision:1,auto:false,rows:[{
      article:{title:'가상 기사',url:'https://example.invalid/article',source:'가상신문',sourceCountry:'KR',country:'',
        language:'ko',publicationDatetime:new Date(issue.end-1).toISOString(),snippet:''},
      match:{kind:'candidate',hit:'기관',against:'',urgent:'',similarity:null,topic:'',learned:'',tone:'미판정'},
      at:new Date(now).toISOString(),model:'test',rule:'fixture',decisions:[]}]};
  let requests=0;
  let receiverError:unknown;
  const server=createServer({key:readFileSync(join(directory,'key.pem')),cert:readFileSync(join(directory,'cert.pem'))},
    async(req,res)=>{
      try {
        requests++;
        assert.equal(req.method,'POST');
        assert.equal(req.headers.authorization,'Bearer test-only');
        const chunks:Buffer[]=[];
        for await(const data of req)chunks.push(data);
        const form=await new Response(Buffer.concat(chunks),{headers:{'content-type':req.headers['content-type']!}}).formData();
        const meta=JSON.parse(form.get('metadata') as string);
        const id:unknown=meta.deliveryId;
        assert.ok(typeof id==='string' && id.length>0);
        assert.equal(id,req.headers['idempotency-key']);
        assert.deepEqual(meta.files.map((f:Attachment)=>f.format),['pdf','hwpx','ebook']);
        const prior=stored.get(id);
        const inbox=join(directory,createHash('sha256').update(id).digest('hex'));
        if(!prior)mkdirSync(inbox);
        const files:Attachment[]=[];
        for(const item of meta.files as Attachment[]){
          const file=form.get(item.format) as File;
          const data=Buffer.from(await file.arrayBuffer());
          const path=join(inbox,item.format);
          if(!prior)writeFileSync(path,data,{flag:'wx'});
          const saved=readFileSync(path);
          assert.deepEqual(saved,data);
          const sha256=createHash('sha256').update(saved).digest('hex');
          files.push({format:item.format,name:file.name,bytes:data.byteLength,sha256});
        }
        assert.deepEqual(files,meta.files);
        if(prior)assert.deepEqual(files,prior.files);
        else stored.set(id,{files,at:Date.now()});
        const ack=structuredClone(stored.get(id)!.files);
        // Simulate a damaged confirmation after storing the corrected edition.
        if(requests===2)ack[0].sha256='invalid';
        res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({deliveryId:id,files:ack}));
      } catch(error) {
        receiverError=error;
        res.writeHead(500).end();
      }
    });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
    const address=server.address();
    assert.ok(address && typeof address==='object');
    process.env.WPR_REPORT_DELIVERIES=JSON.stringify([{watchId:watch.id,tokenHash:'local',label:'모의 수신처',
      url:'https://127.0.0.1:'+address.port,secret:'test-only',formats:['pdf','hwpx','ebook']}]);
    const target=deliveryTarget(watch.id,'local')!;
    let b=briefCommand(watch,{op:'create',day:issue.day,edition:issue.edition,revision:0},now).selected!;
    const command=(data:object)=>{
      b=briefCommand(watch,{...data,version:b.version,key:b.key,created:b.created},Date.now(),target).selected!;
    };
    const approve=(summary:string)=>command({op:'approve',edits:[{include:true,urgent:false,summary}],
      reviewer:'내부 검수',basis:'가상 자료',rights:true});
    const queue=(correction:number,retryReview=false)=>command({op:'queue',correction,retryReview,
      targetId:target.id,formats:target.formats,confirm:true});
    async function post(){
      const job=prepareDelivery(watch,b,Date.now())!;
      const result=await dispatchBrief(watch,b,directory,'local',job,()=>true);
      if(receiverError)throw receiverError;
      finishDelivery(b,result.ok,result.at,result.status,result.files);
      assert.equal(result.status,200);
      return job.id;
    }
    approve('예행연습 초도 승인본');
    queue(0);
    const first=await post();
    const originalAt=firstReceipt(b)!;
    assert.ok(originalAt>=stored.get(first)!.at);
    command({op:'correction',by:'내부 검수',reason:'시험 수치 정정'});
    approve('예행연습 수정 승인본');
    queue(1);
    const second=await post();
    assert.notEqual(first,second);
    assert.equal(b.status,'failed');
    assert.equal(b.corrections![0].receivedAt,undefined);
    assert.throws(()=>queue(1),/중복/);
    queue(1,true);
    assert.equal(await post(),second);
    assert.equal(firstReceipt(b),originalAt);
    assert.equal(stored.size,2);
    assert.equal(requests,3);
    const correction=b.corrections![0];
    assert.ok(correction.receivedAt!>=stored.get(second)!.at);
    const result=correctionResult(correction,Date.now());
    assert.equal(result.within,true);
    console.log(JSON.stringify({test:'loopback only',requests,unique:stored.size,
      originalStoredAt:stored.get(first)!.at,originalConfirmedAt:originalAt,
      requestedAt:correction.requestedAt,correctionStoredAt:stored.get(second)!.at,
      correctionConfirmedAt:correction.receivedAt,elapsedMs:result.elapsed}));
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

if(process.argv[2]==='--receiver')await exercise(process.argv[3]);
else{
  const directory=mkdtempSync(join(tmpdir(),'press-receive-'));
  try{
    const cert=join(directory,'cert.pem');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=127.0.0.1',
      '-addext','subjectAltName=IP:127.0.0.1','-days','1','-keyout',join(directory,'key.pem'),'-out',cert],{stdio:'pipe'});
    execFileSync(process.execPath,[process.argv[1],'--receiver',directory],
      {stdio:'inherit',env:{...process.env,NODE_EXTRA_CA_CERTS:cert,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1'}});
  }finally{
    rmSync(directory,{recursive:true,force:true});
  }
}
