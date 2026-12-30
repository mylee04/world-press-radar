import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ebookHtml, type BookReport, type ClipPage } from './press-ebook';

const report: BookReport = {
  title:'기관별 보도 동향', issue:'2027-01-05 조간', scope:'내부 승인본', period:'발행 범위', totals:'승인 1건',
  created:'승인 06:40 KST', overview:'주요 소식', filename:'오늘.hwpx',
  items:[{heading:'01   [긴급] 지역신문', urgent:true, summary:'시내버스 증편', detail:'2027-01-05',
    signoff:'검수 완료', link:'https://example.org/news?a=1&b=2'}],
};
const clip: ClipPage = {
  title:'대중교통', source:'예시신문', page:'A3', date:'2027-01-05', summary:'지면 설명',
  image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAwCAIAAAD/zu84AAAASElEQVR4nO3RMRHAMAwEQTv8oYVCKBhDIJwbdbsAXjOn/X5nTXpG15cDF/wgSZQkShIliZJESaIkUZIoSZQkShIliZJEaTzRD5MeAvf5cMxKAAAAAElFTkSuQmCC',
};

test('offline reader renders briefings, selected summaries and local clips independently and together', async () => {
  const text = await ebookHtml(report);
  assert.equal(text.match(/<article /g)?.length, 2);
  assert.match(text,/내부 승인본/);
  assert.match(text,/지역신문/);
  assert.match(text,/시내버스 증편/);
  assert.match(text,/news\?a=1&amp;b=2/);
  assert.doesNotMatch(text, /<img |href=/);
  const image = await ebookHtml(null,[clip]);
  assert.equal(image.match(/<article /g)?.length, 1);
  assert.ok(image.includes(clip.image));
  assert.match(image,/예시신문 · 2027-01-05 · A3/);
  const mixed = await ebookHtml(report,[clip]);
  assert.equal(mixed.match(/<article /g)?.length, 3);
  assert.match(mixed, /주요 소식[\s\S]+시내버스 증편[\s\S]+지면 설명/);
  await assert.rejects(() => ebookHtml(null, []));
});

test('all dynamic text is escaped, only known inline code runs, and external content cannot load', async () => {
  const attack = '</title><script>alert(1)</script>"><img src="https://example.org/bad">';
  const html = await ebookHtml({...report,title:attack,overview:attack,
    items:[{...report.items[0],heading:attack,summary:attack,link:'javascript:alert(1)'}]},
    [{...clip,source:attack,title:attack,summary:attack}]);
  assert.doesNotMatch(html, /javascript:|<img src="http|href=|unsafe-inline/i);
  assert.match(html,/&lt;script&gt;/);
  assert.match(html, /default-src 'none'; img-src data:/);
  for (const tag of ['style','script']) {
    const items = [...html.matchAll(new RegExp('<'+tag+'>(.*?)</'+tag+'>','gs'))];
    assert.equal(items.length,1);
    const hash = createHash('sha256').update(items[0][1]).digest('base64');
    assert.ok(html.includes(tag + "-src 'sha256-" + hash + "'"), tag + ' hash should be ' + hash);
  }
  assert.equal(await ebookHtml(report,[clip]), await ebookHtml(report,[clip]));
  const frame=await ebookHtml(report,[clip],true);
  assert.doesNotMatch(frame,/<script/);
  assert.match(frame,/script-src 'none'/);
  for (const image of ['https://example.org/photo.jpeg','data:image/svg+xml;base64,PHN2Zz4=',clip.image.replace('png','jpeg'),clip.image+'" onerror="bad']) {
    await assert.rejects(() => ebookHtml(null,[{...clip,image}]));
  }
});
