import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BriefWatch, Plates } from './press-briefing';
import { makeClipProject, parseClipProject } from './press-clipping';
import { plateBytes } from './press-limits';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
function filename(directory:string,id:string) {
  if(!/^[0-9a-f-]{36}$/.test(id)) throw Error('지면 번호가 유효하지 않습니다.');
  return join(directory,id+'.json');
}

// Keep the images out of the frequently rewritten monitoring state and poll responses.
export function preparePlates(project:unknown){
  const clips=parseClipProject(JSON.stringify(project)??'');
  const {json,bytes}=makeClipProject(clips);
  if(bytes>plateBytes)throw Error('지면 편집본은 3.2MB까지 연결할 수 있습니다.');
  const ref:Plates={id:randomUUID(),sha256:digest(json),count:clips.length,bytes};
  return {ref,store(directory:string){
    mkdirSync(directory,{recursive:true,mode:0o700});
    writeFileSync(filename(directory,ref.id),json,{flag:'wx',mode:0o600});
  }};
}

export function readPlates(directory:string,ref?:Plates){
  if(!ref)return [];
  try {
    const text=readFileSync(filename(directory,ref.id),'utf8');
    if(digest(text)===ref.sha256)return parseClipProject(text);
  }catch{}
  throw Error('지면 편집본을 확인할 수 없습니다. 파일을 다시 연결하세요.');
}
export function removePlates(directory:string,ref:Plates){
  rmSync(filename(directory,ref.id),{force:true});
}

// Reclaim unreferenced files after an interrupted atomic state update.
export function collectOrphans(directory:string,watches:BriefWatch[]){
  try{
    const active=new Set(watches.flatMap(w=>w.desk?.reports.map(b=>b.plates?.id+'.json')??[]));
    for(const file of readdirSync(directory)){
      if(/^[0-9a-f-]{36}\.json$/.test(file)&&!active.has(file))rmSync(join(directory,file),{force:true});
    }
  }catch(err){
    if((err as NodeJS.ErrnoException).code!=='ENOENT')console.error('[press-monitor] cannot clean up clipping files');
  }
}
