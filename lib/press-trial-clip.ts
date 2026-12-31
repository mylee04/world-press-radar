import { kst, type Article } from './foreign-monitor';
import type { ClipPage } from './press-ebook';

export const trialLeads: Record<string, string> = {
  '군포시, 금정역 환승 정류장 주변 보행로 정비': '군포시가 금정역 환승 정류장 주변의 보행로를 정비한다.',
  '산본역 막차 끊긴 뒤 귀갓길 불편 호소': '산본역에서 막차가 끊긴 뒤 집으로 돌아가기 어렵다는 목소리가 나왔다.',
  '군포시의회, 노후 공동주택 정비 예산 심의': '군포시의회가 오래된 공동주택을 정비하는 데 쓸 예산을 심의했다.',
  '군포시 전통시장 공동배송 참여 점포 늘어': '군포시 전통시장에서 물건을 함께 배송하는 점포가 늘었다.',
  '군포시, 어린이보호구역 안전 점검 나서': '군포시가 어린이보호구역에 위험한 곳이 있는지 살핀다.',
  '산본 재건축 설명회에 주민 의견 잇따라': '산본 재건축 설명회에서 주민들이 재건축 계획에 대한 의견을 냈다.',
  '금정역 인근 도로 공사 지연에 상인 반발': '금정역 주변 도로 공사가 늦어지자 인근 상인들이 반발했다.',
  '군포시청, 폭설 대비 버스 우회 노선 안내': '군포시가 폭설 때 버스가 어느 길로 우회하는지 안내했다.',
  '군포 출신 배우, 신작 영화로 복귀': '군포 출신 배우가 새 영화로 관객을 다시 만난다.',
  '부산시의회, 노후 공동주택 정비 예산 심의': '부산시의회가 오래된 공동주택을 정비하는 데 쓸 예산을 심의했다.',
  '육군포병 부대 합동훈련 실시': '육군 포병 부대가 합동훈련을 실시했다.',
};

export function trialClip({ title, source, publicationDatetime }: Article): ClipPage {
  const date = kst(Date.parse(publicationDatetime)).slice(0, 10);
  const [year, month, day] = date.split('-').map(Number);
  const page = '시연용 가상 지면 · 1면';
  const lead = trialLeads[title] ?? '시연을 위해 작성한 가상 기사입니다.';
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 430;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('가상 지면을 그릴 수 없습니다.');

  const serif = '"AppleMyungjo", "Noto Serif KR", Batang, serif';
  const ink = '#192e3a';
  ctx.fillStyle = '#faf8f1';
  ctx.fillRect(0, 0, 1280, 430);
  ctx.fillStyle = ink;
  ctx.font = 'bold 42px ' + serif;
  ctx.fillText(source, 56, 78, 600);
  ctx.textAlign = 'right';
  ctx.font = '26px sans-serif';
  ctx.fillText(`${year}년 ${month}월 ${day}일`, 1224, 77);
  ctx.fillRect(56, 104, 1168, 5);
  ctx.fillRect(56, 114, 1168, 1);

  ctx.textAlign = 'left';
  ctx.font = 'bold 60px ' + serif;
  ctx.fillText(title, 56, 218, 1168);
  ctx.font = '34px ' + serif;
  ctx.fillText(lead, 56, 302, 1168);
  ctx.fillRect(56, 347, 1168, 1);
  ctx.fillStyle = '#00695f';
  ctx.fillRect(56, 347, 116, 5);
  ctx.font = 'bold 26px sans-serif';
  ctx.fillText(page, 56, 394);

  return { title, source, date, page, summary: lead, image: canvas.toDataURL('image/png') };
}
