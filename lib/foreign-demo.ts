import { readBatch } from './foreign-monitor';

// All outlets and reports here are fictional. Never load them into an API response.
const examples = [
  ['US', 'en', 'Metro Review', 'Seoul expands night bus service on three new routes', 'The pilot will start next month, the city said on Tuesday.'],
  ['JP', 'ja', '都心通信', 'ソウル市、深夜バスの運行を拡大へ', '市は来月から新たに三つの路線で試験運行を始める。'],
  ['TW', 'zh-Hant', '城市日誌', '首爾將增設三條深夜巴士路線', '市府宣布新路線將於下月開始試營運。'],
  ['GB', 'en-GB', 'Transit Chronicle', 'Seoul expands night bus service on three new routes', 'The first buses will depart next month.'],
  ['FR', 'fr', 'Le Courrier urbain', 'Séoul étend son réseau de bus de nuit', 'La ville prévoit trois lignes supplémentaires.'],
  ['TH', '', 'เมืองวันนี้', 'กรุงโซลเตรียมเพิ่มเส้นทางรถโดยสารกลางคืน', 'ประชาชนสามารถใช้บริการได้ในเดือนหน้า'],
  ['VN', '', 'Nhịp phố', 'Seoul mở thêm ba tuyến xe buýt đêm', 'Thành phố sẽ triển khai thí điểm vào tháng tới.'],
  ['DE', 'de', 'Stadtblick', 'Seoul erweitert den Nachtverkehr', 'Die Stadt plant für den kommenden Monat drei neue Buslinien.'],
  ['ES', 'es', 'Vía Pública', 'Seúl refuerza la red nocturna de transporte', 'La ciudad ha anunciado tres nuevas rutas.'],
  ['MY', 'ms', 'Warta Metro', 'Seoul menambah tiga laluan bas malam', 'Percubaan itu akan bermula pada bulan hadapan.'],
  ['CA', 'en', 'Civic Dispatch', 'Seoul faces criticism over bus stop safety', 'Residents question the lighting at two proposed stops.'],
  ['KR', 'ko', '도시교통소식', '서울시, 심야버스 노선 확대 시범 운영', '다음 달에 새 노선을 운영한다.'],
];

export function sampleBatch() {
  return readBatch([{ demo: true, items: examples.map(([sourceCountry, language, source, title, snippet], index) => ({
    sourceCountry, language, source, title, snippet, country: 'South Korea',
    publicationDatetime: new Date(Date.UTC(2026, 11, 30, 0, index * 19)).toISOString(),
    url: 'https://example.org/press/' + index,
  })) }]);
}
