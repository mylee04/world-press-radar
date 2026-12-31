import assert from 'node:assert/strict';
import { test } from 'node:test';
import { broadcastXlsx } from './press-broadcast-xlsx';
import type { Program, VerifiedStory } from './press-broadcast';

const program:Program={agency:'검증 기관',source:'테스트 방송',name:'정책 & 뉴스',start:Date.parse('2027-01-01T14:59:59Z')};
const now=program.start+60000;
const story:VerifiedStory={code:'000107',start:1000,end:2731,selected:true,collected:now};
const excluded={...story,code:'비공개 항목',start:3000,end:4000,selected:false};

function unpack(bytes:Uint8Array){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const files=new Map<string,string>();
  let pos=0;
  while(view.getUint32(pos,true)===0x04034b50){
    assert.equal(view.getUint16(pos+8,true),0);
    const nameEnd=pos+30+view.getUint16(pos+26,true);
    const name=decoder.decode(bytes.subarray(pos+30,nameEnd));
    const start=nameEnd+view.getUint16(pos+28,true);
    pos=start+view.getUint32(pos+18,true);
    files.set(name,decoder.decode(bytes.subarray(start,pos)));
  }
  assert.equal(view.getUint32(pos,true),0x02014b50);
  return files;
}

test('Excel package includes only selected reports in chronological order, retaining IDs and KST milliseconds',()=>{
  const last={...story,code:'마지막',start:5000,end:6000};
  const files=unpack(broadcastXlsx(program,[last,excluded,story],now));
  assert.equal(files.size,6);
  assert.match(files.get('[Content_Types].xml')!,/spreadsheetml.sheet.main\+xml/);
  assert.match(files.get('_rels/.rels')!,/Target="xl\/workbook.xml"/);
  assert.match(files.get('xl/_rels/workbook.xml.rels')!,/Target="worksheets\/sheet1.xml"/);
  const xml=files.get('xl/worksheets/sheet1.xml')!;
  assert.match(xml,/ref="A1:G3"/);
  assert.equal(xml.match(/t="inlineStr"/g)?.length,21);
  assert.match(xml,/정책 &amp; 뉴스/);
  assert.match(xml,/000107.*마지막/);
  assert.match(xml,/2027-01-02 00:00:00.000/);
  assert.match(xml,/2027-01-02 00:00:01.731/);
  assert.match(xml,/2027-01-02 00:00:59.000/);
  assert.doesNotMatch(xml,/비공개 항목/);
});

test('Excel text cannot inject formulas or XML and literal spreadsheet escape codes survive',()=>{
  const name='=1+1</t></is><f>test</f>_x0021_';
  const xml=unpack(broadcastXlsx({...program,name},[story],now)).get('xl/worksheets/sheet1.xml')!;
  assert.match(xml,/&lt;f&gt;test&lt;\/f&gt;_x005F_x0021_/);
  assert.doesNotMatch(xml,/<f[ >]|<hyperlink/);
  for(const bad of ['a\u0000b','a\uFFFF','a\uD800'])assert.throws(()=>broadcastXlsx({...program,name:bad},[story],now));
});

test('Excel export shares manual review checks and rejects empty selections, overlap, duplicates and future times',()=>{
  for(const records of [[],[excluded],[story,{...excluded,start:2500}],[story,{...excluded,code:story.code}],
    [{...story,code:'=1+1'}],[{...story,collected:now+1}]]){
    assert.throws(()=>broadcastXlsx(program,records,now));
  }
});
