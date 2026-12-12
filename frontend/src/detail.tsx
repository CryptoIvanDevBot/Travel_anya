import {lazy, Suspense, useState, type FormEvent, type ReactNode} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {Link,useLocation,useNavigate,useParams,useSearchParams} from 'react-router-dom';
import {ArrowDown, ArrowUp, CalendarDays, ChevronDown, Clock3, ExternalLink, ImagePlus, MapPin, Pencil, Send, Star, Trash2, Users, Wallet} from 'lucide-react';
import {Dialog, Empty, ErrorText, Field, PageTitle, Skeleton, StatusChip} from './common';
import {CardImage, FavoriteButton} from './library';
import {actualLabel,api,budgetLabel,cardPlaces,categories,countriesFor,criteria,date,fullMonths,hasBudget,json,linkTypes,months,quality,rub,seasonLabel,tripDate,type Comment,type Destination,type HistoryEvent,type Totals,type User,type Vote} from './data';
import {cardLabels} from './editor';
import {findSpotPhotos} from './fill';

const DetailMap=lazy(()=>import('./world').then(module=>({default:module.DetailMap})));
const actions:Record<string,string>={created:'добавил(а) направление',edited:'изменил(а) карточку',deleted:'переместил(а) в корзину',restored:'восстановил(а) карточку',rated:'поставил(а) оценку',commented:'оставил(а) комментарий',comment_edited:'изменил(а) комментарий',photos:'обновил(а) фотографии',imported:'импортировал(а) направление'};
function Section({title,children}:{title:string;children:ReactNode}){return <section className="panel content-panel"><h2>{title}</h2>{children}</section>;}
const Ext=({url,children}:{url:string;children:ReactNode})=><a href={url} target="_blank" rel="noopener noreferrer">{children}<ExternalLink size={14}/></a>;

export function History({id}:{id?:string}){
  const [offset,setOffset]=useState(0);
  const items=useQuery({queryKey:['history',id,offset],queryFn:()=>api<HistoryEvent[]>(`/history?offset=${offset}${id?`&card=${id}`:''}`)});
  return <>{!id&&<PageTitle title="История изменений" description="Последние действия участников в общем пространстве."/>}
    <ErrorText error={items.error}/>{items.isPending?<Skeleton/>:!items.data?.length?<Empty title="Изменений пока нет"/>:<div className="panel activity">
    {items.data.map(event=><article key={event.id}><Clock3 size={18}/><div><b>{event.author}</b> {actions[event.action]??event.action} {!id&&<Link to={`/destinations/${event.destination}`}>{event.name}</Link>}<time>{date(event.created)}</time>
      {Object.keys(event.changes).length>0&&<details><summary>Изменённые поля</summary>{Object.entries(event.changes).map(([field,value])=><div className="history-change" key={field}><b>{cardLabels[field]??field}</b><pre>{JSON.stringify(value,null,2)}</pre></div>)}</details>}</div></article>)}
    </div>}<div className="paginator">{offset>0&&<button className="button ghost" onClick={()=>setOffset(offset-60)}>Предыдущая</button>}{items.data?.length===60&&<button className="button ghost" onClick={()=>setOffset(offset+60)}>Следующая</button>}</div></>;
}

