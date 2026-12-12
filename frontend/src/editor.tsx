import {lazy, Suspense, useState, type FormEvent, type ReactNode} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {Link,useNavigate,useParams} from 'react-router-dom';
import {ArrowDown, ArrowUp, ChevronDown, MapPin, Plus, Save, Sparkles, Trash2} from 'lucide-react';
import {Dialog, ErrorText, Field, Options, PageTitle, Skeleton} from './common';
import {ApiError,api,blankCard,categories,editCard,cardPlaces,fullMonths,json,linkTypes,quality,rub,statuses,type Budget,type Card,type Destination,type Credit,type Journal,type Place,type Resource,type Season,type Settings,type Spot,type Transport} from './data';
import {Geography,placeKey} from './places';
const PlaceMap=lazy(()=>import('./world').then(module=>({default:module.PlaceMap})));

export const cardLabels:Record<string,string> = {
  name:'Прежнее название',countries:'Страны',cities:'Города',summary:'Краткое описание',
  description:'Подробное описание',why:'Почему хотим поехать',features:'Особенности и советы',tags:'Теги',types:'Типы отдыха',
  days:'Продолжительность',people:'Путешественники',departure:'Город отправления',status:'Статус',priority:'Приоритет',
  cover:'Обложка',seasons:'Календарь на 12 месяцев',weather:'Комментарий о погоде',season_notes:'Сезонные особенности',
  high_season:'Высокий сезон',low_season:'Низкий сезон',attractions:'Достопримечательности',links:'Полезные ссылки',
  transport:'Транспорт и документы',journal:'Журнал поездки',budget:'Бюджет',rating:'Оценка',text:'Текст комментария',
};

function Text({label,value,onChange,area=false,type='text',required=false}:{label:string;value:string;onChange:(value:string)=>void;area?:boolean;type?:string;required?:boolean}){
  return <Field label={label} wide={area}>{area?<textarea value={value} onChange={event=>onChange(event.target.value)} rows={3}/>:<input required={required} type={type} step={type==='number'?'0.01':undefined} min={type==='number'?0:undefined} value={value} onChange={event=>onChange(event.target.value)}/>}</Field>;
}
function NumberInput({label,value,change,min,max,step='1'}:{label:string;value:number|null;change:(value:number|null)=>void;min:number;max:number;step?:string}){
  return <Field label={label}><input type="number" step={step} min={min} max={max} value={value??''} onChange={event=>change(event.target.value===''?null:Number(event.target.value))}/></Field>;
}
function Select({label,values,value,change,disabled=false}:{label:string;values:Record<string,string>;value:string;change:(value:string)=>void;disabled?:boolean}){
  return <Field label={label}><select value={value} disabled={disabled} onChange={event=>change(event.target.value)}><Options values={values}/></select></Field>;
}
function Toggle({label,checked,change}:{label:string;checked:boolean;change:(value:boolean)=>void}){
  return <label className="check"><input type="checkbox" checked={checked} onChange={event=>change(event.target.checked)}/>{label}</label>;
}
function Section({title,children,open=false}:{title:string;children:ReactNode;open?:boolean}){
  return <details className="panel edit-section" open={open || undefined}><summary>{title}<ChevronDown size={18}/></summary><div>{children}</div></details>;
}
function split(value:string,separator=','){return value.split(separator).map(text=>text.trim()).filter(Boolean);}
function Delimited({label,values,change,separator=','}:{label:string;values:string[];change:(value:string[])=>void;separator?:string}){
  const [draft,setDraft]=useState<string|null>(null);
  return <Field label={label} wide={separator==='\n'}>{separator==='\n'
    ?<textarea value={draft??values.join(separator)} onChange={event=>{setDraft(event.target.value);change(split(event.target.value,separator));}} onBlur={()=>setDraft(null)} />
    :<input value={draft??values.join(', ')} onChange={event=>{setDraft(event.target.value);change(split(event.target.value));}} onBlur={()=>setDraft(null)}/>}</Field>;
}
const blankBudget:Budget={category:'other',minimum:'0',maximum:'0',currency:'RUB',unit:'person',notes:'',source:'',checked:null,actual:false};
const blankSpot:Spot={name:'',description:'',photo:'',lat:null,lon:null,price:null,website:'',map:'',priority:'normal',visited:false,notes:''};
const blankResource:Resource={name:'',url:'',category:'other',notes:''};
const budgetBasis=(entry:Budget)=>entry.estimate_source_days?`за ${entry.estimate_source_days} дн. из источника`:`за ${entry.estimate_period==='night'?'ночь':'день'}`;
const withoutRate={daily_minimum:null,daily_maximum:null,estimate_source_days:null};

function requestCover(place:Place,countryOnly:boolean){
  return api<{cover:string;cover_credit:Credit}>(`/places/cover?country_only=${countryOnly}`,json('POST',place));
}

