import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSourceFiles, clippingKind, clipLabel, decodeClipImage, makeClipProject,
  parseClipProject, rasterScale, region, searchKey } from './press-clipping';

test('validates local raster dimensions before decoding and refuses markup',()=>{
  assert.equal(clippingKind(new TextEncoder().encode('%PDF-1.7')),'pdf');
  assert.throws(()=>clippingKind(new TextEncoder().encode('<svg></svg>')));
  const png=Uint8Array.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,3,0,0,0,5,0]);
  assert.equal(clippingKind(png),'image/png');
  png[16]=1;
  assert.throws(()=>clippingKind(png));
  const jpeg=Uint8Array.from([255,216,255,224,0,2,255,194,0,8,8,2,0,3,0,0]);
  assert.equal(clippingKind(jpeg),'image/jpeg');
  jpeg[11]=254;
  assert.throws(()=>clippingKind(jpeg));
  assert.throws(()=>clippingKind(jpeg.subarray(0,11)));
});

const size={width:300,height:540};
const area={x:10,y:20,width:280,height:280};
const label={source:' 예시신문 ',date:'2026-12-30',page:'A1',id:'20261230-001'};

test('clamps reverse drags, bounds rasterization and refuses out-of-page or tiny crops',()=>{
  assert.deepEqual(region({x:290,y:300},{x:10,y:20},size),area);
  assert.deepEqual(region({x:301,y:600},{x:-2,y:-20},size),{x:0,y:0,...size});
  assert.equal(rasterScale(size,false),1);
  assert.equal(rasterScale({width:10000,height:2400},true),0.3);
  assert.throws(()=>rasterScale({width:Infinity,height:0},true));
  for(const x of [{x:24},{y:270},{width:0},{height:4},{x:NaN},{y:-1}])
    assert.throws(()=>clipLabel(label,{...area,...x},size));
});

test('keeps the newspaper and individual article identity, rejects bad dates and links',()=>{
  assert.deepEqual(clipLabel(label,area,size),{...label,source:'예시신문'});
  for(const patch of [{id:'https://example.org'},{page:''},{id:'=test'},{id:'javascript:void(0)'},{date:'2026-02-29'}])
    assert.throws(()=>clipLabel({...label,...patch},area,size));
});

const article={
  title:'한파 대책',source:'가상신문',page:'A2',date:'2027-01-04',summary:'안전 대책 점검',
  image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAwCAIAAAD/zu84AAAASElEQVR4nO3RMRHAMAwEQTv8oYVCKBhDIJwbdbsAXjOn/X5nTXpG15cDF/wgSZQkShIliZJESaIkUZIoSZQkShIliZJEaTzRD5MeAvf5cMxKAAAAAElFTkSuQmCC',
};

test('bounds source selection and matches text split across PDF runs',()=>{
  checkSourceFiles(Array(5).fill({size:20_000_000}));
  for(const files of [[{size:0}],[{size:20_000_001}],Array(6).fill({size:20_000_000}),Array(13).fill({size:1})])
    assert.throws(()=>checkSourceFiles(files));
  assert.equal(searchKey('군 포\n시　Ａi'),searchKey('군포시 AI'));
});

test('portable projects retain only selected crops and ordered publication metadata',()=>{
  const clips=[{...article,summary:'',title:'가나다'},article];
  const project=makeClipProject(clips);
  assert.deepEqual(JSON.parse(project.json),{version:1,clips});
  assert.deepEqual(parseClipProject(project.json),clips);
  assert.equal(project.bytes,Buffer.byteLength(project.json));
  assert.equal(project.pixels,2*32*48);
  assert.equal(project.images[0].kind,'image/png');
  assert.equal(project.images[0].height,48);
  assert.throws(()=>parseClipProject('[]'));
  assert.throws(()=>parseClipProject('{'));
  assert.throws(()=>parseClipProject(JSON.stringify({version:2,clips})));
  assert.throws(()=>parseClipProject(JSON.stringify({version:1,clips,original:'private'})));
});

test('rejects missing fields, unsafe image references, malformed data and out-of-budget projects',()=>{
  for(const patch of [
    {source:''},{date:'2027-02-29'},{title:' '},{title:'가'.repeat(301)},{summary:'a'.repeat(601)},
    {summary:42},{image:undefined},{page:'\u202e1'},{file:'private.pdf'},
    {image:'https://example.org/a.png'},{image:'data:image/svg+xml;base64,PHN2Zy8+'},
    {image:article.image.replace('png','jpeg')},{image:article.image.slice(0,-4)},{image:article.image+'\n'},
  ])assert.throws(()=>parseClipProject(JSON.stringify({version:1,clips:[{...article,...patch}]})));
  for(const count of [0,31])assert.throws(()=>makeClipProject(Array(count).fill(article)));
  assert.throws(()=>parseClipProject('가'.repeat(2_000_001)),/6MB/);
  const data=Buffer.from(article.image.split(',')[1],'base64');
  function resized(side:number){
    data.writeUInt32BE(side,16);data.writeUInt32BE(side,20);
    return 'data:image/png;base64,'+data.toString('base64');
  }
  for(const side of [8,3001])assert.throws(()=>decodeClipImage(resized(side)));
  assert.throws(()=>makeClipProject(Array(4).fill({...article,image:resized(3000)})),/화소/);
});