function Scores({item,user}:{item:Destination;user:User}){
  const saved=item.ratings.find(vote=>vote.user===user.id);
  const [values,setValues]=useState<Vote>(()=>({desire:saved?.desire??5,appeal:saved?.appeal??5,affordability:saved?.affordability??5,logistics:saved?.logistics??5}));
  const client=useQueryClient();
  const mutation=useMutation({mutationFn:()=>api(`/destinations/${item.id}/rating`,json('PUT',values)),onSuccess:()=>client.invalidateQueries({queryKey:['destinations']})});
  return <Section title="Оценки участников">
    {item.score!==null?<div className="score-summary"><Star size={20} fill="currentColor"/><b>{item.score}/10</b><span>{item.ratings.length} голос.</span>{item.mutual&&<span className="status status-priority">Интересно обоим</span>}{(item.difference??0)>=4&&<span className="status status-later">Разница {item.difference} балла и более</span>}</div>:<p className="muted">У направления пока нет оценок.</p>}
    {!!item.ratings.length&&<div className="rating-table">{item.ratings.map(vote=><div key={vote.user}><b>{vote.name}</b>{Object.entries(criteria).map(([key,title])=><span key={key}>{title} <strong>{vote[key as keyof Vote]}</strong></span>)}</div>)}</div>}
    <form className="form-grid" onSubmit={event=>{event.preventDefault();mutation.mutate();}}>
      {Object.entries(criteria).map(([key,title])=><Field key={key} label={title}><select aria-describedby={key==='appeal'?'rating-variety-help':undefined} value={values[key as keyof Vote]} onChange={event=>setValues({...values,[key]:Number(event.target.value)})}>{Array.from({length:10},(_,i)=><option key={i} value={i+1}>{i+1}</option>)}</select></Field>)}
      <p className="muted wide" id="rating-variety-help">Насыщенность поездки — насколько разнообразны места и занятия, которые можно включить в маршрут.</p>
      <ErrorText error={mutation.error}/><button className="button primary" disabled={mutation.isPending}>Сохранить оценку</button>
    </form>
  </Section>;
}