function requestClimate(place:Place){
  return api<{seasons:Season[];period:string}>('/places/climate',json('POST',place));
}

function Collection<T>({items,change,blank,label,render,ordered=false}:{items:T[];change:(items:T[])=>void;blank:T;label:string;render:(item:T,change:(item:T)=>void)=>ReactNode;ordered?:boolean}){
  const move=(index:number,delta:number)=>{
    const next=[...items];[next[index],next[index+delta]]=[next[index+delta],next[index]];change(next);
  };
  return <div className="collection">{items.map((item,index)=><div className="collection-item" key={index}><div className="collection-tools"><b>{label} {index+1}</b><div>{ordered&&<><button type="button" className="icon-btn" disabled={!index} aria-label="Выше" onClick={()=>move(index,-1)}><ArrowUp size={16}/></button><button type="button" className="icon-btn" disabled={index===items.length-1} aria-label="Ниже" onClick={()=>move(index,1)}><ArrowDown size={16}/></button></>}<button type="button" className="icon-btn danger" aria-label="Удалить строку" onClick={()=>change(items.filter((_,position)=>position!==index))}><Trash2 size={17}/></button></div></div><div className="form-grid">{render(item,value=>change(items.map((old,position)=>index===position?value:old)))}</div></div>)}
    <button className="button ghost" type="button" onClick={()=>change([...items,{...blank}])}><Plus size={16}/> Добавить строку</button>
  </div>;
}

function atDuration(entry:Budget,days:number|null):Budget {
  if(entry.daily_minimum==null||entry.daily_maximum==null) return entry;
  const duration=days!==null&&Number.isSafeInteger(days)?days:0;
  const count=entry.estimate_period==='night'?Math.max(0,duration-1):duration;
  const scale=(value:string)=>{
    const [whole,fraction='']=value.split('.');
    const cents=/^\d+(?:\.\d+)?$/.test(value)?BigInt(whole)*100n+BigInt(fraction.slice(0,2).padEnd(2,'0')):BigInt(Math.round(Number(value)*100));
    const divisor=BigInt(entry.estimate_source_days??1);
    const amount=(cents*BigInt(count)+divisor/2n)/divisor;
    return `${amount/100n}.${String(amount%100n).padStart(2,'0')}`;
  };
  return {...entry,minimum:scale(entry.daily_minimum),maximum:scale(entry.daily_maximum)};
}
function MoneyRows({items,change,days,settings}:{items:Budget[];change:(value:Budget[])=>void;days:number|null;settings?:Settings}){
  const planned=items.filter(entry=>!entry.actual);
  const hasTotal=planned.some(entry=>entry.category==='trip_total'&&Number(entry.daily_maximum??entry.maximum)>0);
  const counted=planned.filter(entry=>hasTotal?entry.category==='trip_total':entry.category!=='trip_total');
  const average=new Map<Budget['category'],number>();
  const missing=new Set<string>();
  for(const entry of counted){
    const value=atDuration(entry,days);
    if(entry.daily_minimum!=null&&days===null) continue;
    const rate=value.currency==='RUB'?1:Number(settings?.rates[value.currency]?.value);
    if(!Number.isFinite(rate)){missing.add(value.currency);continue;}
    const amount=(Number(value.minimum)+Number(value.maximum))/2*rate;
    average.set(value.category,(average.get(value.category)??0)+amount);
  }
  return <><p className="muted">Суммы за всю поездку на одного человека. Авиабилеты считаются туда и обратно.</p>
    {hasTotal&&<p className="muted">В итог входит сумма категории «За всю поездку».</p>}
    {days===null&&counted.some(entry=>entry.daily_minimum!=null)&&<p className="message warning">Укажите длительность, чтобы пересчитать оценки за поездку.</p>}
    {missing.size>0&&<p className="message warning">Для полного итога укажите курсы {Array.from(missing).join(', ')} в настройках.</p>}
    {average.size>0&&<dl className="detail-data budget-summary">{Array.from(average,([category,amount])=><div key={category}><dt>{categories[category]}</dt><dd>{rub(amount)}</dd></div>)}
      <div><dt>Итого на человека</dt><dd><strong>{rub(Array.from(average.values()).reduce((sum,value)=>sum+value,0))}</strong></dd></div>
    </dl>}
    <Collection items={planned.map(entry=>atDuration(entry,days))} change={values=>change([...values,...items.filter(entry=>entry.actual)])} blank={blankBudget} label="Статья" render={(entry,set)=><>
      <Select label="Категория" values={categories} value={entry.category} change={value=>set({...entry,category:value as Budget['category'],...withoutRate})}/>
      {entry.daily_minimum!=null&&<p className="muted">Авторасчёт по цене {budgetBasis(entry)}. Ручная правка суммы зафиксирует её.</p>}
      <Field label="Минимум"><input type="number" min="0" step="0.01" value={entry.minimum} onChange={event=>set({...entry,minimum:event.target.value,...withoutRate})}/></Field>
      <Field label="Максимум"><input type="number" min="0" step="0.01" value={entry.maximum} onChange={event=>set({...entry,maximum:event.target.value,...withoutRate})}/></Field>
      <Text label="Валюта (например, RUB)" value={entry.currency} onChange={currency=>set({...entry,currency})}/>
      <Text label="Дата актуальности" type="date" value={entry.checked??''} onChange={checked=>set({...entry,checked:checked||null})}/>
      <Text label="Ссылка на источник" type="url" value={entry.source} onChange={source=>set({...entry,source})}/>
      <Text label="Комментарий к стоимости" value={entry.notes} onChange={notes=>set({...entry,notes})}/>
    </>}/>
  </>;
}
function TransportForm({value,change}:{value:Transport;change:(value:Transport)=>void}){
  const fields:Partial<Record<keyof Transport,string>>={route:'Как добраться',airports:'Ближайшие аэропорты',local:'Транспорт на месте',travel_time:'Время в пути',visa:'Визовые требования',documents:'Документы'};
  return <div className="form-grid">{Object.entries(fields).map(([field,label])=><Text key={field} label={label} value={String(value[field as keyof Transport])} onChange={text=>change({...value,[field]:text})} area={['route','local','visa','documents'].includes(field)}/>)}
    <Delimited label="Источники, по одному URL на строку" values={value.sources} change={sources=>change({...value,sources})} separator="\n"/>
    <Text label="Дата последней проверки" type="date" value={value.checked??''} onChange={checked=>change({...value,checked:checked||null})}/>
    <Toggle label="Нужна аренда авто" checked={value.car} change={car=>change({...value,car})}/>
    <Toggle label="Визы и документы требуют проверки" checked={value.verify_visa} change={verify_visa=>change({...value,verify_visa})}/>
  </div>;
}
function JournalForm({value,change}:{value:Journal;change:(value:Journal)=>void}){
  return <div className="form-grid">
    <Text label="Начало поездки" type="date" value={value.start??''} onChange={start=>change({...value,start:start||null})}/>
    <Text label="Конец поездки" type="date" value={value.end??''} onChange={end=>change({...value,end:end||null})}/>
    <Text label="Впечатления" value={value.impressions} onChange={impressions=>change({...value,impressions})} area/>
    <Toggle label="Хотим вернуться" checked={value.return_again} change={return_again=>change({...value,return_again})}/>
    <Field label="Фактические расходы за всю поездку, ₽"><input inputMode="decimal" value={value.actual_rub??''} onChange={event=>change({...value,actual_rub:event.target.value||null})}/></Field>
  </div>;
}

