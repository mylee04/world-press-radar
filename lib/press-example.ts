import type { BookReport, ClipPage } from './press-ebook';

export const sampleReport:BookReport={
  title:'가온시 언론 동향',issue:'2026-12-30 조간',scope:'가상 예시 · 시연용',
  period:'발행 범위 2026-12-29 06:30 이상 ~ 2026-12-30 06:30 미만 KST',
  totals:'웹 2건   ·   지면 1건   ·   긴급 1건',created:'시연용 가상 자료',filename:'예시-가온시-조간.hwpx',
  overview:'오늘 아침 강변 보행로 두 구간이 결빙으로 통제됐습니다. 이번 주부터 야간 도서 반납함을 세 곳 더 운영합니다.',
  items:[
    {heading:'01   [긴급] 가온소식',urgent:true,detail:'2026-12-30 05:45 KST · 안전',
      summary:'강변 보행로 중 다리 아래와 전망대 연결로를 임시 폐쇄했습니다. 출근길에는 하천 위쪽 산책로로 우회할 수 있습니다.',
      link:'',signoff:'가상 기사'},
    {heading:'02   마을저널',urgent:false,detail:'2026-12-29 16:20 KST · 문화',
      summary:'도서관 운영이 끝난 뒤에도 책을 돌려줄 수 있도록 세 곳에 반납함을 설치했습니다. 전체 반납함은 8곳으로 늘어납니다.',
      link:'',signoff:'가상 기사'},
  ],
};

// A fictional, locally drawn clipping. No publisher content or source files are needed to try the reader.
export function sampleClip():ClipPage{
  const canvas=document.createElement('canvas');
  canvas.width=1000;canvas.height=690;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#f7f5ef';ctx.fillRect(0,0,1000,690);
  ctx.fillStyle='#17374a';
  ctx.font='bold 31px serif';ctx.fillText('가 온 일 보',50,64);
  ctx.font='23px sans-serif';ctx.fillText('2026년 12월 30일     생활  5면     |     가상 지면',500,64,450);
  ctx.fillRect(50,90,900,5);
  ctx.font='bold 54px serif';ctx.fillText('밤에도 집 앞에서 책 돌려주세요',50,185,900);
  ctx.fillStyle='#08675f';ctx.font='bold 29px sans-serif';
  ctx.fillText('야간 도서 반납함 5곳에서 8곳으로 확대',50,246);
  ctx.fillStyle='#233943';ctx.font='32px serif';
  ['이달부터 가온시 세 곳에 야간 도서 반납함이 생긴다.',
    '시는 퇴근이 늦어 도서관에 들르기 어렵다는 주민들의',
    '의견을 반영해 버스 환승센터와 생활문화센터 두 곳을',
    '새 설치 장소로 골랐다. 반납함에 넣은 책은 다음 날',
    '오전에 도서관 직원이 수거한다.'].forEach((line,i)=>ctx.fillText(line,50,330+57*i,900));
  ctx.fillRect(50,604,900,2);
  ctx.font='24px sans-serif';ctx.fillText('시연을 위해 작성한 가상 기사입니다.',50,652);
  return {title:'밤에도 집 앞에서 책 돌려주세요',source:'가온일보',date:'2026-12-30',page:'생활 5면',
    summary:'시연용 가상 지면입니다.',image:canvas.toDataURL('image/png')};
}