function Overview({item,user}:{item:Destination;user:User}){
  const transport=item.transport;
  const hasTransport=Object.entries(transport).some(([,value])=>Array.isArray(value)?value.length:Boolean(value));
  const country=countriesFor(item)[0]??'';
  const photos=useQuery({queryKey:['spot-photos',item.id,item.version,country],
    queryFn:()=>findSpotPhotos(item.attractions,country),enabled:item.attractions.some(spot=>spot.name&&!spot.photo),staleTime:86400000});
  const spots=item.attractions.map(spot=>!spot.photo&&photos.data&&Object.prototype.hasOwnProperty.call(photos.data,spot.name)?{...spot,...photos.data[spot.name]}:spot);
  return <div className="detail-sections">
    <Section title="О направлении"><p className="long-text">{item.summary||'Описание пока не добавлено.'}</p>
      {item.why&&<><h3>Почему хотим поехать</h3><p className="long-text">{item.why}</p></>}{item.features&&<><h3>Особенности</h3><p className="long-text">{item.features}</p></>}
      <div className="pill-row">{item.types.map((tag,index)=><span className="pill" key={index}>{tag}</span>)}</div>
    </Section>
    <Section title="Когда ехать"><div className="month-grid">{item.seasons.map((entry,index)=><div className={`quality-${entry.quality}`} key={index} aria-label={`${fullMonths[index]}: ${quality[entry.quality]}`} title={`${quality[entry.quality]}${entry.rain?` · Осадки: ${entry.rain}`:''}`}><b>{months[index]}</b><span>{entry.temp!==null?`${entry.temp}°`:'—'}</span><small>{entry.rain}</small></div>)}</div>
      {(item.high_season||item.low_season)&&<p>{item.high_season&&`Высокий сезон · ${item.high_season}`}{item.high_season&&item.low_season&&' / '}{item.low_season&&`Низкий сезон · ${item.low_season}`}</p>}
      <p className="long-text muted">{item.season_notes||'Температура и осадки отражают приблизительные климатические условия.'}</p>
      {!!item.season_sources?.length&&<div className="external-links">{item.season_sources.map((url,index)=><Ext key={url} url={url}>Источник сезонности {index+1}</Ext>)}</div>}
    </Section>
    {cardPlaces(item).some(place=>place.lat!==null)||(cardPlaces(item).length===0&&item.lat!==null)?<Section title="Места на карте"><Suspense fallback={<p>Загружаем карту…</p>}><DetailMap item={item}/></Suspense></Section>:null}
    <Section title="Что посмотреть">{spots.length?<div className="spot-list">{spots.map((spot,index)=><article key={index}>
      {spot.photo&&<figure><img src={spot.photo} alt={spot.name} loading="lazy"/>{spot.photo_credit&&<figcaption><a href={spot.photo_credit.source} target="_blank" rel="noreferrer">{spot.photo_credit.author||'Wikimedia Commons'} · {spot.photo_credit.license}</a></figcaption>}</figure>}
      <div><h3>{spot.name}</h3>{spot.price!==null&&<p className="muted">{rub(spot.price)}</p>}<p className="long-text">{spot.description}</p><div className="external-links">{spot.website&&<Ext url={spot.website}>Сайт</Ext>}{spot.map&&<Ext url={spot.map}>Карта</Ext>}{spot.source&&<Ext url={spot.source}>Источник</Ext>}</div></div></article>)}</div>:<p className="muted">Места пока не добавлены.</p>}
    </Section>
    <Section title="Транспорт и документы">{hasTransport?<dl className="detail-data">
      {Object.entries({route:'Как добраться',airports:'Аэропорты',local:'Транспорт',travel_time:'Время в пути',visa:'Виза',documents:'Документы',checked:'Проверено'}).map(([key,label])=>{const value=transport[key as keyof typeof transport];return typeof value==='string'&&value?<div key={key}><dt>{label}</dt><dd className="long-text">{value}</dd></div>:null;})}
      <div><dt>Аренда авто</dt><dd>{transport.car?'Нужна':'Не указана как необходимая'}</dd></div>
      {transport.verify_visa&&<div><dt>Визы и документы</dt><dd className="message warning">Требуется дополнительная проверка.</dd></div>}
      {!!transport.sources.length&&<div><dt>Источники</dt><dd className="external-links">{transport.sources.map((url,index)=><Ext key={index} url={url}>{url}</Ext>)}</dd></div>}
    </dl>:<p className="muted">Данные о маршруте и документах пока не добавлены.</p>}</Section>
    <details className="panel content-panel collapsible-links"><summary><h2>Полезные ссылки · {item.links.length}</h2><ChevronDown size={18}/></summary>
      {item.links.length?<ul className="resource-list">{item.links.map((link,index)=><li key={index}><Ext url={link.url}>{link.name}</Ext><span className="pill">{linkTypes[link.category]}</span>{link.notes&&<p>{link.notes}</p>}</li>)}</ul>:<p className="muted">Пока нет сохранённых ссылок.</p>}
    </details>
    <Scores key={item.id} item={item} user={user}/>
  </div>;
}

function Amounts({totals,show}:{totals:Totals;show:boolean}){
  if (!show) return <p className="muted">Статьи расходов пока не добавлены.</p>;
  const labels={person_min:'Минимум / чел.',person_max:'Максимум / чел.',person:'Средний бюджет / чел.'};
  return <>{totals.missing.length>0&&<p className="message warning">Не указаны курсы {totals.missing.join(', ')}. Итоги включают только доступные суммы.</p>}
    {totals.missing_days&&<p className="message warning">Укажите длительность, чтобы пересчитать оценки за поездку.</p>}
    <div className="amounts">{Object.entries(labels).map(([key,label])=><div key={key}><span>{label}</span><b>{rub(totals[key as keyof typeof labels])}</b></div>)}</div>
    <div className="budget-bars">{Object.entries(totals.person_categories).map(([key,value])=><div key={key}><span>{categories[key as keyof typeof categories]}</span><meter min={0} max={Number(totals.person)||1} value={Number(value)} aria-label={categories[key as keyof typeof categories]}/><b>{rub(value)}</b></div>)}</div>
  </>;
}

