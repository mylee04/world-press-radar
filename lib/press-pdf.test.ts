import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BookReport, ClipPage } from './press-ebook';
import { pressPdf } from './press-pdf';

const report: BookReport = {
  title:'충청남도 주요 언론 보도 동향', issue:'2027-01-04 조간', scope:'가상 예시',
  period:'발행 범위 2026-12-31 06:00 이상 ~ 2027-01-04 06:00 미만 KST',
  totals:'승인 10건 · 긴급 1건', created:'승인 2027-01-04 06:15 KST', filename:'예시.hwpx',
  overview:'주요 대책을 검토했습니다.\n<em>거짓 태그</em> & 예시',
  items:Array.from({length:10}, (_, i) => ({
    heading:(i+1) + (i ? ' 표본신문' : ' [긴급] 예시신문'), urgent:i===0,
    detail:'2027-01-04 05:08 KST · 기사군 2 (3건)', signoff:'검수 홍길동 · 2027-01-04 06:13 KST',
    summary:'시험요약' + (i+1) + ' 겨울철 폭설에 대비해 임시대피소를 점검하고 마을별 안전 대책을 마련했습니다.',
    link:['https://example.invalid/news?a=1&b=2','javascript:alert(1)','https://user:secret@example.invalid/'][i] ?? '',
  })),
};
const clip: ClipPage = {
  title:'도내 한파 대책', source:'가상신문', date:'2027-01-04', page:'2면', summary:'긴급 대응을 준비 중입니다.',
  image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAwCAIAAAD/zu84AAAASElEQVR4nO3RMRHAMAwEQTv8oYVCKBhDIJwbdbsAXjOn/X5nTXpG15cDF/wgSZQkShIliZJESaIkUZIoSZQkShIliZJEaTzRD5MeAvf5cMxKAAAAAElFTkSuQmCC',
};

test('rejects non-local images, attribute injection and false image types before launching a browser', async () => {
  for (const image of ['https://example.invalid/a.png',clip.image + '" onload="alert(1)',clip.image.replace('png','jpeg')]) {
    await assert.rejects(pressPdf(report, [{...clip,image}]), /이미지/);
  }
});

test('prints Korean text, safe links, numbered A4 pages and a separate full clipping', {timeout:50_000}, async () => {
  const pdf = await pressPdf(report,[clip]);
  const {getDocument, OPS} = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({data:Uint8Array.from(pdf)});
  try {
    const doc = await task.promise;
    assert.ok(doc.numPages >= 3);
    const pages:string[] = [], links:string[] = [];
    for (let n=1; n<=doc.numPages; n++) {
      const page = await doc.getPage(n);
      const {width,height} = page.getViewport({scale:1});
      assert.ok(Math.abs(width-595)<2 && Math.abs(height-842)<2);
      const {items} = await page.getTextContent();
      // PDF.js may map spaces in subsetted Apple Korean fonts to CID 1.
      const text = items.map(i=>'str' in i ? i.str : '').join('').normalize().replace(/[\s\x01]/g,'');
      assert.ok(text.includes('2027-01-04조간') && text.includes(n + '/' + doc.numPages));
      pages.push(text);
      for (const link of await page.getAnnotations()) links.push(link.url);
      if (n===doc.numPages) {
        assert.match(text,/가상신문.*2면.*도내한파대책.*긴급대응/);
        assert.doesNotMatch(text,/시험요약/);
        assert.ok((await page.getOperatorList()).fnArray.includes(OPS.paintImageXObject));
      }
    }
    assert.match(pages[0],/충청남도주요언론보도동향.*<em>거짓태그<\/em>&예시.*긴급/);
    assert.deepEqual(pages.join('').match(/시험요약\d+/g),report.items.map((_,i)=>'시험요약'+(i+1)));
    assert.deepEqual(links,[report.items[0].link]);
  } finally {
    await task.destroy();
  }
});