type SuggestedRoute = {title:string;cities:string[];days:number;description:string};
type AiResult = {draft:Partial<Card>&{routes?:SuggestedRoute[]};skipped?:string[];missing_budget?:Budget['category'][]};
type CardDraft = AiResult&{climate?:{place:Place;period:string};warnings?:string[]};

const draftEntries=(draft:CardDraft['draft'])=>Object.entries(draft).filter(([key,value])=>!['cover_credit','budget','routes'].includes(key)&&value!==undefined);
const draftKeys=(draft:CardDraft['draft'])=>[...draftEntries(draft).map(([key])=>key),...(draft.budget??[]).map(entry=>`budget:${entry.category}`)];

function newArticleLinks(current:Resource[],articles:Resource[]){
  const key=(url:string)=>url.trim().split('#')[0].replace(/\/$/,'');
  const seen=new Set(current.map(link=>key(link.url)));
  return articles.filter(link=>{
    const url=key(link.url);
    if(seen.has(url)) return false;
    seen.add(url);
    return true;
  }).slice(0,Math.max(0,100-current.length));
}

async function routePlaces(route:SuggestedRoute,country:Place):Promise<Place[]>{
  return Promise.all(route.cities.map(async name=>{
    const params=new URLSearchParams({q:name});
    if(country.code) params.append('country',country.code);
    const places=await api<Place[]>(`/places/cities?${params}`).catch(()=>[]);
    return places.find(place=>place.name.toLocaleLowerCase()===name.toLocaleLowerCase()&&
      (country.code?place.code===country.code:place.country.toLocaleLowerCase()===country.name.toLocaleLowerCase()))??
      {name,country:country.name,code:country.code,lat:null,lon:null,id:''};
  }));
}

