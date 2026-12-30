import { brandKey, domesticPublishers, publisherFor, type Publisher } from './domestic-publishers';
import type { Scan } from './press-match';
import { kst } from './foreign-monitor';

export type Observation = Pick<Scan,'feeds'|'at'>;
type Check = Scan['feeds'][number];
export type CoverageRow = {
  requested:string;
  publisher?:Publisher;
  check?:Check;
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
    return {requested,publisher,check:publisher?checks.get(publisher.source):undefined};
  });
}

export function collectionLabel({publisher,check}:CoverageRow){
  if(!publisher)return '미등록';
  if(!check)return '확인 기록 없음';
  if(check.status==='ok'&&check.count>0)return '제목 '+check.count+'건';
  if(check.status==='disabled')return '중지';
  if(check.status==='empty'||check.status==='ok')return '최근 제목 없음';
  if(check.status==='timeout')return '시간 초과';
  if(check.status==='invalid_feed')return '형식 오류';
  if(check.status==='too_large')return '용량 초과';
  return '수집 실패';
}
export function rightsNote(source?:string) {
  return source==='SBS'?'상업적 사용 사전 문의':'별도 확인';
}
export const checkedTime=(value?:string|null)=>value&&Number.isFinite(Date.parse(value))?kst(Date.parse(value)):'';

function cell(value:string) {
  const clean=value.replace(/[\x00-\x1f\x7f]/g,' ');
  const prefix=/^[\s\p{Cf}]*[=+@-]/u.test(clean.normalize('NFKC'))?"'":'';
  return '"'+prefix+clean.replaceAll('"','""')+'"';
}
export function coverageCsv(rows:CoverageRow[]) {
  const table=[['대조 매체명','웹 수집 목록','등록 매체명','주요 취재권역','방식','주소','수집 결과','확인 시각 KST','최신 제목 발행 KST','지면 및 고객 제공 권한']];
  for(const row of rows) {
    const {publisher:p,check}=row;
    table.push([row.requested,p?'등록':'미등록',p?.source??'',p?.region??'',
      p?(p.kind==='rss'?'RSS':'뉴스 사이트맵'):'',p?.url??'',collectionLabel(row),
      checkedTime(check?.checkedAt),checkedTime(check?.newestAt),rightsNote(p?.source)]);
  }
  return '\uFEFF'+table.map(line=>line.map(cell).join(',')).join('\r\n');
}
