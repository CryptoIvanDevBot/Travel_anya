import {useState} from 'react';
import {Link} from 'react-router-dom';
import {useMutation,useQueryClient} from '@tanstack/react-query';
import {ArrowDownWideNarrow, ArrowRight, CalendarDays, Check, ChevronDown, Compass, Heart, LayoutGrid, List, MapPin, Mountain, Plus, Search, SlidersHorizontal, Star, Wallet, X} from 'lucide-react';
import {Dialog, Empty, ErrorText, Field, Options, PageTitle, Skeleton, StatusChip} from './common';
import {api,budgetLabel,fullMonths,initialFilters,json,months,queryString,seasonLabel,statuses,useList,useStored,type Destination,type Filters,type User} from './data';

export function FilterControls({filters,set,entries,mode='library'}:{filters:Filters;set:(value:Filters)=>void;entries:Destination[];mode?:'library'|'map'|'calendar'}){
  const [open,setOpen]=useState(false);
  const field=(key:keyof Filters,value:string)=>set({...filters,[key]:value});
  const unique=(items:string[])=>Object.fromEntries([...new Set(items.filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ru')).map(value=>[value,value]));
  const select=(key:keyof Filters,label:string,values:Record<string,string>)=><Field label={label}><select value={filters[key]} onChange={event=>field(key,event.target.value)}><option value="">Любой</option><Options values={values}/></select></Field>;
  const number=(key:keyof Filters,label:string)=><Field label={label}><input type="number" min="0" aria-label={label} value={filters[key]} onChange={event=>field(key,event.target.value)}/></Field>;
  const active=Object.entries(filters).filter(([key,value])=>!['q','sort'].includes(key)&&value).length;
  return <div className="filter-area">
    <div className="toolbar">
      <label className="searchbox"><Search size={19}/><input type="search" aria-label="Поиск направлений" placeholder="Поиск по названию, стране или тегу" value={filters.q} onChange={event=>field('q',event.target.value)}/>{filters.q&&<button className="bare" onClick={()=>field('q','')} aria-label="Очистить поиск"><X size={15}/></button>}</label>
      <button className={`button ghost filter-button ${open?'selected':''}`} aria-expanded={open} onClick={()=>setOpen(!open)}><SlidersHorizontal size={17}/> Фильтры{active>0&&<b className="count-badge">{active}</b>}</button>
      {mode==='library'&&<label className="sortbox"><ArrowDownWideNarrow size={17}/><select aria-label="Сортировка" value={filters.sort} onChange={event=>field('sort',event.target.value)}><Options values={{created:'Сначала новые',updated:'Недавно изменённые',name:'По названию',budget:'По бюджету',score:'По оценке',priority:'По приоритету'}}/></select><ChevronDown size={13}/></label>}
    </div>
    {open&&<div className="filters panel">
      {select('status','Статус',statuses)}
      {mode!=='calendar'&&select('season','Сезон',{winter:'Зима',spring:'Весна',summer:'Лето',autumn:'Осень'})}
      {mode!=='map'&&select('kind','Тип отдыха',unique(entries.flatMap(item=>item.types)))}
      {number('minimum','Бюджет от, ₽')}{number('maximum','Бюджет до, ₽')}
      {mode!=='map'&&number('score','Оценка от')}
      {mode==='library'&&<>{select('country','Страна',unique(entries.map(item=>item.country)))}{select('month','Месяц',Object.fromEntries(fullMonths.map((value,index)=>[index+1,value])))}{number('days','До скольких дней')}{select('author','Автор',unique(entries.map(item=>item.author)))}{select('tag','Тег',unique(entries.flatMap(item=>item.tags)))}<label className="check"><input type="checkbox" checked={filters.favorite==='true'} onChange={event=>field('favorite',event.target.checked?'true':'')}/> Только избранное</label></>}
      <button className="button ghost" onClick={()=>set({...initialFilters,q:filters.q,sort:filters.sort})}>Сбросить фильтры</button>
    </div>}
  </div>;
}

export function FavoriteButton({item}:{item:Destination}){
  const client=useQueryClient();
  const mutation=useMutation({mutationFn:()=>api(`/destinations/${item.id}/favorite`,json('PUT',{value:!item.favorite})),onSuccess:()=>client.invalidateQueries({queryKey:['destinations']})});
  return <><button className={`favorite-button ${item.favorite?'hearted':''}`} disabled={mutation.isPending} aria-pressed={item.favorite} aria-label={item.favorite?'Убрать из избранного':'В избранное'} onClick={()=>mutation.mutate()}><Heart size={19} fill={item.favorite?'currentColor':'none'}/></button>{mutation.isError&&<span className="photo-error" role="alert">{mutation.error.message}</span>}</>;
}

export function CardImage({item,className=''}:{item:Destination;className?:string}){
  const [failed,setFailed]=useState('');
  return <div className={`card-image ${className}`}>{item.image&&failed!==item.image?<img src={item.image} alt={item.name} loading="lazy" onError={()=>setFailed(item.image)}/>:<Mountain size={42} strokeWidth={1.2} aria-hidden="true"/>}</div>;
}

export function DestinationCard({item,selected,toggle,trash=false}:{item:Destination;selected:boolean;toggle:()=>void;trash?:boolean}){
  const client=useQueryClient();
  const restore=useMutation({mutationFn:()=>api(`/destinations/${item.id}/restore`,json('POST',{version:item.version})),onSuccess:()=>client.invalidateQueries({queryKey:['destinations']})});
  return <article className="destination-card">
    <div className="card-media">
      {trash?<CardImage item={item}/>:<Link to={`/destinations/${item.id}`} aria-label={item.name}><CardImage item={item}/></Link>}
      <StatusChip value={item.status}/>{!trash&&<FavoriteButton item={item}/>}
    </div>
    <div className="card-body">
      <div className="card-country"><MapPin size={14}/>{item.country||'Страна не указана'}</div>
      <div className="card-name"><h3>{trash?item.name:<Link to={`/destinations/${item.id}`}>{item.name}</Link>}</h3>{item.score!==null&&<span className="rating"><Star size={15} fill="currentColor"/>{item.score} <small>({item.ratings.length})</small></span>}</div>
      <p className="summary">{item.summary||'Добавьте описание поездки'}</p>
      <div className="card-facts"><span><CalendarDays size={15}/>{seasonLabel(item)}</span><span><Compass size={15}/>{item.days} дн.</span>{item.types[0]&&<span><Mountain size={15}/>{item.types[0]}</span>}</div>
      <div className="card-bottom"><span><Wallet size={16}/> <b>{budgetLabel(item)}</b></span>{trash?<button className="button ghost small" onClick={()=>restore.mutate()}>Восстановить</button>:<Link className="open-card" to={`/destinations/${item.id}`} aria-label={`Открыть ${item.name}`}><ArrowRight size={17}/></Link>}</div>
      <div className="card-meta"><span>{item.author}{item.priority>0?` · Приоритет ${item.priority}/3`:''}</span>{!trash&&<label className="check"><input aria-label={`Сравнить ${item.name}`} type="checkbox" checked={selected} onChange={toggle}/> Сравнить</label>}</div>
      <ErrorText error={restore.error}/>
    </div>
  </article>;
}

const tabs:Record<string,string>={'':'Все направления',priority:'В приоритете',planning:'Планируем',visited:'Посетили'};

export function Library({user,selection,toggle,mode='all'}:{user:User;selection:string[];toggle:(id:string)=>void;mode?:'all'|'favorites'|'journal'|'trash'}){
  const [stored,setStored]=useStored<Filters>(`ona-filters-${user.id}`,initialFilters);
  const [temporary,setTemporary]=useState(initialFilters);
  const [view,setView]=useStored<'grid'|'list'>(`ona-view-${user.id}`,'grid');
  const [page,setPage]=useState(1);
  const library=useList();
  const filters=mode==='all'?stored:temporary;
  const set=(value:Filters)=>{setPage(1);(mode==='all'?setStored:setTemporary)(value);};
  const fixed=mode==='favorites'?{favorite:'true'}:mode==='journal'?{status:'visited'}:mode==='trash'?{trash:'true'}:{};
  const visible=useList({...filters,...fixed});
  const all=library.data??[];
  const data=visible.data??[];
  const stats=[{label:'Все направления',value:all.length,icon:Compass,color:'green',status:''},{label:'В приоритете',value:all.filter(d=>d.status==='priority').length,icon:Star,color:'sand',status:'priority'},{label:'В планах',value:all.filter(d=>['planning','booked'].includes(d.status)).length,icon:CalendarDays,color:'rose',status:'planning'},{label:'Посетили',value:all.filter(d=>d.status==='visited').length,icon:Check,color:'blue',status:'visited'}];
  const heading={all:'Направления',favorites:'Избранное',journal:'Журнал путешествий',trash:'Корзина'}[mode];
  const add=<Link className="button primary" to="/destinations/new"><Plus size={19}/> Добавить направление</Link>;
  return <>
    {mode==='all'?<>
      <div className="library-header"><div><p>Наша библиотека</p><h1>Направления</h1></div>{add}</div>
      <section className="travel-hero">
        <div className="hero-copy"><span><Compass size={16}/> Привет, {user.name}!</span><h2>Куда поедем дальше?</h2><p>Собирайте места, о которых мечтаете, и планируйте<br className="desktop-break"/> следующее путешествие вместе.</p></div>
        <a className="hero-map" href="#library" aria-label="К списку направлений"><ChevronDown size={17}/></a>
      </section>
      <section className="stats" aria-label="Статистика направлений">{stats.map(({label,value,icon:Icon,color,status})=><button className="stat" key={label} onClick={()=>set({...initialFilters,status})}><span className={`stat-icon ${color}`}><Icon size={21}/></span><span><b>{library.isPending?'…':value}</b><small>{label}</small></span></button>)}</section>
    </>:<PageTitle title={heading} description={{favorites:'Места, к которым хочется вернуться при выборе поездки.',journal:'Впечатления и расходы из состоявшихся поездок.',trash:'Восстановите удалённые направления в библиотеку.'}[mode]}/>}
    <section id="library">
      {mode==='all'&&<div className="section-heading"><h2>Наши направления <span>{visible.isPending?'…':data.length}</span></h2><div className="view-switch"><button type="button" className={view==='grid'?'active':''} aria-label="Галерея" aria-pressed={view==='grid'} onClick={()=>setView('grid')}><LayoutGrid size={18}/></button><button type="button" className={view==='list'?'active':''} aria-label="Список" aria-pressed={view==='list'} onClick={()=>setView('list')}><List size={19}/></button></div></div>}
      <FilterControls filters={filters} set={set} entries={all}/>
      {mode==='all'&&<div className="tabs library-tabs">{Object.entries(tabs).map(([key,title])=><button key={key} className={filters.status===key?'current':''} aria-pressed={filters.status===key} onClick={()=>set({...filters,status:key})}>{title}</button>)}</div>}
      <ErrorText error={visible.error}/>
      {visible.isPending?<Skeleton/>:!data.length&&!visible.isError?<Empty title={mode==='all'&&!all.length?'Куда вы хотите поехать?':'Направлений не найдено'}>{mode==='all'&&!all.length?<><p>Добавьте первое место в вашу общую библиотеку.</p>{add}</>:<p>{mode==='trash'?'В корзине нет удалённых направлений.':'Попробуйте изменить поиск или фильтры.'}</p>}</Empty>:<>
        <div className={`card-grid ${view==='list'?'list-view':''}`}>{data.slice(0,page*12).map(item=><DestinationCard key={item.id} item={item} selected={selection.includes(item.id)} toggle={()=>toggle(item.id)} trash={mode==='trash'}/>)}</div>
        {data.length>page*12&&<button className="button ghost more" onClick={()=>setPage(page+1)}>Показать ещё</button>}
      </>}
    </section>
  </>;
}
