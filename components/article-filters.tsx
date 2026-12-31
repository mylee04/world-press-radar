'use client';

import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { filterArticles, type ArticleField, type Selections } from '@/lib/article-filters';
import { normalize } from '@/lib/foreign-monitor';
import { Icon } from './work-ui';

type Settings = {
  before?: ReactNode;
  after?: ReactNode;
  extraActive?: boolean;
  onReset?: () => void;
  onChange?: () => void;
  count?: number;
};

export function useArticleFilters<T>(base:T[], fields:ArticleField<T>[], available = base, countIf?:(row:T)=>boolean) {
  const [choices,setChoices] = useState<Selections>({});
  const [generation,setGeneration] = useState(0);
  const {rows,groups} = useMemo(
    () => filterArticles(base, fields, choices, available, countIf),
    [base, fields, choices, available, countIf],
  );
  function clear() {
    setChoices({});
    setGeneration(v=>v+1);
  }
  function controls(settings: Settings = {}) {
    return <ArticleFilters key={generation} groups={groups} count={rows.length} {...settings}
      update={(id,keys) => setChoices(prev => ({...prev, [id]:keys}))} clear={clear}/>;
  }
  return {rows, controls, clear};
}

type Props = Settings & {
  groups: ReturnType<typeof filterArticles>['groups'];
  update: (id:string, keys:string[]) => void;
  clear: () => void;
};

function ArticleFilters({groups,count,update,clear,before,after,extraActive,onReset,onChange}:Props) {
  const [open,setOpen] = useState('');
  const [text,setText] = useState('');
  const [expanded,setExpanded] = useState(false);
  const panel = useId();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const group = groups.find(g => g.id === open);
  const query = normalize(text);
  const shown = group?.options.filter(o => normalize(o.label+' '+o.key).includes(query)) || [];
  const tags = groups.flatMap(g => g.options.filter(o => g.selected.has(o.key)).map(o => ({g,o})));
  const active = !!tags.length || extraActive;
  const allShown = shown.length > 0 && shown.every(o => group?.selected.has(o.key));
  const setValues = (id:string, keys:Set<string>) => {
    update(id,[...keys]);
    onChange?.();
  };
  const toggle = (g:Props['groups'][number], key:string) => {
    const next = new Set(g.selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setValues(g.id,next);
  };
  function close() {
    setOpen('');
    setText('');
    trigger.current?.focus({preventScroll:true});
  }
  return <div className="af" onKeyDown={event=>{
    if (group && event.key==='Escape' && !event.nativeEvent.isComposing) {event.preventDefault();close();}
  }}>
    <div className="af-bar">
      <div className="af-fields" onToggle={event=>{
        if (event.target instanceof HTMLDetailsElement && event.target.open) setOpen('');
      }}>
        {before}
        {groups.map(g => <button type="button" key={g.id} className="af-field" aria-expanded={open===g.id}
          aria-controls={open===g.id?panel:undefined} data-active={!!g.selected.size} aria-label={g.label+(g.selected.size ? ' '+g.selected.size+'개 선택' : '')}
          disabled={!g.options.length} onClick={event=>{
            const period = event.currentTarget.parentElement?.querySelector('details[open]');
            period?.removeAttribute('open');
            trigger.current=event.currentTarget;
            setText('');
            setOpen(open===g.id?'':g.id);
          }}>
          {g.label}{!!g.selected.size && <b>{g.selected.size}</b>}<Icon name="down" size={16}/>
        </button>)}
      </div>
      {after}
    </div>
    {group&&<section className="af-panel" id={panel} aria-label={group.label+' 복수 선택'}>
      <div className="af-header">
        <strong>{group.label} 선택</strong>
        <span>여러 개 선택 가능</span>
        <button type="button" className="af-close" onClick={close}>닫기<Icon name="exclude" size={17}/></button>
      </div>
      {group.hint&&<p className="af-hint">{group.hint}</p>}
      <div className="af-tools">
        {(group.options.length>6 || group.id==='source' || text)&&<label className="af-search">
          <Icon name="search" size={17}/>
          <input type="search" aria-label={group.label+' 검색'} placeholder={group.label+' 검색'} value={text}
            onChange={event=>setText(event.target.value)}/>
        </label>}
        <button type="button" disabled={!shown.length} onClick={()=>{
          const next = new Set(group.selected);
          for (const o of shown) {
            if(allShown) next.delete(o.key);
            else next.add(o.key);
          }
          setValues(group.id,next);
        }}>{query?'검색 결과':'전체'} {allShown?'해제':'선택'}</button>
        {!!group.selected.size&&<button type="button" onClick={()=>setValues(group.id,new Set())}>{group.label} 초기화</button>}
      </div>
      <div className="af-options" key={group.id+':'+query}>
        {shown.map(o=><label key={o.key}>
          <input type="checkbox" aria-label={o.label} checked={group.selected.has(o.key)} onChange={()=>toggle(group,o.key)}/>
          <span dir="auto">{o.label}</span><small>{o.count}건</small>
        </label>)}
        {!shown.length&&<p className="af-hint">검색 결과가 없습니다.</p>}
      </div>
    </section>}
    {active&&<div className="af-selected">
      <strong role="status">필터 결과 <b>{count}건</b></strong>
      {(expanded?tags:tags.slice(0,5)).map(({g,o})=><button type="button" className="af-tag" key={g.id+':'+o.key}
        aria-label={g.label+' '+o.label+' 해제'} onClick={()=>toggle(g,o.key)}>
        <span dir="auto">{o.label}</span><Icon name="exclude" size={15}/>
      </button>)}
      {tags.length>5&&<button type="button" className="af-more" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
        {expanded?'접기':'+'+(tags.length-5)+'개 더 보기'}
      </button>}
      <button type="button" className="af-reset" onClick={()=>{
        clear();onReset?.();onChange?.();
      }}><Icon name="undo" size={16}/>선택 해제</button>
    </div>}
  </div>;
}
