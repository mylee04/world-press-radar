import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeHwpx } from './domestic-report-hwpx';
import type { ClipPage } from './press-ebook';

// The HWPX writer uses ZIP STORE. Read each local header so tests can compare exact image bytes.
function unzip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const parts = new Map<string, Uint8Array>();
  let at = 0;
  while (view.getUint32(at,true) === 0x04034b50) {
    assert.equal(view.getUint16(at+8,true),0);
    const size = view.getUint32(at+18,true);
    const nameEnd = at+30+view.getUint16(at+26,true);
    const name = new TextDecoder().decode(bytes.subarray(at+30,nameEnd));
    const start = nameEnd + view.getUint16(at+28,true);
    parts.set(name,bytes.slice(start,start+size));
    at = start+size;
  }
  assert.equal(view.getUint32(at,true), 0x02014b50);
  assert.equal(parts.keys().next().value,'mimetype');
  return parts;
}

const clip: ClipPage = {
  title:'환경 <대책> & 예산', source:'지역신문', page:'A3', date:'2027-01-05', summary:'시민 의견\n후속 조치',
  image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAwCAIAAAD/zu84AAAASElEQVR4nO3RMRHAMAwEQTv8oYVCKBhDIJwbdbsAXjOn/X5nTXpG15cDF/wgSZQkShIliZJESaIkUZIoSZQkShIliZJEaTzRD5MeAvf5cMxKAAAAAElFTkSuQmCC',
};
const wide = 'data:image/jpeg;base64,/9j/2wBDAKBueIx4ZKCMgoy0qqC+8P//8Nzc8P//////////////////////////////////////////////////////////2wBDAaq0tPDS8P//////////////////////////////////////////////////////////////////////////////wAARCAAYA8ADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ALAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//2Q==';

test('mixed HWPX includes both original rasters, correct OPF references, scaled geometry and escaped captions', () => {
  const parts = unzip(writeHwpx('시청', [{style:'title',text:'조간 동향'}],[clip,{...clip,title:'도로 정비',image:wide}]));
  const section = new TextDecoder().decode(parts.get('Contents/section0.xml'));
  const manifest = new TextDecoder().decode(parts.get('Contents/content.hpf'));
  for (const [id,image,ext,mime] of [['image1',clip.image,'png','png'],['image2',wide,'jpg','jpeg']]) {
    const path = 'BinData/'+id+'.'+ext;
    assert.deepEqual(parts.get(path),new Uint8Array(Buffer.from(image.split(',')[1],'base64')));
    assert.ok(manifest.includes(`id="${id}" href="${path}" media-type="image/${mime}" isEmbeded="1"`));
    assert.ok(section.includes(`<hc:img binaryItemIDRef="${id}"`));
  }
  assert.match(section,/조간 동향[\s\S]+지역신문 · 2027-01-05 · A3[\s\S]+환경 &lt;대책&gt; &amp; 예산/);
  assert.match(section,/시민 의견[\s\S]+후속 조치/);
  assert.equal(section.match(/pageBreak="1"/g)?.length,2);
  assert.match(section,/<hp:orgSz width="72000" height="1800"/);
  assert.match(section,/<hp:curSz width="48000" height="1200"/);
  assert.match(section,/<hp:imgDim dimwidth="72000" dimheight="1800"/);
  assert.doesNotMatch(section,/base64|<대책>/);
});

test('HWPX works with just a clip, rejects invalid assets, and text-only documents contain no picture references', () => {
  const parts = unzip(writeHwpx('신문',[],[clip]));
  const section = new TextDecoder().decode(parts.get('Contents/section0.xml'));
  assert.match(section,/<hp:secPr/);
  assert.doesNotMatch(section,/pageBreak="1"/);
  const text = new TextDecoder().decode(writeHwpx('조간',[{style:'title',text:'시청'}]));
  assert.doesNotMatch(text,/BinData|<hp:pic |binaryItemIDRef/);
  assert.throws(() => writeHwpx('빈 문서',[]));
  assert.throws(() => writeHwpx('신문',[],[{...clip,image:'https://example.org/photo.png'}]));
  assert.throws(() => writeHwpx('신문',[],[{...clip,image:clip.image.replace('png','jpeg')}]));
});