function AiDialog({card,initialSection,climateKey,close,apply}:{card:Card;initialSection:string;climateKey:string;close:()=>void;apply:(value:Partial<Card>,climatePeriod?:string)=>void}){
  const [section,setSection]=useState(initialSection);
  const [month,setMonth]=useState<number|null>(null);
  const [goal,setGoal]=useState('');
  const [preferences,setPreferences]=useState('');
  const [route,setRoute]=useState<SuggestedRoute|null>(null);
  const [selected,setSelected]=useState<string[]>([]);
  const hasPlaces=cardPlaces(card).length>0;
  const webSearch=['all','transport','attractions','budget'].includes(section);
  const photoAndWeather=section==='public';
  const canSuggestRoute=section==='all'&&card.countries.length===1&&!card.cities.length;
  const payload={
    countries:card.countries.map(place=>place.name),cities:card.cities.map(place=>place.name),
    departure:card.departure,people:card.people,days:card.days,month,kind:card.types.join(', ').slice(0,150),budget:goal,preferences,
  };
  const routes=useMutation({
    mutationFn:()=>api<AiResult>('/ai',json('POST',{...payload,section:'routes'})),
    onSuccess:()=>{setRoute(null);mutation.reset();setSelected([]);},
  });
  const mutation=useMutation({mutationFn:async ():Promise<CardDraft>=>{
    const chosen=canSuggestRoute?route:null;
    const cities=chosen?await routePlaces(chosen,card.countries[0]):card.cities;
    const duration=card.days??chosen?.days??null;
    const place=cities[0]??cardPlaces(card)[0];
    const requestPhoto=()=>requestCover(place,!cities.length);
    if(section==='cover') return {draft:await requestPhoto()};
    const requestAi=()=>api<AiResult>('/ai',json('POST',{
      ...payload,cities:cities.map(city=>city.name),days:duration,section,
    }));
    const mergeLinks=(result:AiResult)=>{
      const links=newArticleLinks(card.links,result.draft.links??[]);
      return {...result.draft,links:links.length?links:undefined};
    };
    if(section!=='all'&&!photoAndWeather){
      const result=await requestAi();
      return {...result,draft:mergeLinks(result)};
    }
    const weatherPlaces=(cities.length?cities:card.countries).filter(candidate=>candidate.lat!==null&&candidate.lon!==null);
    const preferredWeather=climateKey||(card.climate_place?placeKey(card.climate_place):'');
    const weatherPlace=weatherPlaces.find(candidate=>placeKey(candidate)===preferredWeather)??weatherPlaces[0];
    const [aiReply,photoReply,weatherReply]=await Promise.allSettled([
      photoAndWeather?null:requestAi(),card.cover?null:requestPhoto(),weatherPlace?requestClimate(weatherPlace):null,
    ]);
    const warnings=[];
    if(aiReply.status==='rejected'){
      warnings.push(aiReply.reason instanceof Error?aiReply.reason.message:'Не удалось получить ответ от ИИ.');
    }
    if(photoReply.status==='rejected') warnings.push('Подобрать обложку не удалось.');
    if(weatherReply.status==='rejected') warnings.push(`Не удалось загрузить погоду для места «${weatherPlace.name}».`);
    if(!weatherPlace) warnings.push('Для погоды выберите населённый пункт или страну с координатами из подсказок.');
    const result=aiReply.status==='fulfilled'&&aiReply.value?aiReply.value:{draft:{}};
    const photo=photoReply.status==='fulfilled'?photoReply.value:null;
    const weather=weatherReply.status==='fulfilled'?weatherReply.value:null;
    return {
      ...result,warnings,
      draft:{...mergeLinks(result),...photo,...(weather?{seasons:weather.seasons}:{}),...(chosen?{cities,days:duration}:{})},
      climate:weather?{place:weatherPlace,period:weather.period}:undefined,
    };
  },onSuccess:({draft})=>setSelected(section==='all'||section==='budget'||photoAndWeather?draftKeys(draft):draft.links?.length?['links']:[])});
  const proposed=draftEntries(mutation.data?.draft??{});
  const skipped=mutation.data?.skipped??[];
  const planned=mutation.data?.draft.budget??[];
  const missing=mutation.data?.missing_budget??[];
  const selectable=draftKeys(mutation.data?.draft??{});
  const climate=mutation.data?.climate;
  const toggle=(key:string,checked:boolean)=>setSelected(current=>checked?[...current,key]:current.filter(item=>item!==key));
  const useDraft=()=>{
    const fields:Partial<Card>=Object.fromEntries(proposed.filter(([key])=>selected.includes(key)));
    const budget=planned.filter(entry=>selected.includes(`budget:${entry.category}`));
    if(budget.length) fields.budget=budget;
    if(fields.cover){
      fields.cover_credit=mutation.data?.draft.cover_credit??null;
      fields.cover_override=true;
    }
    if(fields.seasons&&climate) fields.climate_place=climate.place;
    apply(fields,fields.seasons?climate?.period:undefined);
  };
  const title=photoAndWeather?'Заполнить фото и погоду':section==='all'?'Заполнить карточку':'Заполнить с помощью ИИ';
  const generateLabel=photoAndWeather?'Подобрать фото и погоду':section==='all'?(route?'Заполнить по маршруту':'Заполнить всю карточку'):mutation.isSuccess?'Сгенерировать снова':'Сгенерировать';
  return <Dialog title={title} close={close}>{!photoAndWeather&&<div className="form-grid">
    <Select label="Раздел" values={{all:'Вся карточка',overview:'О направлении',cover:'Обложка',seasons:'Сезонность',transport:'Транспорт и документы',attractions:'Достопримечательности',budget:'Бюджет'}} value={section} disabled={mutation.isPending||routes.isPending} change={value=>{setSection(value);mutation.reset();setSelected([]);}}/>
    {section!=='cover'&&<><Field label="Месяц поездки"><select value={month??''} onChange={event=>setMonth(Number(event.target.value)||null)}><option value="">Не выбран</option>{fullMonths.map((value,index)=><option key={value} value={index+1}>{value}</option>)}</select></Field>
    <Text label="Желаемый бюджет" value={goal} onChange={setGoal}/></>}
    {canSuggestRoute&&<Field label="Пожелания к маршруту" wide><textarea rows={2} maxLength={150} value={preferences} onChange={event=>setPreferences(event.target.value)} placeholder="Например, природа и поезда, без Шанхая"/></Field>}
  </div>}
  {canSuggestRoute&&<div>
    <button type="button" className="button ghost" disabled={routes.isPending||mutation.isPending} onClick={()=>routes.mutate()}>{routes.isPending?'Подбираем маршруты…':'Предложить маршруты'}</button>
    <ErrorText error={routes.error}/>
    {!!routes.data?.draft.routes?.length&&<ul className="resource-list">{routes.data.draft.routes.map(option=><li key={option.cities.join('|')}>
      <label className="check"><input type="radio" name="ai-route" checked={route===option} disabled={mutation.isPending} onChange={()=>{setRoute(option);mutation.reset();setSelected([]);}}/>{option.title}</label>
      <p>{option.cities.join(' → ')} · {card.days??option.days} дн.</p><p>{option.description}</p>
    </li>)}</ul>}
  </div>}
  <button type="button" className="button primary" disabled={!hasPlaces||mutation.isPending||routes.isPending} onClick={()=>mutation.mutate()}>{!photoAndWeather&&<Sparkles size={17}/>} {mutation.isPending?'Подготавливаем черновик…':generateLabel}</button>
  {!hasPlaces&&<p className="muted">Укажите страну или город.</p>}
  {webSearch&&<p className="muted">Для этого раздела OpenRouter ищет статьи. Стоимость поиска входит в списание с баланса.</p>}
  <ErrorText error={mutation.error}/>
  {mutation.data?.warnings?.map(warning=><p key={warning} className="message warning" role="status">{warning}</p>)}
  {skipped.length>0&&<p className="message warning" role="status">Пропущенные поля из-за неверного формата: {skipped.map(key=>cardLabels[key]??key).join(', ')}.</p>}
  {!!selectable.length&&<button className="button ghost" type="button" onClick={()=>setSelected(selectable.every(key=>selected.includes(key))?[]:selectable)}>{selectable.every(key=>selected.includes(key))?'Снять выбор':'Выбрать все изменения'}</button>}
  <div className="draft-list">{proposed.map(([key,value])=><div key={key}><Toggle label={cardLabels[key]??key} checked={selected.includes(key)} change={checked=>toggle(key,checked)}/>
    {key==='cover'&&typeof value==='string'?<img src={value} alt="Предложенная обложка" loading="lazy"/>
      :key==='links'?<ul className="resource-list">{(value as Resource[]).map(link=><li key={link.url}><a href={link.url} target="_blank" rel="noreferrer">{link.name}</a></li>)}</ul>
      :key==='cities'?<p>{(value as Place[]).map(place=>place.name).join(' → ')}</p>
      :key==='seasons'&&climate?<details><summary>{climate.place.name} · Open-Meteo · {climate.period}</summary>
        <ul className="resource-list">{(value as Season[]).map((entry,index)=><li key={index}><b>{fullMonths[index]}</b> · {quality[entry.quality]}{entry.temp!==null&&` · ${entry.temp} °C`}{entry.rain&&` · ${entry.rain}`}</li>)}</ul>
      </details>
      :<pre>{typeof value==='string'?value:JSON.stringify(value,null,2)}</pre>}
    {key==='transport'&&!(value as Transport).sources.length&&<p className="muted">Проверьте транспорт перед поездкой. Источники для этого раздела не подтверждены.</p>}
  </div>)}</div>
  {planned.length>0&&<div><h3>Бюджет за поездку на человека</h3><ul className="resource-list">{planned.map(entry=><li key={entry.category}>
    <Toggle label={categories[entry.category]} checked={selected.includes(`budget:${entry.category}`)} change={checked=>toggle(`budget:${entry.category}`,checked)}/>
    <p><b>{entry.minimum===entry.maximum?entry.minimum:`${entry.minimum}–${entry.maximum}`} {entry.currency}</b>
      {entry.daily_minimum!=null&&<span> · {entry.daily_minimum===entry.daily_maximum?entry.daily_minimum:`${entry.daily_minimum}–${entry.daily_maximum}`} {entry.currency} {budgetBasis(entry)}</span>}</p>
    <p>{entry.notes}</p><a href={entry.source} target="_blank" rel="noreferrer">Открыть источник цены</a>
  </li>)}</ul></div>}
  {missing.length>0&&<p className="message warning" role="status">{planned.length
    ?`Не удалось подобрать цены для категорий: ${missing.map(key=>categories[key]).join(', ')}.`
    :'В найденных источниках не удалось подобрать цены для сметы. Уточните город или маршрут и попробуйте снова.'}</p>}
  {(proposed.length>0||planned.length>0)&&<button type="button" className="button primary" disabled={!selected.length} onClick={useDraft}>Применить выбранное</button>}</Dialog>;
}

