import { csvCell } from './press-match';
import { kst } from './foreign-monitor';

// Selected checks from 2027 procurement attachments. A clock comparison applies
// to one test run on a single KST date, not to the full contract calendar.
export type AcceptanceItem = { name:string; task:string; from?:string; due?:string };
export type Scenario = { agency:string; notice:string; file:number; items:AcceptanceItem[] };
export const scenarios:Scenario[]=[
  {agency:'인천광역시',notice:'R26BK01870648',file:3,items:[
    {name:'전국·지방 편집 초안',from:'04:45',due:'05:00',task:'전국·지방 .5mz 초안을 편집기에서 열고 이메일과 뷰어 양쪽에 같은 판이 도착했는지 확인합니다.'},
    {name:'일일 상황 보고',due:'06:30',task:'이메일로 받은 HWP 보고서와 전국·지방 방송 자막 HWPX, 목록 XLSX를 열어 대조합니다.'},
    {name:'정정본 재등록',task:'수정 요청 뒤 지정 이메일과 뷰어에 정정본이 즉시 반영됐는지 판 번호와 시각을 대조합니다.'},
  ]},
  {agency:'기후에너지환경부',notice:'R26BK01926057',file:3,items:[
    {name:'조간 PDF',due:'06:10',task:'월요일부터 토요일까지 제출하는 조간의 지정 양식과 수신을 확인합니다.'},
    {name:'석간 PDF',due:'13:30',task:'같은 날 석간의 지정 양식과 수신을 확인합니다.'},
    {name:'휴일 방송',task:'공휴일에도 보도 채널 13~22시, 주요 방송 20~23시 보도 링크와 요약을 지정 경로에 제공하는지 확인합니다.'},
    {name:'주간 동향',task:'주간 언론 동향 분석과 주요 이슈별 기사 정리 결과를 대조합니다.'},
  ]},
  {agency:'경상북도',notice:'R26BK01892401',file:2,items:[
    {name:'조간 스크랩',due:'07:00',task:'보도자료와 주요 사업의 직접 관련 기사를 우선 배치하고 조간 수신을 확인합니다.'},
    {name:'석간 스크랩',due:'16:00',task:'관련 기사 묶음과 석간 수신을 확인합니다.'},
    {name:'방송 문자 보고',task:'17~22시 저녁 뉴스와 편성 변경을 반영하고 지정 문자 플랫폼의 확인 절차와 원문 연결을 시험합니다.'},
    {name:'보도자료 실적',task:'공식 보도자료별 주간·월간 보도 현황을 기관 서식과 대조합니다.'},
  ]},
  {agency:'구미시',notice:'R26BK01912139',file:3,items:[
    {name:'과거 자료 이관',task:'계약 개시일부터 이전 회차 전체를 검색·열람·저장할 수 있는지 이관 전후 수량과 표본으로 확인합니다.'},
    {name:'계정과 기존 주소',task:'재가입 없이 계정·권한·설정이 유지되고 이전에 배포한 열람 주소가 열리는지 권한별로 시험합니다.'},
    {name:'종료 시 인계',task:'계약 종료 시 공개 형식 목록과 원본을 인계하고, 발주기관 확인 후 사본을 파기하는 절차를 점검합니다.'},
  ]},
  {agency:'서울특별시',notice:'R26BK01925203',file:3,items:[
    {name:'외신 언어별 수집',task:'영어·중국어·일본어는 매일, 지정 유럽권·동남아권 6개 언어는 각각 주 2회 모니터링한 기록을 대조합니다.'},
    {name:'번역 검수',task:'지정 기사의 요약과 전문 번역을 원문과 대조하고 요청 시한을 확인합니다.'},
    {name:'외신 보도 분석',task:'외신 DB를 기준으로 월별 12회와 상반기·연말 각 1회 분석 보고서의 기간별 수치를 검증합니다.'},
  ]},
  {agency:'국토교통부',notice:'R26BK01848330',file:3,items:[
    {name:'부서별 검색어',task:'제안 단계의 부서별 검색어를 기관과 확정하고 추가·삭제 후 결과와 변경 기록을 확인합니다.'},
    {name:'사고·속보 대응',task:'사고·속보를 가정해 상시 모니터링, 긴급 상황의 일 4회 이상 보고와 전달 경로를 점검합니다.'},
    {name:'대체 근무',task:'정담당자가 없는 상황에서 대체 담당자의 인수인계와 성과품 누락 점검을 시험합니다.'},
  ]},
  {agency:'국가교육위원회',notice:'R26BK01805184',file:1,items:[
    {name:'검색과 AI 근거',task:'실시간 기사 검색을 시험하고 AI 결과를 근거 기사와 대조합니다.'},
    {name:'연간 축적 자료',task:'저장매체에 담은 연간 스크랩 자료를 열고 회차 누락을 확인합니다.'},
    {name:'전담 인력',task:'전담 인력 배치와 담당자 교체 시 업무 공백을 막을 인수인계 절차를 점검합니다.'},
  ]},
];

export function attachment(s:Scenario){
  return 'https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo='+s.notice+
    '&bidPbancOrd=000&fileSeq='+s.file+'&fileType=&prcmBsneSeCd=03';
}
export const verdicts={open:'미확인',miss:'미충족',met:'모의 충족'};
export type TrialEntry={status:keyof typeof verdicts; observed:string; evidence:string; updated:number};
export type TrialEntries=Partial<Record<string,TrialEntry>>;
export function clockLabel(item:AcceptanceItem){
  return item.due?(item.from?item.from+'~'+item.due:item.due+'까지'):'';
}

export function evaluateItem(item:AcceptanceItem,entry?:TrialEntry){
  if(!entry)return {result:'open',reason:''} as const;
  const time=entry.observed;
  const validClock=/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time);
  const clock=time.length===5?time+':00':time;
  if(item.due&&validClock&&(clock>item.due+':00'||(item.from&&clock<item.from+':00'))){
    return {result:'miss',reason:'지정 시간 벗어남'} as const;
  }
  if(entry.status==='miss')return {result:'miss',reason:''} as const;
  if(entry.status!=='met')return {result:'open',reason:''} as const;
  if(item.due&&!validClock)return {result:'open',reason:'완료 시각 필요'} as const;
  if(!/[\p{L}\p{N}]/u.test(entry.evidence))return {result:'open',reason:'시험 근거 필요'} as const;
  return {result:'met',reason:'사용자 기록 기준'} as const;
}

export function acceptanceCsv(s:Scenario,entries:TrialEntries){
  const header=['구분','기관','공고번호','첨부 주소','항목','점검 방법','지정 시각 KST','완료 시각 KST','사용자 선택','결과','판정 안내','시험 근거','입력 시각 KST'];
  const rows=s.items.map(item=>{
    const entry=entries[item.name];
    const {result,reason}=evaluateItem(item,entry);
    return ['내부 모의 검수 · 실제 납품 미검증',s.agency,s.notice,attachment(s),item.name,item.task,clockLabel(item),
      entry?.observed??'',verdicts[entry?.status??'open'],verdicts[result],reason,
      (entry?.evidence??'').replace(/[\p{Cf}\p{Cc}\u2028\u2029]/gu,' '),entry?kst(entry.updated):''];
  });
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n');
}
