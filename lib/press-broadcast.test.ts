import assert from 'node:assert/strict';
import { test } from 'node:test';
import { broadcastCsv, localTime, parseCode, parseSubtitles, searchSubtitles, timeCode, type Program, type VerifiedStory } from './press-broadcast';
import { parseObserved } from './press-reference';

const srt=[
  '1\n00:00:03,000 --> 00:00:05,100\n가온',
  '2\n00:00:05,400 --> 00:00:07,200\n시에서 버스 운행을 확대합니다.',
  '3\n00:00:07,300 --> 00:00:10,000\n가온시는 첫차를 앞당깁니다.',
  '4\n00:00:28,000 --> 00:00:30,000\n가온',
  '5\n00:00:35,000 --> 00:00:38,000\n시청 소식',
  '6\n00:00:44,000 --> 00:00:48,000\n가온시 오늘의 소식',
].join('\n\n');
const program:Program={agency:'가상시, 공보실',name:'아침 뉴스',source:'예시방송',start:Date.parse('2026-11-30T21:00:00Z')};
const now=Date.parse('2026-11-30T21:50:00Z');
const story:VerifiedStory={code:'아침뉴스-20261201-0600-01',start:3000,end:12000,selected:true,collected:program.start+20000};

test('groups adjacent matches and joins split words without bridging long breaks',()=>{
  const cues=parseSubtitles('\uFEFF'+srt.replaceAll('\n','\r\n'));
  const hits=searchSubtitles(cues,'가온 시,첫차');
  assert.equal(hits.length,2);
  assert.deepEqual(hits[0],{start:3000,end:10000,words:['가온 시','첫차'],first:0,last:2});
  assert.equal(hits[1].first,5);
  assert.equal(searchSubtitles(cues,'없는 단어').length,0);
  assert.throws(()=>searchSubtitles(cues,' , '),/검색어/);
});
test('reads local WebVTT cue settings, discards style blocks and keeps caption display plain',()=>{
  const vtt='WEBVTT\n\nNOTE 예시\n해당 없음\n\nSTYLE\n::cue { color:red }\n\nsegment 1\n01:23.456 --> 01:25.000 align:start\n<v 가상아나운서><b>가온시</b> 소식\n두 번째 줄';
  const cues=parseSubtitles(vtt);
  assert.deepEqual(cues,[{start:83456,end:85000,text:'가온시 소식 두 번째 줄'}]);
  assert.equal(timeCode(83456),'00:01:23.456');
  assert.equal(parseCode('00:01:23,456'),83456);
});
test('rejects malformed subtitles or ambiguous local time references',()=>{
  for(const invalid of ['','<html>error</html>','WEBVTT\n\nNOTE test','WEBVTT\nX-TIMESTAMP-MAP=x\n\n'+srt,
    srt.replace('03,000','08,000'),srt.replace('03,000','60,000'),srt.replace('05,400','01,000'),
    srt.replace('\n\n','\n'),'x'.repeat(5_000_001)])assert.throws(()=>parseSubtitles(invalid));
  assert.equal(localTime('2026-12-01T06:00'),program.start);
  assert.throws(()=>localTime('2026-02-29T06:00'));
  assert.throws(()=>localTime('2026-12-01T06:00:00Z'));
});
test('exports only manually verified records in observed CSV format with accurate KST conversions',()=>{
  const other={...story,start:13000,end:18000,selected:false,code:'아침뉴스-20261201-0600-02'};
  const csv=broadcastCsv(program,[other,story],now);
  assert.doesNotMatch(csv,/첫차|버스|WEBVTT|가온시/);
  const rows=parseObserved(csv);
  assert.deepEqual(rows.map(r=>r.selected),[true,false]);
  assert.equal(rows[0].kind,'broadcast');
  assert.equal(rows[0].source,'예시방송');
  assert.equal(rows[0].agency,program.agency);
  assert.equal(rows[0].published,program.start+story.start);
  assert.equal(rows[0].collected,story.collected);
  assert.equal(rows[0].id,'broadcast:'+encodeURIComponent(program.source)+':'+story.code);
});
test('blocks unreviewed, overlapping, repeated, future or otherwise invalid records',()=>{
  assert.throws(()=>broadcastCsv(program,[],now));
  assert.throws(()=>broadcastCsv(program,[story,{...story,code:'other'}],now),/겹/);
  assert.throws(()=>broadcastCsv(program,[story,{...story,start:12000,end:14000}],now),/중복/);
  for(const invalid of [{code:' '},{code:'=1'},{collected:now+1},{collected:program.start},{end:story.start},{end:24*3600000}]){
    assert.throws(()=>broadcastCsv(program,[{...story,...invalid}],now));
  }
});
