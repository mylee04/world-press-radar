import { brandKey, domesticPublishers, feedLabel, publisherFor, type Publisher } from './domestic-publishers';
import { tenders } from './domestic-tenders';
import type { Scan } from './press-match';
import { kst } from './foreign-monitor';

export type Observation = Pick<Scan,'feeds'|'at'>;
type Check = Scan['feeds'][number];
export type CoverageRow = {
  requested:string;
  publisher?:Publisher;
  check?:Check;
  followup?:ReturnType<typeof followupFor>;
};

export function requiredNames(text:string) {
  const unique=new Map<string,string>();
  for(const part of text.split(/[\n\r,，;\t|]+/)) {
    const value=part.trim().replace(/^(?:[-•*▪]|\d{1,4}[.)])\s+/u,'').trim();
    const key=brandKey(value);
    if(key&&!unique.has(key))unique.set(key,value);
  }
  return [...unique.values()];
}

export function coverageRows(names:string[],observation?:Observation|null):CoverageRow[] {
  const checks=new Map(observation?.feeds.map(f=>[f.source,f]));
  return (names.length?names:domesticPublishers.map(p=>p.source)).map(requested=>{
    const publisher=publisherFor(requested);
    return {requested,publisher,followup:publisher?undefined:followupFor(requested),check:publisher?checks.get(publisher.source):undefined};
  });
}

export function needsCollectionCheck({publisher,check}:CoverageRow) {
  return !!publisher && (!check || check.status!=='ok' || !check.count || !!check.gap || !!check.overflow);
}

export function collectionLabel({publisher,check}:CoverageRow){
  if(!publisher)return '미등록';
  if(!check)return '확인 기록 없음';
  if(check.status==='ok'&&check.count>0)return '제목 '+check.count+'건'+
    (check.gap?' · 누락 가능':'')+(check.overflow?' · 상한 초과 '+check.overflow+'건':'');
  if(check.status==='disabled')return '중지';
  if(check.status==='empty'||check.status==='ok')return '최근 제목 없음';
  if(check.status==='timeout')return '시간 초과';
  if(check.status==='invalid_feed')return '형식 오류';
  if(check.status==='too_large')return '용량 초과';
  return '수집 실패';
}
export function rightsNote(source?:string) {
  if(source==='한국일보')return '키워드 선별만 사용 · 권한 별도 확인';
  return source==='SBS'?'상업적 사용 사전 문의':'별도 확인';
}
export const checkedTime=(value?:string|null)=>value&&Number.isFinite(Date.parse(value))?kst(Date.parse(value)):'';

export const allTenderNames=requiredNames(tenders.flatMap(t=>t.names).join('\n'));
const agencyNames=new Map(allTenderNames.map(name=>[
  brandKey(name),tenders.filter(t=>t.names.includes(name)).map(t=>t.agency)
]));
export function agenciesFor(name:string) {
  return agencyNames.get(brandKey(name))??[];
}

function cell(value:string) {
  const clean=value.replace(/[\x00-\x1f\x7f]/g,' ');
  const prefix=/^[\s\p{Cf}]*[=+@-]/u.test(clean.normalize('NFKC'))?"'":'';
  return '"'+prefix+clean.replaceAll('"','""')+'"';
}
export function coverageCsv(rows:CoverageRow[]) {
  const table=[['대조 매체명','웹 수집 목록','등록 매체명','주요 취재권역','방식','주소','수집 결과','확인 시각 KST','최신 제목 발행 KST','지면 및 고객 제공 권한','지정 기관 (3개 공고 기준)','별개로 집계한 관련 매체','미등록 사유','참고 또는 수동 검색 주소']];
  for(const row of rows) {
    const {publisher:p,check,followup}=row;
    table.push([row.requested,p?'등록':'미등록',p?.source??'',p?.region??'',
      p?feedLabel(p):'',p?.url??'',collectionLabel(row),
      checkedTime(check?.checkedAt),checkedTime(check?.newestAt),rightsNote(p?.source),
      agenciesFor(row.requested).join(' / '),followup?.related??'',followup?.reason??'',followup?.url??'']);
  }
  return '\uFEFF'+table.map(line=>line.map(cell).join(',')).join('\r\n');
}

// Only curated references can become links. Pasted names never leave the browser.
type Followup={reason:string;related?:string;reference?:string;domain?:string};
const followups=new Map<string,Followup>([
  ['경기매일신문',{related:'경기매일',reference:'https://www.kgmail.kr/',reason:'법인명과 제호가 달라 발주처 확인 필요'}],
  ['도민일보',{related:'전국도민일보',reference:'https://www.dmilbo.com/',reason:'법인명과 제호가 달라 발주처 확인 필요'}],
  ['전국매일',{related:'전국매일신문',reference:'https://www.jeonmae.co.kr/news/articleList.html?sc_sub_section_code=S2N170&view_type=sm',reason:'약칭으로 보이나 지정 매체인지 확인 필요'}],
  ['일요서울',{related:'일요서울i',reference:'https://www.ilyoseoul.co.kr/com/com-1.html',reason:'주간지와 온라인 매체가 별도 발행됨'}],
  ['수도권일보',{domain:'sudokwon.com',reason:'공식 사이트 연결 시간 초과'}],
  ['선경일보',{domain:'sktimes.co.kr',reason:'공식 사이트 인증서 불일치'}],
  ['현대일보',{domain:'hyundaiilbo.com',reason:'공식 사이트 인증서 만료'}],
  ['한성일보',{domain:'hsilbo.com',reason:'공식 사이트 인증서 불일치'}],
  ['faceworld',{domain:'faceworld.co.kr',reason:'공식 사이트 인증서 불일치'}],
  ['mbc',{domain:'imnews.imbc.com',reason:'자동 접근 제한, 공급 경로 확인 필요'}],
  ['tv조선',{domain:'news.tvchosun.com',reason:'공개 목록의 발행 시각 미확인'}],
  ['쿠키뉴스',{domain:'kukinews.com',reason:'사이트맵 접근 거부'}],
  ['내일신문',{domain:'naeil.com',reason:'자동 접근 제한, 공급 경로 확인 필요'}],
  ['대한경제',{domain:'dnews.co.kr',reason:'자동 접근 제한, 공급 경로 확인 필요'}],
]);

export function followupFor(name:string) {
  const item=followups.get(brandKey(name));
  if(!item)return;
  const url=item.reference??'https://news.google.com/search?q=site%3A'+item.domain+'&hl=ko&gl=KR&ceid=KR%3Ako';
  return {...item,url};
}
