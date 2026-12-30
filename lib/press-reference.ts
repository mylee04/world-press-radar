import { qualityUrl } from './press-quality-key';
import { csvCell } from './press-match';

export type MediaKind='web'|'print'|'broadcast';
type ArticleKey={agency:string; kind:MediaKind; source:string; published:number; id:string};
export type ReferenceRow=ArticleKey & {relevant:boolean};
export type ObservedRow=ArticleKey & {selected:boolean; collected:number};
export type ReceiptRow={agency:string; key:string; due:number; received?:number; state:string};

const common=['기관','매체유형','매체명','발행시각','기사ID'];
const headers={
  reference:[...common,'관련여부'],
  observed:[...common,'선정여부','수집시각'],
  receipts:['기관','회차','마감시각','접수시각','상태'],
};
const kinds={웹:'web',지면:'print',방송:'broadcast'} as const;
const states=['접수','미접수','실패','미확인'];
const maxRows=30000;
export const referenceMaxBytes=10_000_000;
const normalize=(v:string)=>v.normalize('NFKC').trim().replace(/\s+/gu,' ');
function fail(line:number,message:string):never{
  throw new Error(line+'행 · '+message);
}

// These records contain identifiers, not free text. Reject embedded newlines,
// partial rows and unclosed quotes instead of guessing where the next item begins.
function fields(line:string,no:number,count:number){
  const values:string[]=[];
  if(line.length>4096)fail(no,'한 행의 길이가 4,096자를 넘습니다.');
  if(/[\p{Cc}\p{Cf}\p{Cs}\uFFFD\u2028\u2029]/u.test(line))
    fail(no,'제어 문자나 잘못된 문자가 있습니다. UTF-8 CSV를 확인하세요.');
  let i=0;
  for(;;){
    if(values.length>=count)fail(no,'열이 너무 많습니다. 쉼표가 든 값은 큰따옴표로 감싸세요.');
    let value='';
    if(line[i]==='"'){
      i++;
      for(;;){
        const end=line.indexOf('"',i);
        if(end===-1)fail(no,'큰따옴표를 닫고 한 행에 하나의 기록만 넣으세요.');
        value+=line.slice(i,end);
        i=end+1;
        if(line[i]!=='"')break;
        value+='"';i++;
      }
      if(i<line.length&&line[i]!==',')fail(no,'닫는 큰따옴표 뒤에는 쉼표만 허용됩니다.');
    }else{
      const end=line.indexOf(',',i);
      value=line.slice(i,end<0?line.length:end);
      if(value.includes('"'))fail(no,'따옴표 형식이 잘못됐습니다.');
      i+=value.length;
    }
    if(/^[=+@-]/u.test(normalize(value)))fail(no,'수식으로 해석되는 값이 있습니다.');
    values.push(value.trim());
    if(i===line.length)break;
    i++;
  }
  if(values.length!==count)fail(no,'열 수가 다릅니다. '+count+'개 열이 필요합니다.');
  return values;
}
function read<T extends {agency:string}>(csv:string,head:string[],parse:(cells:string[],line:number)=>T,key:(row:T)=>string):T[]{
  if(typeof csv!=='string'||csv.length>referenceMaxBytes||new TextEncoder().encode(csv).length>referenceMaxBytes)
    throw Error('UTF-8 CSV 한 파일은 최대 10MB입니다.');
  const lines=csv.replace(/^\uFEFF/u,'').split(/\r\n|\n|\r/u,maxRows+3);
  if(lines.at(-1)==='')lines.pop();
  if(lines.length>maxRows+1)throw Error('헤더를 제외하고 최대 30,000행까지 읽을 수 있습니다.');
  if(!lines.length||fields(lines[0],1,head.length).some((cell,i)=>cell!==head[i]))
    fail(1,'열 이름과 순서를 확인하세요. '+head.join(','));
  if(lines.length<2)throw Error('헤더 다음에 한 건 이상 입력하세요.');
  const seen=new Map<string,number>();
  const rows:T[]=[];
  for(let i=1;i<lines.length;i++){
    const no=i+1;
    const cells=fields(lines[i],no,head.length);
    cells[0]=required(cells[0],no,'기관',150);
    if(rows.length&&cells[0]!==rows[0].agency)fail(no,'한 파일에는 한 기관 프로필만 넣으세요.');
    const row=parse(cells,no);
    const id=key(row);
    const previous=seen.get(id);
    if(previous)fail(no,previous+'행과 '+(head===headers.receipts?'회차':'기사ID')+'가 중복됩니다.');
    seen.set(id,no);
    rows.push(row);
  }
  return rows;
}
function required(v:string,line:number,label:string,max:number){
  const value=normalize(v);
  if(!value||value.length>max)fail(line,label+'은 1~'+max+'자로 입력하세요.');
  return value;
}
function timestamp(value:string,line:number,label:string){
  const local=/^\d{4}-\d\d-\d\d \d\d:\d\d$/u.test(value);
  const iso=local?value.replace(' ','T')+':00+09:00':value;
  const found=/^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:(?:0\d|1[0-3]):?[0-5]\d|14:?00))$/u.exec(iso);
  const at=Date.parse(iso);
  if(!found||!Number.isFinite(at)||new Date(found[1]+'T00:00:00Z').toISOString().slice(0,10)!==found[1])
    fail(line,label+'에 올바른 한국시간 YYYY-MM-DD HH:mm 또는 시간대가 있는 ISO 8601 시각을 입력하세요.');
  return at;
}
function article(cells:string[],line:number):ArticleKey{
  const [agency,media,rawSource,time,rawId]=cells;
  if(!Object.hasOwn(kinds,media))fail(line,'매체유형은 웹, 지면, 방송 중 하나입니다.');
  const kind=kinds[media as keyof typeof kinds];
  const source=required(rawSource,line,'매체명',150);
  const published=timestamp(time,line,'발행시각');
  let id:string;
  if(kind==='web'){
    if(rawId.length>2048||!/^https?:\/\/[^/\\?#\s]/iu.test(rawId)||/[\\\s]/u.test(rawId)||/%(?![a-f0-9]{2})/iu.test(rawId))
      fail(line,'웹 기사ID에는 원문 HTTP 또는 HTTPS 주소를 입력하세요.');
    id=qualityUrl(rawId);
    if(!id)fail(line,'웹 기사ID에 인증 정보가 없는 유효한 기사 주소를 입력하세요.');
  }else{
    const code=required(rawId,line,'기사ID',300);
    if(/^(?:[a-z][a-z\d+.-]*:\/\/|\/\/)/iu.test(code))
      fail(line,'지면·방송은 URL 대신 공급사 기사 코드 또는 프로그램·회차별 항목 코드를 입력하세요.');
    id=kind+':'+encodeURIComponent(source)+':'+code;
  }
  return {agency,kind,source,published,id};
}
export function parseReference(csv:string):ReferenceRow[]{
  return read(csv,headers.reference,(cells,line)=>{
    const item=article(cells,line);
    if(!['관련','무관'].includes(cells[5]))fail(line,'관련여부는 관련 또는 무관으로 적으세요.');
    return {...item,relevant:cells[5]==='관련'};
  },r=>r.id);
}
export function parseObserved(csv:string):ObservedRow[]{
  return read(csv,headers.observed,(cells,line)=>{
    const item=article(cells,line);
    if(!['선정','제외'].includes(cells[5]))fail(line,'선정여부는 선정 또는 제외로 적으세요.');
    const collected=timestamp(cells[6],line,'수집시각');
    if(collected<item.published)fail(line,'수집시각이 발행시각보다 빠릅니다. 시간대를 확인하세요.');
    return {...item,selected:cells[5]==='선정',collected};
  },r=>r.id);
}
export function parseReceipts(csv:string):ReceiptRow[]{
  return read(csv,headers.receipts,([agency,rawKey,deadline,stamp,state],line)=>{
    const key=required(rawKey,line,'회차',200);
    const due=timestamp(deadline,line,'마감시각');
    if(!states.includes(state))fail(line,'상태는 '+states.join(', ')+' 중 하나입니다.');
    if(state==='접수')return {agency,key,due,state,received:timestamp(stamp,line,'접수시각')};
    if(stamp)fail(line,'접수된 회차만 접수시각을 입력하세요.');
    return {agency,key,due,state};
  },r=>r.key);
}
export function csvTemplate(type:'reference'|'observed'|'receipts',agency:string):string{
  const name=normalize(agency).replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,'')||'예시기관';
  const articles=[
    [name,'웹','예시신문','2026-12-01 05:10','https://example.org/article/1'],
    [name,'지면','예시일보','2026-12-01 05:25','P-20261201-03-01'],
    [name,'방송','예시방송','2026-12-01 06:00','아침뉴스-20261201-0600-01'],
  ];
  const rows=type==='receipts'?[
    [name,'2026-12-01 조간','2026-12-01 07:00','2026-12-01 06:55','접수'],
    [name,'2026-12-01 석간','2026-12-01 17:00','','미확인'],
  ]:articles.map((entry,i)=>type==='reference'?[...entry,i===1?'무관':'관련']:
    [...entry,i===1?'제외':'선정','2026-12-01 '+['05:12','05:30','06:08'][i]]);
  return '\uFEFF'+[headers[type],...rows].map(row=>row.map(csvCell).join(',')).join('\r\n');
}
