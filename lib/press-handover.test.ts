import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareIndex, indexBytes, libraryIndex, readIndex, type LibraryBook } from './press-handover';

const t=Date.parse('2027-01-04T07:00:00+09:00');
const book:LibraryBook={id:'private-id',name:'가상시',key:'2027-01-04 조간',due:t,approvedAt:t-3000,
  publishedAt:t-2000,revision:0,partial:false,articles:23,clips:2};
const issue=(day:number)=>({...book,key:'2027-01-0'+day+' 조간',due:t+(day-4)*86400000});
const index=libraryIndex([book],book.id);

test('one visible profile, no internal IDs, text, credentials or extra fields',()=>{
  const other={...book,id:'second',name:'나머지'};
  const data=libraryIndex([{...book,...{token:'private',report:'private',url:'private'}},other],book.id);
  const json=JSON.stringify(data);
  assert.doesNotMatch(json,/private|나머지|second/);
  assert.deepEqual(readIndex('\uFEFF'+json,book.name),data);
  assert.throws(()=>libraryIndex([other],book.id));
  assert.throws(()=>libraryIndex([book,{...other,name:book.name}],book.id));
  assert.throws(()=>readIndex(json,other.name));
  assert.throws(()=>compareIndex(index,libraryIndex([other],other.id)));
});

test('comparison uses profile name, KST issue date and edition, never internal IDs or order',()=>{
  const pm={...book,key:'2027-01-04 석간',due:t+43200000};
  const old=libraryIndex([book,pm,issue(5),issue(6),issue(6)],book.id);
  const current=libraryIndex([issue(7),issue(6),pm,{...book,articles:22,revision:1,partial:true,
    clips:4,approvedAt:t,publishedAt:t+2000,due:t+1}].map(b=>({...b,id:'new-id'})),'new-id');
  const result=compareIndex(old,current);
  assert.deepEqual(result.totals,{'일치':1,'현재 없음':1,'신규':1,'변경':1,'중복':1});
  assert.equal(result.differences.length,4);
  const changed=result.differences.find(d=>d.status==='변경')!;
  assert.equal(changed.key,book.key);
  for(const label of ['웹 기사 23 → 22','수정 차수','지면','일부 자료','마감','등록','승인','07:00:02.000'])
    assert.ok(changed.description.includes(label));
  assert.equal(compareIndex(current,old).totals['중복'],1);
});

test('malformed and oversized files are rejected without trusting unknown data',()=>{
  const row=index.issues[0];
  for(const patch of [{partial:'true'},{revision:1.9},{key:'2027-02-29 조간'},{key:'2027-01-03 야간'},
    {approvedAt:book.publishedAt+1},{articles:-1},{due:Infinity},{clips:null},{report:'본문'}]){
    assert.throws(()=>readIndex(JSON.stringify({...index,issues:[{...row,...patch}]}),book.name));
  }
  for(const invalid of ['not JSON',null,{}, {...index,format:'unknown'}, {...index,issues:[]},
    {...index,issues:[null]}, {...index,issues:Array(5001).fill(row)},{...index,token:'sensitive'}])
    assert.throws(()=>readIndex(JSON.stringify(invalid),book.name));
  assert.throws(()=>readIndex('한'.repeat(Math.floor(indexBytes/3)+1),book.name),/2MB/);
});
