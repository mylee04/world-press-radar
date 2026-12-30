import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clippingKind, clipLabel, rasterScale, region } from './press-clipping';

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