function BudgetView({item}:{item:Destination}){
  const expenses=item.budget.filter(entry=>!entry.actual);
  return <Section title="Планируемый бюджет"><Amounts totals={item.totals} show={hasBudget(item)}/>
    <div className="expense-list">{expenses.map((entry,index)=><article key={index}><div><b>{categories[entry.category]}</b><strong>{entry.minimum===entry.maximum?entry.minimum:`${entry.minimum}–${entry.maximum}`} {entry.currency}</strong></div><p>На человека за поездку{entry.checked&&` · Цена на ${entry.checked}`}</p>{entry.notes&&<p>{entry.notes}</p>}{entry.source&&<Ext url={entry.source}>Источник цены</Ext>}</article>)}</div>
    <Link className="button ghost" to={`/destinations/${item.id}/edit`}><Pencil size={16}/> Изменить бюджет</Link>
  </Section>;
}
function JournalView({item}:{item:Destination}){
  const journal=item.journal;
  const dates=[journal.start,journal.end].filter((value):value is string=>Boolean(value)).map(tripDate);
  return <Section title="Журнал поездки"><dl className="detail-data">
    <div><dt>Даты</dt><dd>{dates.join(' — ')||'Не указаны'}</dd></div>
    {journal.return_again&&<div><dt>Вернулись бы?</dt><dd>Да</dd></div>}
    {journal.impressions&&<div><dt>Впечатления</dt><dd className="long-text">{journal.impressions}</dd></div>}
    <div><dt>Фактические расходы за всю поездку</dt><dd>{actualLabel(item)}</dd></div>
    </dl><Link className="button ghost" to={`/destinations/${item.id}/edit`}>Редактировать журнал</Link></Section>;
}

function Comments({item,user}:{item:Destination;user:User}){
  const [text,setText]=useState('');
  const [editing,setEditing]=useState<string|null>(null);
  const [offset,setOffset]=useState(0);
  const client=useQueryClient();
  const path=`/destinations/${item.id}/comments`;
  const comments=useQuery({queryKey:['comments',item.id,offset],queryFn:()=>api<Comment[]>(`${path}?offset=${offset}`)});
  const mutation=useMutation({mutationFn:()=>api(editing?`${path}/${editing}`:path,json(editing?'PUT':'POST',{text})),onSuccess:()=>{setText('');setEditing(null);void client.invalidateQueries({queryKey:['comments',item.id]});}});
  return <Section title="Обсуждение">
    <form className="comment-box" onSubmit={event=>{event.preventDefault();mutation.mutate();}}><Field label={editing?'Редактировать комментарий':'Ваш комментарий'}><textarea rows={3} value={text} onChange={event=>setText(event.target.value)} maxLength={4000} placeholder="Что думаете об этой поездке?"/></Field><div><button className="button primary" disabled={mutation.isPending||!text.trim()}><Send size={17}/>{editing?'Сохранить':'Отправить'}</button>{editing&&<button type="button" className="button ghost" onClick={()=>{setEditing(null);setText('');}}>Отмена</button>}</div></form>
    <ErrorText error={comments.error??mutation.error}/>
    <div className="comment-list">{comments.data?.map(comment=><article key={comment.id}><header><b>{comment.author}</b><time>{date(comment.created)}{comment.updated!==comment.created?' · изменено':''}</time>{comment.author_id===user.id&&<button className="icon-btn" aria-label="Редактировать комментарий" onClick={()=>{setText(comment.text);setEditing(comment.id);}}><Pencil size={16}/></button>}</header><p className="long-text">{comment.text}</p></article>)}</div>
    <div className="paginator">{offset>0&&<button className="button ghost" onClick={()=>setOffset(offset-100)}>Предыдущая</button>}{comments.data?.length===100&&<button className="button ghost" onClick={()=>setOffset(offset+100)}>Следующая</button>}</div>
  </Section>;
}

