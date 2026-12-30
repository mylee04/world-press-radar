import { groupForeignStories } from './foreign-stories';
import type { Brief } from './press-briefing';

// Draw only on the editor's current selection. Never fill a missing sentence from a raw headline.
export function outline(b:Brief){
  const items=b.rows.flatMap((r,i)=>{
    const e=b.edits[i];
    return e.include&&e.summary.trim()?[{...r.article,summary:e.summary.trim(),urgent:e.urgent,index:i}]:[];
  });
  const groups=groupForeignStories(items).map(g=>{
    const lead=g.members.find(m=>m.urgent)??g.lead;
    return {lead,count:g.members.length};
  }).sort((a,b)=>Number(b.lead.urgent)-Number(a.lead.urgent)||b.count-a.count);
  const top=groups.slice(0,3);
  const overview=top.map(({lead,count})=>{
    const sentence=lead.summary.split(/(?<=[.!?。])\s+|\n/)[0];
    return (lead.urgent?'[긴급] ':'')+sentence+' ('+lead.source+(count>1?' 등 '+count+'건':'')+')';
  }).join('\n');
  return {overview,total:items.length,groups:groups.length,top};
}
