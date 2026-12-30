import { csvCell } from './press-match';
import { parseObserved } from './press-reference';

export type Cue={start:number; end:number; text:string};
export type Hit={start:number; end:number; words:string[]; first:number; last:number};
export type Program={agency:string; source:string; name:string; start:number};
export type VerifiedStory={code:string; start:number; end:number; selected:boolean; collected:number};

export const maxSubtitleBytes=5_000_000;
export function timeCode(ms:number){
  const iso=new Date(ms).toISOString();
  return iso.slice(11,23);
}
export function parseCode(value:string){
  const match=/^(?:(\d{2}):)?([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value.trim());
  if(!match||Number(match[1])>23)throw Error('시각은 방송 시작 후 경과 시간 HH:MM:SS.mmm으로 입력하세요.');
  return ((Number(match[1]||0)*60+Number(match[2]))*60+Number(match[3]))*1000+Number(match[4]);
}
export function localTime(value:string){
  if(!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value))
    throw Error('한국시간으로 날짜와 시각을 입력하세요.');
  const utc=Date.parse(value+'Z');
  if(!Number.isFinite(utc)||!new Date(utc).toISOString().startsWith(value))throw Error('날짜를 확인하세요.');
  return utc-9*3600000;
}

export function parseSubtitles(input:string):Cue[]{
  if(input.length>maxSubtitleBytes||new TextEncoder().encode(input).length>maxSubtitleBytes)
    throw Error('자막은 최대 5MB까지 지원합니다.');
  const text=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
  if(!text||/[\u0000\uFFFD]/u.test(text))throw Error('UTF-8 자막을 확인하세요.');
  const vtt=/^WEBVTT(?:[ \t]|\n|$)/.test(text);
  const parts=text.split(/\n(?:[ \t]*\n)+/,32001);
  if(parts.length>32000)throw Error('자막 블록이 너무 많습니다.');
  if(vtt){
    const head=parts.shift()!;
    if(head.includes('-->')||head.includes('X-TIMESTAMP-MAP'))throw Error('방송 시작을 0초로 맞춘 단일 VTT 파일을 사용하세요.');
  }
  const cues:Cue[]=[];
  for(const [i,block] of parts.entries()){
    if(vtt&&/^(?:NOTE|STYLE|REGION)(?:\s|$)/u.test(block))continue;
    if(block.length>4096||cues.length>=30000)throw Error('자막은 최대 30,000구간, 구간당 4,096자입니다.');
    const lines=block.split('\n');
    if(!lines[0]?.includes('-->')&&(vtt||/^\d+\s*$/.test(lines[0])))lines.shift();
    const pair=/^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/u.exec(lines.shift()?.trim()||'');
    const problem='자막 '+(i+1)+'번째 구간의 시각과 내용을 확인하세요.';
    if(!pair||lines.some(s=>s.includes('-->')))throw Error(problem);
    const start=parseCode(pair[1]),end=parseCode(pair[2]);
    if(start>=end||start<(cues.at(-1)?.start??0))throw Error(problem);
    // Captions are plain text only. Never attach imported tracks or HTML to the page.
    const body=lines.join(' ').replace(/<[^<>]{1,160}>/gu,'').replace(/\s+/gu,' ').trim();
    if(!body)throw Error(problem);
    cues.push({start,end,text:body});
  }
  if(!cues.length)throw Error('읽을 수 있는 자막이 없습니다.');
  return cues;
}
const folded=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s/gu,'');
export function searchSubtitles(cues:Cue[],keywords:string){
  const words=[...new Set(keywords.split(/[,，\n]/u).map(v=>v.trim()).filter(Boolean))];
  if(!words.length||words.length>20||words.some(v=>v.length>60))
    throw Error('쉼표로 구분해 검색어 1~20개를 입력하세요. 한 항목은 60자까지입니다.');
  const lines=cues.map(c=>folded(c.text));
  const hits:Hit[]=[];
  for(let i=0;i<cues.length;i++){
    const matched=new Set<string>();
    let last=i;
    let block=lines[i];
    // Find matches beginning in this cue, including a word split across short pauses.
    for(let j=i;j<Math.min(i+3,cues.length);j++){
      if(j>i){
        if(cues[j].start-cues[j-1].end>2500)break;
        block+=lines[j];
      }
      for(const word of words){
        const pos=block.indexOf(folded(word));
        if(pos>=0&&pos<lines[i].length&&!matched.has(word)){
          matched.add(word);
          last=j;
        }
      }
    }
    if(!matched.size)continue;
    const start=cues[i].start;
    const end=Math.max(...cues.slice(i,last+1).map(c=>c.end));
    const prev=hits.at(-1);
    if(prev&&start-prev.end<=2500&&end-prev.start<=30000){
      prev.last=Math.max(prev.last,last);
      prev.end=Math.max(prev.end,end);
      prev.words=[...new Set([...prev.words,...matched])];
    }else hits.push({first:i,last,start,end,words:[...matched]});
  }
  return hits;
}

export function broadcastCsv(p:Program,stories:VerifiedStory[],now:number){
  if(!stories.length)throw Error('검수한 보도만 내보낼 수 있습니다.');
  if(!Number.isSafeInteger(p.start)||p.start>now||!p.name.trim()||!p.source.trim()||!p.agency.trim())
    throw Error('기관, 방송사, 프로그램, 방송 시각을 확인하세요.');
  const table=[['기관','매체유형','매체명','발행시각','기사ID','선정여부','수집시각']];
  let previous=0;
  for(const story of [...stories].sort((a,b)=>a.start-b.start)){
    if(story.start<previous)throw Error('이미 검수한 보도와 구간이 겹칩니다. 동일 보도를 한 번만 기록하세요.');
    if(!Number.isInteger(story.start)||!Number.isInteger(story.end)||story.start<0||
      story.end<=story.start||story.end>=86400000||p.start+story.end>now)
      throw Error('보도 시작·종료 시각을 확인하세요. 미래 시각은 기록할 수 없습니다.');
    if(!Number.isSafeInteger(story.collected)||story.collected>now||story.collected<p.start+story.start)
      throw Error('실제 수집 시각은 보도 시작 이후부터 현재까지 입력하세요.');
    if(!story.code.trim()||typeof story.selected!=='boolean'||/^[=+@-]/u.test(folded(story.code)))
      throw Error('고유 기사 코드와 선정 여부를 확인하세요.');
    table.push([p.agency,'방송',p.source,new Date(p.start+story.start).toISOString(),story.code,
      story.selected?'선정':'제외',new Date(story.collected).toISOString()]);
    previous=story.end;
  }
  const csv='\uFEFF'+table.map(r=>r.map(csvCell).join(',')).join('\r\n');
  parseObserved(csv);
  return csv;
}