function Photos({item}:{item:Destination}){
  const [url,setUrl]=useState('');
  const [caption,setCaption]=useState('');
  const [zoom,setZoom]=useState<{url:string;caption:string}>();
  const [remove,setRemove]=useState<string>();
  const [uploadError,setUploadError]=useState('');
  const client=useQueryClient();
  const path=`/destinations/${item.id}/photos`;
  const mutation=useMutation({mutationFn:({target='',options}:{target?:string;options:RequestInit})=>api(path+target,options),onSuccess:()=>client.invalidateQueries({queryKey:['destinations']})});
  const link=async(event:FormEvent)=>{event.preventDefault();try{await mutation.mutateAsync({target:'/link',options:json('POST',{url,caption})});setUrl('');setCaption('');}catch{/* displayed below */}};
  const upload=(files:File[])=>{
    if (!files.length) return;
    if (files.length>8||files.reduce((total,file)=>total+file.size,0)>47*1024*1024){setUploadError('Выберите до 8 файлов общим размером до 47 МБ.');return;}
    setUploadError('');
    const form=new FormData();files.forEach(file=>form.append('files',file));
    mutation.mutate({options:{method:'POST',body:form}});
  };
  const reorder=(index:number,target:number,useAsCover=false)=>{
    const ids=item.photos.map(photo=>photo.id);const [selected]=ids.splice(index,1);ids.splice(target,0,selected);
    mutation.mutate({target:'/order',options:json('PUT',{ids,use_as_cover:useAsCover})});
  };
  return <Section title="Фотогалерея">
    <label className={`button primary upload-button ${mutation.isPending?'disabled':''}`}><ImagePlus size={19}/> Загрузить фотографии<input type="file" aria-label="Загрузить фотографии" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple disabled={mutation.isPending} onChange={event=>{upload(Array.from(event.target.files??[]));event.target.value='';}}/></label>
    <form className="inline-form" onSubmit={event=>void link(event)}><Field label="Ссылка на фотографию"><input type="url" required value={url} onChange={event=>setUrl(event.target.value)} placeholder="https://…"/></Field><Field label="Подпись"><input value={caption} maxLength={200} onChange={event=>setCaption(event.target.value)}/></Field><button className="button ghost" disabled={mutation.isPending}>Добавить ссылку</button></form>
    <ErrorText error={mutation.error??uploadError}/>
    {item.cover&&item.image===item.cover&&<button className="bare cover-preview" onClick={()=>setZoom({url:item.cover,caption:item.title})}><img src={item.cover} alt={item.title}/><span>Текущая обложка</span></button>}
    <div className="photo-grid">{item.photos.map((photo,index)=><article key={photo.id}><button className="bare photo-open" aria-label={`Увеличить фотографию ${index+1}`} onClick={()=>setZoom(photo)}><img src={photo.thumb} alt={photo.caption||`Фото ${index+1}`} loading="lazy"/></button>
      {photo.caption&&<p>{photo.caption}</p>}<div className="photo-controls">{index===0&&item.image===photo.thumb?<span className="pill">Обложка</span>:<button className="button ghost small" disabled={mutation.isPending} onClick={()=>reorder(index,0,true)}>На обложку</button>}
      <button className="icon-btn" aria-label="Фото выше" disabled={index===0||mutation.isPending} onClick={()=>reorder(index,index-1)}><ArrowUp size={16}/></button>
      <button className="icon-btn" aria-label="Фото ниже" disabled={index===item.photos.length-1||mutation.isPending} onClick={()=>reorder(index,index+1)}><ArrowDown size={16}/></button>
      <button className="icon-btn danger" aria-label="Удалить фотографию" disabled={mutation.isPending} onClick={()=>setRemove(photo.id)}><Trash2 size={16}/></button></div>
    </article>)}</div>
    {zoom&&<Dialog title={zoom.caption||item.title} close={()=>setZoom(undefined)}><img className="zoom-image" src={zoom.url} alt={zoom.caption||item.title}/></Dialog>}
    {remove&&<Dialog title="Удалить фотографию?" close={()=>setRemove(undefined)}><button type="button" className="button danger" disabled={mutation.isPending} onClick={()=>mutation.mutate({target:`/${remove}`,options:{method:'DELETE'}},{onSuccess:()=>setRemove(undefined)})}>Удалить</button><ErrorText error={mutation.error}/></Dialog>}
  </Section>;
}

