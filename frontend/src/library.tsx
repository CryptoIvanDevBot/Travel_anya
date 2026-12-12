import {useState} from 'react';
import {Link} from 'react-router-dom';
import {useMutation,useQueryClient} from '@tanstack/react-query';
import {ArrowDownWideNarrow, ArrowRight, CalendarDays, Check, ChevronDown, Compass, Heart, LayoutGrid, List, MapPin, Mountain, Plus, Search, SlidersHorizontal, Wallet, X} from 'lucide-react';
import {Dialog, Empty, ErrorText, Field, Options, PageTitle, Skeleton, StatusChip} from './common';
import {BatchFill} from './batch-fill';
import {actualLabel,api,budgetLabel,countriesFor,fullMonths,initialFilters,json,seasonLabel,statuses,tripDate,useList,useStored,type Destination,type Filters,type User} from './data';

export function FilterControls({filters,set,entries,mode='library'}:{filters:Filters;set:(value:Filters)=>void;entries:Destination[];mode?:'library'|'map'|'calendar'}){
  const [open,setOpen]=useState(false);
  const field=(key:keyof Filters,value:string)=>set({...filters,[key]:value});
  const unique=(items:string[])=>Object.fromEntries([...new Set(items.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru')).map(value=>[value,value]));
  const select=(key:keyof Filters,label:string,values:Record<string,string>)=><Field label={label}><select value={filters[key]} onChange={event=>field(key,event.target.value)}><option value="">Любой</option><Options values={values}/></select></Field>;
  const number=(key:keyof Filters,label:string)=><Field label={label}><input type="number" min="0" aria-label={label} value={filters[key]} onChange={event=>field(key,event.target.value)}/></Field>;
  const active=Object.entries(filters).filter(([key,value])=>!['q','sort'].includes(key)&&value).length;
  return <div className="filter-area">
    <div className="toolbar">
      <label className="searchbox"><Search size={19}/><input type="search" aria-label="Поиск направлений" placeholder="Поиск по стране, городу или описанию" value={filters.q} onChange={event=>field('q',event.target.value)}/>{filters.q&&<button className="bare" onClick={()=>field('q','')} aria-label="Очистить поиск"><X size={15}/></button>}</label>
      <button className={`button ghost filter-button ${open?'selected':''}`} aria-expanded={open} onClick={()=>setOpen(!open)}><SlidersHorizontal size={17}/> Фильтры{active>0&&<b className="count-badge">{active}</b>}</button>
      {mode==='library'&&<label className="sortbox"><ArrowDownWideNarrow size={17}/><select aria-label="Сортировка" value={filters.sort} onChange={event=>field('sort',event.target.value)}><Options values={{created:'Сначала новые',updated:'Недавно изменённые',name:'По названию',budget:'По бюджету',score:'По оценке'}}/></select><ChevronDown size={13}/></label>}
    </div>
    {open&&<div className="filters panel">
      {select('status','Статус',statuses)}
      {mode!=='calendar'&&select('season','Сезон',{winter:'Зима',spring:'Весна',summer:'Лето',autumn:'Осень'})}
      {mode!=='map'&&select('kind','Тип отдыха',unique(entries.flatMap(item=>item.types)))}
      {number('minimum','Бюджет от, ₽/чел.')}{number('maximum','Бюджет до, ₽/чел.')}
      {mode!=='map'&&number('score','Оценка от')}
      {mode==='library'&&<>{select('country','Страна',unique(entries.flatMap(countriesFor)))}{select('month','Месяц',Object.fromEntries(fullMonths.map((value,index)=>[index+1,value])))}{number('days','До скольких дней')}{select('author','Автор',unique(entries.map(item=>item.author)))}<label className="check"><input type="checkbox" checked={filters.favorite==='true'} onChange={event=>field('favorite',event.target.checked?'true':'')}/> Только избранное</label></>}
      <button className="button ghost" onClick={()=>set({...initialFilters,q:filters.q,sort:filters.sort})}>Сбросить фильтры</button>
    </div>}
  </div>;
}

export function FavoriteButton({item}:{item:Destination}){
  const client=useQueryClient();
  const mutation=useMutation({mutationFn:()=>api(`/destinations/${item.id}/favorite`,json('PUT',{value:!item.favorite})),onSuccess:()=>client.invalidateQueries({queryKey:['destinations']})});
  return <><button className={`favorite-button ${item.favorite?'hearted':''}`} disabled={mutation.isPending} aria-pressed={item.favorite} aria-label={item.favorite?'Убрать из избранного':'В избранное'} onClick={()=>mutation.mutate()}><Heart size={19} fill={item.favorite?'currentColor':'none'}/></button>{mutation.isError&&<span className="photo-error" role="alert">{mutation.error.message}</span>}</>;
}

export function CardImage({item,className='',fullSize=false}:{item:Destination;className?:string;fullSize?:boolean}){
  const [failed,setFailed]=useState('');
  const source=(fullSize&&item.photos.find(photo=>photo.thumb===item.image)?.url)||item.image;
  return <div className={`card-image ${className}`}>{source&&failed!==source?<img src={source} alt={item.title} loading={fullSize?'eager':'lazy'} onError={()=>setFailed(source)}/>:<Mountain size={42} strokeWidth={1.2} aria-hidden="true"/>}</div>;
}

export function DestinationCard({item,selected,toggle,trash=false}:{item:Destination;selected:boolean;toggle:()=>void;trash?:boolean}){
  const client=useQueryClient();
  const restore=useMutation({mutationFn:()=>api(`/destinations/${item.id}/restore`,json('POST',{version:item.version})),onSuccess:()=>client.invalidateQueries({queryKey:['destinations']})});
  const visited=item.status==='visited';
  const country=countriesFor(item).join(', ');
  const dates=[item.journal.start,item.journal.end].filter((value):value is string=>Boolean(value)).map(tripDate);
  const title=item.title;
  return <article className="destination-card">
    <div className="card-media">
      {trash?<CardImage item={item}/>:<Link to={`/destinations/${item.id}`} aria-label={title}><CardImage item={item}/></Link>}
      <StatusChip value={item.status}/>{!trash&&!visited&&<FavoriteButton item={item}/>}
    </div>
    <div className="card-body">
      {country&&country!==title&&<div className="card-country"><MapPin size={14}/>{country}</div>}
      <div className="card-name"><h3>{trash?title:<Link to={`/destinations/${item.id}`}>{title}</Link>}</h3></div>
      {item.summary&&<p className="summary">{item.summary}</p>}
      <div className="card-facts">
        {item.days!==null&&<span><Compass size={15}/>{item.days} дн.</span>}
        <span><CalendarDays size={15}/>{visited?dates.join(' — ')||'Даты не указаны':seasonLabel(item)}</span>
      </div>
      <div className="card-bottom"><span><Wallet size={16}/> <b>{visited?`Факт: ${actualLabel(item)}`:budgetLabel(item)}</b></span>{trash?<button className="button ghost small" onClick={()=>restore.mutate()}>Восстановить</button>:<Link className="open-card" to={`/destinations/${item.id}`} aria-label={`Открыть ${title}`}><ArrowRight size={17}/></Link>}</div>
      {!trash&&!visited&&<div className="card-meta"><label className="check"><input aria-label={`Сравнить ${title}`} type="checkbox" checked={selected} onChange={toggle}/> Сравнить</label></div>}
      {item.cover_credit&&item.image===item.cover&&<a className="cover-credit muted" href={item.cover_credit.source} target="_blank" rel="noreferrer">{item.cover_credit.author||'Wikimedia Commons'} · {item.cover_credit.license}</a>}
      <ErrorText error={restore.error}/>
    </div>
  </article>;
}

export const quickFilters=[
  {label:'Все направления',status:'',favorite:'',icon:Compass,color:'green'},
  {label:'Идея',status:'idea',favorite:'',icon:CalendarDays,color:'sand'},
  {label:'Избранное',status:'',favorite:'true',icon:Heart,color:'rose'},
  {label:'Посетили',status:'visited',favorite:'',icon:Check,color:'blue'},
];

export function QuickFilters({filters,set}:{filters:Filters;set:(value:Filters)=>void}){
  return <div className="tabs library-tabs">{quickFilters.map(({label,status,favorite})=>{
    const active=filters.status===status&&filters.favorite===favorite;
    return <button key={label} className={active?'current':''} aria-pressed={active} onClick={()=>set({...filters,status,favorite})}>{label}</button>;
  })}</div>;
}

export function Library({user,selection,toggle,mode='all'}:{user:User;selection:string[];toggle:(id:string)=>void;mode?:'all'|'journal'|'trash'}){
  const [stored,setStored]=useStored<Filters>(`ona-filters-${user.id}`,initialFilters);
  const [temporary,setTemporary]=useState(initialFilters);
  const [view,setView]=useStored<'grid'|'list'>(`ona-view-${user.id}`,'grid');
  const [page,setPage]=useState(1);
  const library=useList();
  const filters=mode==='all'?{...stored,status:stored.status in statuses?stored.status:'',sort:stored.sort==='priority'?'created':stored.sort}:temporary;
  const set=(value:Filters)=>{setPage(1);(mode==='all'?setStored:setTemporary)(value);};
  const fixed=mode==='journal'?{status:'visited'}:mode==='trash'?{trash:'true'}:{};
  const visible=useList({...filters,...fixed});
  const all=library.data??[];
  const data=visible.data??[];
  const stats=quickFilters.map(filter=>({...filter,value:all.filter(item=>(!filter.status||item.status===filter.status)&&(!filter.favorite||item.favorite)).length}));
  const heading={all:'Направления',journal:'Журнал путешествий',trash:'Корзина'}[mode];
  const add=<Link className="button primary" to="/destinations/new"><Plus size={19}/> Добавить направление</Link>;
  return <>
    {mode==='all'?<>
      <div className="library-header"><div><p>Наша библиотека</p><h1>Направления</h1></div><div className="title-actions"><BatchFill items={all}/>{add}</div></div>
      <section className="travel-hero">
        <div className="hero-copy"><span><Compass size={16}/> Привет, {user.name}!</span><h2>Куда поедем дальше?</h2><p>Собирайте места, о которых мечтаете, и планируйте<br className="desktop-break"/> следующее путешествие вместе.</p></div>
        <a className="hero-map" href="#library" aria-label="К списку направлений"><ChevronDown size={17}/></a>
      </section>
      <section className="stats" aria-label="Статистика направлений">{stats.map(({label,value,icon:Icon,color,status,favorite})=><button className="stat" key={label} onClick={()=>set({...initialFilters,status,favorite})}><span className={`stat-icon ${color}`}><Icon size={21}/></span><span><b>{library.isPending?'…':value}</b><small>{label}</small></span></button>)}</section>
    </>:<PageTitle title={heading} description={{journal:'Впечатления и расходы из состоявшихся поездок.',trash:'Восстановите удалённые направления в библиотеку.'}[mode]}/>}
    <section id="library">
      {mode==='all'&&<div className="section-heading"><h2>Наши направления <span>{visible.isPending?'…':data.length}</span></h2><div className="view-switch"><button type="button" className={view==='grid'?'active':''} aria-label="Галерея" aria-pressed={view==='grid'} onClick={()=>setView('grid')}><LayoutGrid size={18}/></button><button type="button" className={view==='list'?'active':''} aria-label="Список" aria-pressed={view==='list'} onClick={()=>setView('list')}><List size={19}/></button></div></div>}
      <FilterControls filters={filters} set={set} entries={all}/>
      {mode==='all'&&<QuickFilters filters={filters} set={set}/>}
      <ErrorText error={visible.error}/>
      {visible.isPending?<Skeleton/>:!data.length&&!visible.isError?<Empty title={mode==='all'&&!all.length?'Куда вы хотите поехать?':'Направлений не найдено'}>{mode==='all'&&!all.length?<><p>Добавьте первое место в вашу общую библиотеку.</p>{add}</>:<p>{mode==='trash'?'В корзине нет удалённых направлений.':'Попробуйте изменить поиск или фильтры.'}</p>}</Empty>:<>
        <div className={`card-grid ${view==='list'?'list-view':''}`}>{data.slice(0,page*12).map(item=><DestinationCard key={item.id} item={item} selected={selection.includes(item.id)} toggle={()=>toggle(item.id)} trash={mode==='trash'}/>)}</div>
        {data.length>page*12&&<button className="button ghost more" onClick={()=>setPage(page+1)}>Показать ещё</button>}
      </>}
    </section>
  </>;
}
