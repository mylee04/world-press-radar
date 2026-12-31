// Index only. Profile IDs and publication credentials are not portable across systems.
export type LibraryBook={
  id:string; name:string; key:string; due:number; publishedAt:number; approvedAt:number;
  revision:number; partial:boolean; articles:number; clips:number;
};
type Issue=Omit<LibraryBook,'id'|'name'>;
const format='wpr-library-index-v1';
type Index={format:typeof format;profile:string;issues:Issue[]};
export const indexBytes=2*1024*1024;
const labels={revision:'수정 차수',articles:'웹 기사',clips:'지면',partial:'일부 자료',
  due:'마감',approvedAt:'승인',publishedAt:'등록'};
const fields=Object.keys(labels) as (keyof typeof labels)[];
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const nonNegative=(v:number)=>Number.isSafeInteger(v)&&v>=0;
const date=(v:number)=>nonNegative(v)&&v>0&&v<253402268400000;

function validIssue(issue:Issue) {
  if(!exact(issue,['key',...fields])||typeof issue.key!=='string'||!/^\d{4}-\d{2}-\d{2} (조간|석간)$/.test(issue.key))return false;
  const day=issue.key.slice(0,10);
  const midnight=Date.parse(day+'T00:00:00Z');
  return Number.isFinite(midnight)&&new Date(midnight).toISOString().startsWith(day)&&
    date(issue.due)&&date(issue.approvedAt)&&date(issue.publishedAt)&&issue.publishedAt>=issue.approvedAt&&
    [issue.articles,issue.clips,issue.revision].every(nonNegative)&&typeof issue.partial==='boolean';
}

export function readIndex(text:string,profile:string):Index {
  if(text.length>indexBytes||new TextEncoder().encode(text).length>indexBytes)throw Error('목록은 2MB 이하로 준비하세요.');
  let data:Index;
  try{data=JSON.parse(text.replace(/^\uFEFF/,''));}
  catch{throw Error('올바른 JSON 파일을 선택하세요.');}
  if(!exact(data,['format','profile','issues'])||data.format!==format||typeof data.profile!=='string'||
     !data.profile.trim()||data.profile.length>80||!Array.isArray(data.issues)||!data.issues.length||
     data.issues.length>5000||!data.issues.every(validIssue))
    throw Error('서가 목록 형식과 회차 정보를 확인하세요. 1~5,000건의 목록만 지원합니다.');
  if(data.profile!==profile)throw Error('선택한 프로필 이름과 이전 목록의 이름이 다릅니다.');
  return data;
}

export function libraryIndex(books:LibraryBook[],profileId:string):Index {
  const selected=books.filter(b=>b.id===profileId);
  if(!selected.length||selected.some(b=>b.name!==selected[0].name)||
    books.some(b=>b.id!==profileId&&b.name===selected[0].name))
    throw Error('대조할 프로필을 확인하세요.');
  const profile=selected[0].name;
  const issues=selected.map(({key,due,approvedAt,publishedAt,revision,articles,clips,partial})=>
    ({key,due,approvedAt,publishedAt,revision,articles,clips,partial}));
  return readIndex(JSON.stringify({format,profile,issues}),profile);
}

function group(issues:Issue[]){
  const byKey=new Map<string,Issue[]>();
  for(const issue of issues){
    const entries=byKey.get(issue.key);
    if(entries)entries.push(issue);
    else byKey.set(issue.key,[issue]);
  }
  return byKey;
}
function value(field:keyof typeof labels,issue:Issue) {
  if(field==='partial')return issue.partial?'일부':'전체';
  if(field==='due'||field==='approvedAt'||field==='publishedAt')
    return new Date(issue[field]+9*3600000).toISOString().slice(0,23).replace('T',' ');
  return String(issue[field]);
}

export function compareIndex(previous:Index,current:Index){
  if(previous.profile!==current.profile)throw Error('같은 프로필의 목록을 선택하세요.');
  const old=group(previous.issues),live=group(current.issues);
  const totals={'일치':0,'현재 없음':0,'신규':0,'변경':0,'중복':0};
  const differences:{key:string;status:keyof typeof totals;description:string}[]=[];
  for(const key of [...new Set([...old.keys(),...live.keys()])].sort().reverse()){
    const before=old.get(key)??[],after=live.get(key)??[];
    let status:keyof typeof totals='일치';
    let description='이전 '+before.length+'건 → 현재 '+after.length+'건';
    if(before.length>1||after.length>1)status='중복';
    else if(!after.length)status='현재 없음';
    else if(!before.length)status='신규';
    else{
      const changed=fields.filter(field=>before[0][field]!==after[0][field]);
      if(changed.length){
        status='변경';
        description=changed.map(field=>labels[field]+' '+value(field,before[0])+' → '+value(field,after[0])).join(' · ');
      }
    }
    totals[status]++;
    if(status!=='일치')differences.push({key,status,description});
  }
  return {profile:current.profile,previousCount:previous.issues.length,currentCount:current.issues.length,totals,differences};
}
