import type { Brief } from './press-briefing';
import { lastChoice, selectedRow, type Screened } from './press-match';
import type { Issue } from './press-schedule';

// The scheduled desk keeps an independent snapshot. Compare explicit decisions
// by URL without rewriting the editor's choices, approval or delivery record.
export function selectionNotes(rows:Screened[],issue:Issue,brief?:Brief) {
  const saved=new Map(brief?.rows.map((r,i)=>[r.article.url,brief.edits[i]]));
  const notes:{row:Screened;reason:string}[]=[];
  for(const row of rows) {
    const choice=lastChoice(row);
    if(choice==='reset')continue;
    const time=Date.parse(row.article.publicationDatetime);
    if(!Number.isFinite(time)||time<issue.start||time>=issue.due)continue;
    const selected=selectedRow(row);
    if(time>=issue.end) {
      if(selected)notes.push({row,reason:'집계 종료 후 보도 · 다음 회차 시간대'});
      continue;
    }
    if(!brief)continue;
    const edit=saved.get(row.article.url);
    if(selected&&!edit?.include)notes.push({row,reason:edit?'선정했으나 보고서에서 제외':'선정했으나 회차 후보에 없음'});
    else if(!selected&&edit?.include)notes.push({row,reason:'제외했으나 보고서에 포함'});
    else if(selected&&edit?.include&&edit.urgent!==(choice==='priority'))notes.push({row,reason:'긴급 표시가 다름'});
  }
  return notes;
}
