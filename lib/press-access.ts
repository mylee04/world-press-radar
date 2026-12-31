export type PressAccess='viewer'|'editor'|'manager';
type Grant={pressAccess?:PressAccess;roles:Set<'read'|'admin'>};
export function accessFor(p:Grant):PressAccess{
  return p.pressAccess??(p.roles.has('admin')?'manager':'viewer');
}
export function parsePressAccess(value:unknown):PressAccess|undefined{
  if(value===undefined)return;
  return value==='manager'||value==='editor'?value:'viewer';
}
const readOnly=['screen','quality','library.list','library.read','brief.open','brief.plates','analysis.open','risk.open'];
const editing=['create','criteria','auto','run','decision','brief.save','brief.summarize','brief.attach',
  'brief.detach','brief.create','brief.rebuild','risk.review','risk.saveFilter','risk.removeFilter',
  'analysis.create','analysis.decide','analysis.scan'];
const management=['library.post','library.unpost','remove','brief.settings','brief.approve','brief.revise','brief.publish','brief.withdraw',
  'brief.queue','brief.cancel','brief.correction','analysis.remove','analysis.track','analysis.forget'];
export function pressOperation(q:Record<string,unknown>){
  const action=q.action;
  if(typeof action!=='string'||!action||action.includes('.'))return 'invalid';
  const composite=['brief','risk','analysis','library'].includes(action);
  const op=composite && typeof q.op==='string'?action+'.'+q.op:action;
  return readOnly.includes(op)||editing.includes(op)||management.includes(op)?op:'invalid';
}
export function canPerform(access:PressAccess,op:string){
  return readOnly.includes(op) || (access!=='viewer'&&editing.includes(op)) ||
    (access==='manager'&&management.includes(op));
}
export function changesPressData(op:string){return !readOnly.includes(op);}
