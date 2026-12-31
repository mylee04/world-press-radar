import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryTarget, deliverBrief, deliverBriefWithReceipt } from './press-delivery';

const row = {
  watchId: 'unit-profile', tokenHash: 'unit-tenant', label: '내부 수신함',
  url: 'https://delivery.invalid/brief?destination=unit', secret: 'unit-test-only',
};
const target = () => deliveryTarget(row.watchId, row.tokenHash);
const configure = (...rows: unknown[]) => { process.env.WPR_REPORT_DELIVERIES = JSON.stringify(rows); };

async function isolated(check: (calls: Request[]) => Promise<void>) {
  const prior = process.env.WPR_REPORT_DELIVERIES;
  const original = globalThis.fetch;
  const calls: Request[] = [];
  try {
    delete process.env.WPR_REPORT_DELIVERIES;
    globalThis.fetch = (async (url: string, options: RequestInit) => {
      calls.push(new Request(url, options));
      if (calls.length === 4) throw Error('offline');
      return new Response(null, {status: [202, 302, 503][calls.length - 1]});
    }) as typeof fetch;
    await check(calls);
  } finally {
    globalThis.fetch = original;
    if (prior === undefined) delete process.env.WPR_REPORT_DELIVERIES;
    else process.env.WPR_REPORT_DELIVERIES = prior;
  }
}

test('unconfigured, malformed, ambiguous and unsafe destinations stay disabled', () => isolated(async calls => {
  assert.equal(target(), undefined);
  process.env.WPR_REPORT_DELIVERIES = '{invalid';
  assert.equal(target(), undefined);
  configure(row, row);
  assert.equal(target(), undefined);
  for (const url of ['http://delivery.invalid/', 'https://a:b@delivery.invalid/', 'https://delivery.invalid/#', 'relative']) {
    configure({...row, url});
    assert.equal(target(), undefined);
  }
  configure({...row, secret:'bad\nheader'});
  assert.equal(await deliverBrief(row.watchId, row.tokenHash, 'id', 'key', {}), false);
  assert.equal(calls.length, 0);
}));

test('watch and tenant are bound to the approved URL and label, independently of credential rotation', () => isolated(async calls => {
  configure(row, {...row, tokenHash: 'other'});
  const selected = target()!;
  assert.deepEqual(Object.keys(selected).sort(), ['id','label']);
  assert.equal(selected.label, row.label);
  assert.match(selected.id, /^[0-9a-f]{64}$/);
  assert.equal(deliveryTarget('other', row.tokenHash), undefined);
  assert.equal(await deliverBrief(row.watchId, 'other', selected.id, 'key', {}), false);
  for (const change of [{label:'다른 곳'}, {url:row.url+'2'}]) {
    configure({...row, ...change});
    assert.notEqual(target()?.id, selected.id);
    assert.equal(await deliverBrief(row.watchId, row.tokenHash, selected.id, 'key', {}), false);
  }
  configure({...row, secret:'replacement'});
  assert.equal(target()?.id, selected.id);
  assert.equal(calls.length, 0);
}));

test('delivery uses only the operator endpoint, never redirects or retries, and requires 2xx', () => isolated(async calls => {
  configure(row);
  const selected = target()!;
  const payload = {url:'https://untrusted.invalid/', title:'조간'};
  const send = () => deliverBrief(row.watchId, row.tokenHash, selected.id, 'issue-42', payload);
  assert.equal(await send(), true);
  const req = calls[0];
  assert.equal(req.url, row.url);
  assert.equal(req.method, 'POST');
  assert.equal(req.redirect, 'error');
  assert.equal(req.headers.get('Authorization'), 'Bearer '+row.secret);
  assert.equal(req.headers.get('Content-Type'), 'application/json');
  assert.equal(req.headers.get('Idempotency-Key'), 'issue-42');
  assert.deepEqual(await req.json(), payload);
  for (let i=0; i<3; i++) assert.equal(await send(), false);
  assert.equal(calls.length, 4);
}));

test('the HTTP receipt records local response time and status without following redirects',()=>isolated(async calls=>{
  configure(row);
  const selected=target()!;
  const start=Date.now();
  const response=()=>deliverBriefWithReceipt(row.watchId,row.tokenHash,selected.id,'key',{});
  const accepted=await response();
  assert.equal(accepted.status,202);
  assert.ok(accepted.ok && accepted.at>=start && accepted.at<=Date.now());
  const redirect=await response();
  assert.equal(redirect.status,302);
  assert.equal(redirect.ok,false);
  assert.equal(calls.length,2);
}));

test('rejects negative file receipts and changed content on confirmed retries before posting',()=>isolated(async()=>{
  configure({...row,formats:['pdf']});
  const t=target()!;
  let calls=0;
  globalThis.fetch=(async (url:string,options:RequestInit)=>{
    const form=await new Request(url,options).formData();
    const {deliveryId,files}=JSON.parse(form.get('metadata') as string);
    calls++;
    if(calls===1)return Response.json({deliveryId,files,ok:false});
    if(calls===2)files[0].bytes++;
    if(calls===3)files[0].name='other.pdf';
    return Response.json({deliveryId,files});
  }) as typeof fetch;
  const send=(byte:number,prior?:import('./press-briefing').Attachment[])=>deliverBriefWithReceipt(
    row.watchId,row.tokenHash,t.id,'edition',{},
    [{format:'pdf',name:'edition.pdf',media:'application/pdf',data:Uint8Array.of(byte)}],prior);
  const rejected=await send(1);
  assert.equal(rejected.ok,false);
  assert.equal((await send(2,rejected.files)).ok,false);
  assert.equal(calls,1);
  for(const expected of [false,false,true])assert.equal((await send(1,rejected.files)).ok,expected);
  assert.equal(calls,4);
}));
