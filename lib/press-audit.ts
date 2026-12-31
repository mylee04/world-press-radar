import {randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import type {PressAccess} from './press-access';

// File is partitioned by the same account and data scope as the workspace.
// Only allowlisted actions and server-side metadata are recorded.
export type PressEvent={at:number;access:PressAccess;operation:string;status:number};
export function readEvents(path:string,now:number):PressEvent[]{
  let rows:PressEvent[];
  try{rows=JSON.parse(readFileSync(path,'utf8'));}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return [];throw e;}
  return rows.filter(e=>e.at>now-7*86400000).slice(-500);
}
export function updateEvents(path:string,now:number,event?:Omit<PressEvent,'at'>){
  const rows=readEvents(path,now);
  if(event)rows.push({...event,at:now});
  if(!rows.length){rmSync(path,{force:true});return;}
  mkdirSync(dirname(path),{recursive:true,mode:0o700});
  const temp=path+'.'+randomUUID()+'.tmp';
  try{
    writeFileSync(temp,JSON.stringify(rows.slice(-500)),{mode:0o600,flag:'wx'});
    renameSync(temp,path);
  }finally{rmSync(temp,{force:true});}
}
