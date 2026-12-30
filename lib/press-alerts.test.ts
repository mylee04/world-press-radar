import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupAlerts, notificationText, refreshAlerts } from './press-alerts';
import { scoreRows, type Choice, type Scan, type Screened } from './press-match';

const criteria = {name:'비공개 기관명',keywords:['군포시'],topics:[],alerts:['대피'],exclusions:[]};
const initial = '2026-12-31T01:00:00Z';
const later = '2026-12-31T01:15:00Z';
const scan = (at:string):Scan=>({at,input:1,matched:1,excluded:0,partial:false,feeds:[],model:'local'});
function risk(id:string,choice?:Choice):Screened {
  const [row]=scoreRows(criteria,[{
    url:'https://example.org/'+id,title:'군포시 대피 안내',source:'예시신문',country:'KR',sourceCountry:'KR',
    language:'ko',publicationDatetime:initial,snippet:'',
  }],new Map(),'local',[],initial);
  row.match.tone='부정 가능성';
  if(choice) row.decisions.push({choice,at:initial,reviewer:'검수자',reason:'내부 지정'});
  return row;
}

test('urgent decisions outrank alert phrases, which outrank negative tone',()=>{
  const priority = risk('p','priority');
  const keyword = risk('k');
  const negative = risk('n');
  negative.match.urgent='';
  const groups = groupAlerts([negative,priority,keyword]);
  assert.deepEqual(groups,{urgent:[priority],keyword:[keyword],negative:[negative]});
});

test('resolved, muted and excluded stories are omitted',()=>{
  const excluded = risk('sample');
  excluded.match.kind='exclude';
  const muted = risk('similar');
  muted.match.learned='mute';
  const neutral = risk('neutral');
  neutral.match.tone='판정 유보';
  neutral.match.urgent='';
  const groups = groupAlerts([excluded,muted,neutral,risk('e','exclude'),risk('m','mute'),risk('i','include'),risk('f','follow')]);
  assert.deepEqual(groups,{urgent:[],keyword:[],negative:[]});
});

test('OS notices only count new risks in a subsequent completed scan',()=>{
  const current = {id:'a',scan:scan(initial)};
  const next = {id:'a',scan:scan(later)};
  const first = refreshAlerts(null,current,groupAlerts([risk('1')]));
  assert.equal(first.added,0);
  const edited = refreshAlerts(first.state,current,groupAlerts([risk('1'),risk('2','priority')]));
  assert.equal(edited.added,0);
  const groups = groupAlerts([risk('1'),risk('2','priority'),risk('3')]);
  for(const snapshot of [{...next,running:true},{...next,error:'failed'}]){
    assert.deepEqual(refreshAlerts(edited.state,snapshot,groups),{state:edited.state,added:0});
  }
  const completed = refreshAlerts(edited.state,next,groups);
  assert.equal(completed.added,1);
  assert.deepEqual([...completed.state!.fresh],['https://example.org/3']);
  const poll = refreshAlerts(completed.state,next,groups);
  assert.equal(poll.added,0);
  assert.deepEqual(poll.state,completed.state);
  const updated = refreshAlerts(poll.state,next,groupAlerts([risk('1'),risk('3','exclude')]));
  assert.equal(updated.state!.fresh.size,0);
  assert.equal(refreshAlerts(updated.state,{...next,scan:scan('2026-12-31T01:30:00Z')},groups).added,0);
  assert.equal(refreshAlerts(poll.state,{...next,id:'another'},groups).added,0);
});

test('notice payload has no identifying fields, article data or profile name',()=>{
  const payload = notificationText(2);
  assert.deepEqual(Object.keys(payload),['title','body']);
  assert.match(payload.body,/2건/);
  assert.doesNotMatch(JSON.stringify(payload),/비공개|군포시|대피|예시신문|https?:/);
});
