import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { inferArticleLanguage } from './foreign-language';

test('recognizes scripts and independent word cues in monitoring headlines', () => {
  for (const [code, title] of [
    ['en', 'City officials warn of long delays as workers prepare to strike'],
    ['es', 'El gobierno anuncia nuevas medidas para el transporte público'],
    ['fr', 'Séoul teste une ligne de nuit'],
    ['de', 'Berlin plant neue Zugverbindungen für den Sommer'],
    ['ko', '서울시, 내일부터 야간버스 운행 확대'],
    ['ja', 'ソウル市、深夜バスを試験運行'],
    ['ja', '韓国大統領、東京訪問'],
    ['zh', '首尔新增夜间公交线路'],
    ['zh', '首爾夜間巴士試行新路線'],
    ['th', 'โซลทดลองรถโดยสารกลางคืน'],
    ['vi', 'Hà Nội công bố kế hoạch phát triển'.normalize('NFD')],
    ['ms', 'Kerajaan memperluas perkhidmatan pengangkutan di ibu negara'],
    ['id', 'Pemerintah mengumumkan kebijakan baru untuk pekerja'],
  ]) {
    assert.deepEqual(
      inferArticleLanguage({ title }),
      { code, declared: 'und', detected: code, conflict: false },
      title,
    );
  }
});

test('retains separate feed and article evidence and flags conflict for review', () => {
  assert.deepEqual(inferArticleLanguage({
    title: 'Seoul',
    snippet: 'Thành phố sẽ thử nghiệm tuyến xe buýt mới trong tháng tới.',
    language: ' EN_us ',
  }), { code: 'und', declared: 'en', detected: 'vi', conflict: true });

  assert.deepEqual(inferArticleLanguage({ title: '首爾將新增巴士路線', language: 'zh-Hant-TW' }),
    { code: 'zh', declared: 'zh', detected: 'zh', conflict: false });
});

test('no evidence keeps declared tags usable and guesses no language from a URL or names', () => {
  for (const [language, code] of [['English', 'en'], ['deu', 'de'], ['pt-BR', 'pt'], ['zh_CN', 'zh']]) {
    assert.deepEqual(inferArticleLanguage({ title: '2027', language }),
      { code, declared: code, detected: 'und', conflict: false });
  }
  for (const title of [
    '', 'Seoul', 'Korea, China, Japan', '2026/12/31', '東京都交通局', 'di sini dan di sana',
    'https://example.com/the-new-english-city', 'the the the', 'Seoul Korea ABC 2027',
  ]) {
    assert.equal(inferArticleLanguage({ title, language: 'unknown' }).code, 'und', title);
  }
});