export default function Editor(){
  const {id}=useParams();
  const settings=useQuery({queryKey:['settings'],queryFn:()=>api<Settings>('/settings')});
  const destination=useQuery({queryKey:['destinations',id],queryFn:()=>api<Destination>(`/destinations/${id}`),enabled:!!id});
  if (settings.isPending||(id&&destination.isPending)) return <Skeleton/>;
  if (settings.error||destination.error) return <ErrorText error={settings.error??destination.error}/>;
  return <EditForm key={id??'new'} initial={destination.data} settings={settings.data}/>;
}

function EditForm({initial,settings}:{initial?:Destination;settings?:Settings}){
  const [card,setCard]=useState<Card>(()=>initial?editCard(initial):blankCard(settings));
  const [version,setVersion]=useState(initial?.version);
  const [map,setMap]=useState(false);
  const [ai,setAi]=useState<string>();
  const [climateKey,setClimateKey]=useState('');
  const [coverKey,setCoverKey]=useState('');
  const [climatePeriod,setClimatePeriod]=useState('');
  const [conflict,setConflict]=useState<Destination>();
  const [conflictError,setConflictError]=useState<unknown>();
  const [changedFields,setChangedFields]=useState<string[]>([]);
  const [accepted,setAccepted]=useState<string[]>([]);
  const [base,setBase]=useState(()=>initial?editCard(initial):blankCard(settings));
  const navigate=useNavigate();
  const client=useQueryClient();
  const aiStatus=useQuery({queryKey:['ai'],queryFn:()=>api<{enabled:boolean}>('/ai')});
  const update=<K extends keyof Card>(field:K,value:Card[K])=>setCard(current=>({...current,[field]:value}));
  const destinations=cardPlaces(card);
  const coverPlace=destinations.length===1?destinations[0]:destinations.find(place=>placeKey(place)===coverKey);
  const weatherPlaces=destinations.filter(place=>place.lat!==null&&place.lon!==null);
  const climatePlace=weatherPlaces.length===1?weatherPlaces[0]:weatherPlaces.find(place=>placeKey(place)===climateKey);
  const pickClimate=useMutation({
    mutationFn:requestClimate,
    onSuccess:(data,place)=>{setCard(current=>({...current,seasons:data.seasons,climate_place:place}));setClimatePeriod(data.period);},
  });
  const pickCover=useMutation({
    mutationFn:(place:Place)=>requestCover(place,!card.cities.length),
    onSuccess:data=>setCard(current=>({...current,...data,cover_override:true})),
  });
  const locationChange=(value:Pick<Card,'countries'|'cities'>)=>setCard(current=>({...current,...value,lat:null,lon:null}));
  const aiButton=(section:string)=>aiStatus.data?.enabled&&<button type="button" className="button ghost small" onClick={()=>setAi(section)}><Sparkles size={16}/> Заполнить с помощью ИИ</button>;
  const text=(key:'departure'|'summary'|'why'|'features'|'season_notes'|'high_season'|'low_season',area=false)=><Text label={cardLabels[key]} value={card[key]} onChange={value=>update(key,value)} area={area}/>;
  const mutation=useMutation({
    mutationFn:()=>{
      const actual=card.journal.actual_rub?.trim().replace(/\s/g,'').replace(',','.')||null;
      const data={...card,attractions:card.attractions.filter(spot=>spot.name||spot.description||spot.photo||spot.price!=null||spot.website||spot.map),links:card.links.filter(link=>link.name||link.url||link.notes),journal:{...card.journal,actual_rub:actual},budget:card.budget.map(entry=>atDuration(entry,card.days))};
      return api<Destination>(initial?`/destinations/${initial.id}`:'/destinations',json(initial?'PUT':'POST',initial?{...data,version}:data));
    },
    onSuccess:async item=>{await client.invalidateQueries({queryKey:['destinations']});navigate(`/destinations/${item.id}`,{state:{notice:'Направление сохранено'}});},
  });
  const save=(event:FormEvent)=>{event.preventDefault();mutation.mutate();};
  const loadConflict=async()=>{
    try {
      const current=await api<Destination>(`/destinations/${initial?.id}`);
      const mine=Object.keys(base).filter(key=>JSON.stringify(base[key as keyof Card])!==JSON.stringify(card[key as keyof Card]));
      setChangedFields(mine);
      setAccepted(mine);
      setConflict(current);
    } catch(error){setConflictError(error);}
  };
  return <><PageTitle title={initial?'Редактировать направление':'Новое направление'} description="Соберите всё, что пригодится для будущей поездки." back={initial?`/destinations/${initial.id}`:'/'}
    action={<div className="title-actions">
      {aiStatus.data?.enabled&&<button type="button" className="button ghost" onClick={()=>setAi('all')}><Sparkles size={18}/> Заполнить карточку</button>}
      <button type="button" className="button ghost" onClick={()=>setAi('public')}>Заполнить фото и погоду</button>
    </div>}/>
    <form className="edit-form" onSubmit={save}>
      <Section title="О направлении" open><div className="form-grid">
        <Geography card={card} change={locationChange}/>
        <div className="title-actions wide"><button type="button" className="button ghost" disabled={!destinations.some(place=>place.lat!==null&&place.lon!==null)} onClick={()=>setMap(true)}><MapPin size={17}/> Посмотреть на карте</button>{aiButton('overview')}</div>
        <Select label="Статус" value={card.status} values={statuses} change={value=>update('status',value as Card['status'])}/>
        {text('departure')}
        <NumberInput label="Продолжительность, дней" value={card.days} change={value=>update('days',value)} min={1} max={365}/>
        <NumberInput label="Путешественники" value={card.people} change={value=>update('people',value??1)} min={1} max={100}/>
        <Delimited label="Типы отдыха через запятую" values={card.types} change={value=>update('types',value)}/>
        <Text label="Обложка" value={card.cover} onChange={cover=>setCard(current=>({...current,cover,cover_credit:null,cover_override:Boolean(cover)}))}/>
        <div className="wide"><div className="title-actions climate-actions">
          {destinations.length>1&&<Field label="Место для обложки"><select value={coverKey} onChange={event=>setCoverKey(event.target.value)}><option value="">Выберите место</option>{destinations.map(place=><option key={placeKey(place)} value={placeKey(place)}>{place.name}</option>)}</select></Field>}
          <button type="button" className="button ghost" disabled={!coverPlace||pickCover.isPending} onClick={()=>coverPlace&&pickCover.mutate(coverPlace)}>{pickCover.isPending?'Ищем фото…':'Подобрать реальное фото'}</button></div>
          {card.cover_credit&&<p className="muted"><a href={card.cover_credit.source} target="_blank" rel="noreferrer">{card.cover_credit.author||'Wikimedia Commons'}</a> · {card.cover_credit.license}</p>}
          <ErrorText error={pickCover.error}/>
        </div>
        {text('summary',true)}{text('why',true)}{text('features',true)}
      </div></Section>
      <Section title="Сезонность"><div className="form-grid">{text('high_season')}{text('low_season')}{text('season_notes',true)}</div>
        <div className="title-actions climate-actions">{aiButton('seasons')}
          {weatherPlaces.length>1&&<Field label="Место для календаря"><select value={climateKey} onChange={event=>setClimateKey(event.target.value)}><option value="">Выберите место</option>{weatherPlaces.map(place=><option key={placeKey(place)} value={placeKey(place)}>{place.name}</option>)}</select></Field>}
          <button type="button" className="button ghost" disabled={!climatePlace||pickClimate.isPending} onClick={()=>climatePlace&&pickClimate.mutate(climatePlace)}>{pickClimate.isPending?'Загружаем…':'Заполнить месяцы по климату'}</button>
        </div>
        {card.climate_place&&<p className="muted">{card.climate_place.name} · Open-Meteo{climatePeriod&&` · ${climatePeriod}`}. Рекомендации рассчитаны по температуре и осадкам.</p>}
        <ErrorText error={pickClimate.error}/>
        <div className="season-edit">{card.seasons.map((entry,index)=>{
          const set=(value:Season)=>update('seasons',card.seasons.map((item,position)=>position===index?value:item));
          return <div className="season-editor" key={index}><b>{fullMonths[index]}</b>
            <Select label="Рекомендация" values={quality} value={entry.quality} change={value=>set({...entry,quality:value as Season['quality']})}/>
            <NumberInput label="Температура, °C" value={entry.temp} min={-90} max={70} change={temp=>set({...entry,temp})}/>
            <Text label="Осадки" value={entry.rain} onChange={rain=>set({...entry,rain})}/>
          </div>;
        })}</div>
      </Section>
      <Section title="Бюджет поездки">{aiButton('budget')}<MoneyRows items={card.budget} change={value=>update('budget',value)} days={card.days} settings={settings}/></Section>
      <Section title="Достопримечательности">{aiButton('attractions')}<Collection items={card.attractions} change={value=>update('attractions',value)} blank={blankSpot} label="Место" ordered render={(spot,set)=><>
        <Text label="Название места" value={spot.name} onChange={name=>set({...spot,name})}/>
        <Text label="Фотография" type="url" value={spot.photo} onChange={photo=>set({...spot,photo})}/>
        <Text label="Описание места" value={spot.description} onChange={description=>set({...spot,description})} area/>
        <Text label="Стоимость посещения, ₽" value={spot.price??''} type="number" onChange={price=>set({...spot,price:price||null})}/>
        <Text label="Официальный сайт" value={spot.website} type="url" onChange={website=>set({...spot,website})}/>
        <Text label="Ссылка на карту" value={spot.map} type="url" onChange={map=>set({...spot,map})}/>
      </>}/></Section>
      <Section title="Полезные ссылки"><Collection items={card.links} change={value=>update('links',value)} blank={blankResource} label="Ссылка" render={(item,set)=><>
        <Text label="Название ссылки" value={item.name} onChange={name=>set({...item,name})}/>
        <Text label="URL" type="url" value={item.url} onChange={url=>set({...item,url})}/>
        <Select label="Категория ссылки" value={item.category} values={linkTypes} change={category=>set({...item,category:category as Resource['category']})}/>
        <Text label="Комментарий к ссылке" value={item.notes} onChange={notes=>set({...item,notes})}/>
      </>}/></Section>
      <Section title="Транспорт и документы">{aiButton('transport')}<TransportForm value={card.transport} change={value=>update('transport',value)}/></Section>
      <Section title="Журнал и фактические расходы"><JournalForm value={card.journal} change={value=>update('journal',value)}/></Section>
      <ErrorText error={mutation.error??conflictError}/>
      {mutation.error instanceof ApiError&&mutation.error.status===409&&<button className="button ghost" type="button" onClick={()=>void loadConflict()}>Загрузить актуальную версию</button>}
      <div className="form-actions"><Link className="button ghost" to={initial?`/destinations/${initial.id}`:'/'}>Отмена</Link><button className="button primary" type="submit" disabled={mutation.isPending}><Save size={18}/>{mutation.isPending?'Сохраняем…':'Сохранить направление'}</button></div>
    </form>
    {map&&<Dialog title="Места на карте" close={()=>setMap(false)}><Suspense fallback={<p>Загружаем карту…</p>}><PlaceMap places={destinations}/></Suspense></Dialog>}
    {ai&&<AiDialog card={card} initialSection={ai} climateKey={climateKey} close={()=>setAi(undefined)} apply={(value,period)=>{
      setCard(current=>({...current,...value,links:value.links?[...current.links,...newArticleLinks(current.links,value.links)]:current.links,budget:value.budget?[...value.budget,...current.budget.filter(entry=>entry.actual||!value.budget?.some(draft=>draft.category===entry.category))]:current.budget}));
      if(value.climate_place){setClimateKey(placeKey(value.climate_place));setClimatePeriod(period??'');}
      setAi(undefined);
    }}/>}
    {conflict&&<Dialog title="Карточка изменилась" close={()=>setConflict(undefined)}><p>Выберите, какие из ваших правок перенести в актуальную версию. Затем проверьте форму и сохраните её.</p>
      <div className="draft-list">{changedFields.map(key=><div key={key}><Toggle label={cardLabels[key]??key} checked={accepted.includes(key)} change={checked=>setAccepted(values=>checked?[...values,key]:values.filter(value=>value!==key))}/>
      <pre>{JSON.stringify({['Ваша правка']:card[key as keyof Card],['Сохранено сейчас']:conflict[key as keyof Card]},null,2)}</pre></div>)}</div>
      <button className="button primary" type="button" onClick={()=>{const latest=editCard(conflict);setCard({...latest,...Object.fromEntries(accepted.map(key=>[key,card[key as keyof Card]]))});setBase(latest);setVersion(conflict.version);setConflict(undefined);mutation.reset();}}>Перенести выбранные правки</button>
    </Dialog>}
  </>;
}