export default function Detail({user}:{user:User}){
  const {id}=useParams();
  const [params,setParams]=useSearchParams();
  const [confirm,setConfirm]=useState(false);
  const client=useQueryClient();
  const navigate=useNavigate();
  const location=useLocation();
  const result=useQuery({queryKey:['destinations',id],queryFn:()=>api<Destination>(`/destinations/${id}`)});
  const item=result.data;
  const mutation=useMutation({mutationFn:()=>api(`/destinations/${id}`,json('DELETE',{version:item?.version})),onSuccess:async()=>{await client.invalidateQueries({queryKey:['destinations']});navigate('/trash');}});
  if(result.isPending) return <Skeleton/>;
  if(!item) return <><PageTitle title="Карточка недоступна" back="/"/><ErrorText error={result.error}/></>;
  const tabs={overview:'Обзор',budget:'Бюджет',photos:'Фото',comments:'Комментарии',journal:'Журнал',history:'История'};
  const tab=params.get('tab') as keyof typeof tabs|null;
  const current=tab&&tab in tabs?tab:'overview';
  return <>
    <PageTitle title={item.title} description={countriesFor(item).filter(place=>place!==item.title).join(', ')} back="/" action={<div className="title-actions"><Link className="button primary" to={`/destinations/${id}/edit`}><Pencil size={17}/> Редактировать</Link><button className="button ghost danger" aria-label="Переместить в корзину" onClick={()=>setConfirm(true)}><Trash2 size={17}/></button></div>}/>
    <ErrorText error={result.error}/>{location.state?.notice&&<p className="message success" role="status">{location.state.notice}</p>}
    <div className="detail-hero"><CardImage item={item} fullSize/><StatusChip value={item.status}/><FavoriteButton item={item}/></div>
    <div className="detail-facts"><span><CalendarDays size={18}/>{seasonLabel(item)}</span><span><Users size={18}/>{item.people} чел.{item.days!==null&&` · ${item.days} дн.`}</span><span><Wallet size={18}/>{budgetLabel(item)}</span><span><MapPin size={18}/>{item.departure}</span></div>
    {item.cover_credit&&item.image===item.cover&&<p className="muted detail-credit"><Ext url={item.cover_credit.source}>{item.cover_credit.author||'Wikimedia Commons'}</Ext>{item.cover_credit.license_url?<Ext url={item.cover_credit.license_url}>{item.cover_credit.license}</Ext>:item.cover_credit.license}</p>}
    <p className="muted detail-credit">{item.author} · создано {date(item.created)} · изменено {date(item.updated)}</p>
    <div className="tabs detail-tabs">{Object.entries(tabs).map(([value,label])=><button key={value} className={current===value?'current':''} aria-pressed={current===value} onClick={()=>setParams({tab:value})}>{label}</button>)}</div>
    {current==='overview'&&<Overview item={item} user={user}/>}
    {current==='budget'&&<BudgetView item={item}/>}
    {current==='photos'&&<Photos item={item}/>}
    {current==='comments'&&<Comments item={item} user={user}/>}
    {current==='journal'&&<JournalView item={item}/>}
    {current==='history'&&<History id={item.id}/>}
    {confirm&&<Dialog title="Переместить направление в корзину?" close={()=>setConfirm(false)}><p>«{item.title}» можно будет восстановить из корзины.</p><div className="title-actions"><button className="button ghost" onClick={()=>setConfirm(false)}>Отмена</button><button className="button danger" disabled={mutation.isPending} onClick={()=>mutation.mutate()}>В корзину</button></div><ErrorText error={mutation.error}/></Dialog>}
  </>;
}
