import {accessFor, type PressAccess} from './press-access';

export type StaffLibrary={mode:'manager'|'reader';group:string};
type Policy={
  tenant:string|null;tokenHash:string;pressAccess?:PressAccess;roles:Set<'read'|'admin'>;
  allowedCountries?:string[];allowedSources?:string[];allowedLanguages?:string[];allowedSections?:string[];
  staffLibrary?:StaffLibrary;
};

export function parseStaffLibrary(input:unknown):StaffLibrary|undefined{
  if(!input||typeof input!=='object')return;
  const {mode,group}=input as Record<string,unknown>;
  if((mode==='manager'||mode==='reader')&&typeof group==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(group))return {mode,group};
}

function scope(p:Policy){
  return JSON.stringify([p.allowedCountries,p.allowedSources,p.allowedLanguages,p.allowedSections].map(v=>[...(v??[])].sort()));
}

// Group membership is server configuration. A matching tenant alone never grants access.
// Ambiguous publishers, duplicate accounts or different content licenses fail closed.
export function staffLibraryFor<T extends Policy>(p:T,policies:T[]){
  const settings=p.staffLibrary;
  if(!p.tenant?.trim()||!settings||!p.roles.has('read'))return;
  const group=policies.filter(t=>t.tenant===p.tenant&&t.staffLibrary?.group===settings.group);
  const publishers=group.filter(t=>t.staffLibrary?.mode==='manager');
  const owner=publishers[0];
  if(publishers.length!==1||accessFor(owner)!=='manager'||!owner.roles.has('read'))return;
  if(settings.mode==='manager'){
    if(owner.tokenHash!==p.tokenHash||accessFor(p)!=='manager')return;
  }else if(accessFor(p)!=='viewer'||p.roles.has('admin')||p.tokenHash===owner.tokenHash||
    !group.some(t=>t.tokenHash===p.tokenHash&&t.staffLibrary?.mode==='reader')||scope(p)!==scope(owner))return;
  return {owner,mode:settings.mode,group:settings.group};
}
