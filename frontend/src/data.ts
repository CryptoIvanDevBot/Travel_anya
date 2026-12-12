import {useQuery, useQueryClient} from '@tanstack/react-query';
import {useEffect, useState} from 'react';

export const statuses = {
  idea: 'Идея', visited: 'Посетили',
};
export type Status = keyof typeof statuses;
export const months = ['Янв','Фев','Мар','Апр','Май','Июн','Июл','Авг','Сен','Окт','Ноя','Дек'];
export const fullMonths = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
export const quality = {good:'Рекомендуется', okay:'Допустимо', bad:'Неблагоприятно', unknown:'Нет данных'};
export const categories = {trip_total:'За всю поездку',flights:'Авиабилеты',stay:'Проживание',food:'Питание',transport:'Транспорт',car:'Аренда авто',tours:'Экскурсии',fun:'Развлечения',insurance:'Страховка',visa:'Визы',shopping:'Покупки',other:'Прочие расходы',reserve:'Резерв'};
export const units = {person:'За человека',group:'За всех',day_person:'За день на человека',day_group:'За день на всех',night:'За ночь',trip:'За поездку'};
export const linkTypes = {hotel:'Отели',flight:'Авиабилеты',restaurant:'Рестораны',article:'Статьи',youtube:'YouTube',social:'Соцсети',tour:'Экскурсии',map:'Карты',other:'Другое'};
export const criteria = {desire:'Хочется посетить',appeal:'Насыщенность поездки',affordability:'Доступность по бюджету',logistics:'Удобство логистики'};
export type Vote = Record<keyof typeof criteria, number>;
export type Rating = Vote & {user:string; name:string};
export type Photo = {id:string; url:string; thumb:string; caption:string; external:boolean};
export type Season = {quality:keyof typeof quality; temp:number|null; rain:string};
export type Place = {name:string;code:string;country:string;admin_areas?:string[];lat:number|null;lon:number|null;id:string};
export type Credit = {author:string;license:string;license_url:string;source:string};
export type Spot = {name:string; description:string; photo:string; photo_credit?:Credit|null; lat:number|null; lon:number|null; price:string|null; website:string; map:string; priority:'low'|'normal'|'high'; visited:boolean; notes:string;source?:string};
export type Resource = {name:string; url:string; category:keyof typeof linkTypes; notes:string};
export type Budget = {category:keyof typeof categories; minimum:string; maximum:string; currency:string; unit:keyof typeof units; notes:string; source:string; checked:string|null; actual:boolean;daily_minimum?:string|null;daily_maximum?:string|null;estimate_period?:'day'|'night';estimate_source_days?:number|null};
export type Transport = {route:string; airports:string; local:string; car:boolean; travel_time:string; visa:string; documents:string; sources:string[]; checked:string|null; verify_visa:boolean};
export type Journal = {start:string|null; end:string|null; impressions:string; places:string; notes:string; score:number|null; return_again:boolean; photos:string[];actual_rub?:string|null};
export type Card = {
  name:string; country:string; region:string; city:string; lat:number|null; lon:number|null;
  countries:Place[]; cities:Place[];
  summary:string; description:string; why:string; features:string; tags:string[]; types:string[];
  days:number|null; people:number; departure:string; status:Status; priority:number; cover:string;cover_credit:Credit|null;cover_override:boolean;
  seasons:Season[]; weather:string; season_notes:string; high_season:string; low_season:string;climate_place:Place|null;season_sources?:string[];
  attractions:Spot[]; links:Resource[]; transport:Transport; journal:Journal; budget:Budget[];
};
export type Totals = {min:string; max:string; mean:string; person:string; day:string|null; missing:string[]; missing_days:boolean; person_min:string;person_max:string; categories:Partial<Record<keyof typeof categories,string>>;person_categories:Partial<Record<keyof typeof categories,string>>};
export type Destination = Card & {
  id:string; title:string; version:number; author:string; author_id:string; created:string; updated:string; image:string;
  totals:Totals; actual_totals:Totals; score:number|null; mutual:boolean; difference:number|null;
  ratings:Rating[]; favorite:boolean; photos:Photo[];
};
export type Settings = {name:string; departure:string; people:number; ai:boolean; rates:Record<string,{value:string;date:string}>};
export type User = {id:string; name:string; login:string; workspace:string; avatar:string; role:'owner'|'member'};
export type HistoryEvent = {id:string; destination:string; name:string; author:string; action:string; created:string; changes:Record<string,unknown>};
export type Comment = {id:string; author:string; author_id:string; text:string; created:string; updated:string};
export type Filters = {q:string; country:string; status:string; month:string; season:string; minimum:string; maximum:string; days:string; kind:string; score:string; author:string; tag:string; sort:string; favorite:string};
export const initialFilters:Filters = {q:'',country:'',status:'',month:'',season:'',minimum:'',maximum:'',days:'',kind:'',score:'',author:'',tag:'',sort:'created',favorite:''};
export function blankCard(settings?:Settings):Card {
  return {
    name:'',country:'',region:'',city:'',lat:null,lon:null,summary:'',description:'',why:'',features:'',tags:[],types:[],
    countries:[],cities:[],days:null,people:settings?.people ?? 2,departure:settings?.departure ?? 'Москва',status:'idea',priority:0,cover:'',cover_credit:null,cover_override:false,
    seasons:Array.from({length:12},()=>({quality:'unknown',temp:null,rain:''})),
    weather:'',season_notes:'',high_season:'',low_season:'',climate_place:null,season_sources:[],attractions:[],links:[],
    transport:{route:'',airports:'',local:'',car:false,travel_time:'',visa:'',documents:'',sources:[],checked:null,verify_visa:false},
    journal:{start:null,end:null,impressions:'',places:'',notes:'',score:null,return_again:false,photos:[]},budget:[],
  };
}
export function editCard(destination:Destination):Card {
  return Object.fromEntries(Object.keys(blankCard()).map(key=>[key,destination[key as keyof Card]])) as Card;
}
export class ApiError extends Error {
  constructor(public status:number, message:string) {super(message);}
}
let renewing:Promise<Response>|undefined;
let lastRefresh = 0;
async function credentials():Promise<Response> {
  const request = () => fetch('/api/v1/auth/refresh',{method:'POST'});
  if (!renewing) {
    renewing = (async () => navigator.locks ? await navigator.locks.request('ona-session', async () => {
      const me = await fetch('/api/v1/users/me');
      return me.ok ? me : request();
    }) : await request())().finally(()=>{renewing=undefined;});
  }
  return renewing;
}
export async function api<T>(path:string, options:RequestInit={}, retry=true):Promise<T> {
  const headers = new Headers(options.headers);
  if (typeof options.body === 'string') headers.set('Content-Type','application/json');
  const response = await fetch(`/api/v1${path}`,{...options,headers});
  if (response.status === 401 && retry && !['/auth/login','/auth/register'].includes(path)) {
    if ((await credentials()).ok) {
      lastRefresh = Date.now();
      return api(path,options,false);
    }
    if (path !== '/users/me') window.dispatchEvent(new Event('ona-session-ended'));
  }
  if (!response.ok) {
    const body = await response.json().catch(()=>({error:response.statusText}));
    const details = Array.isArray(body.details) ? body.details.map((item:{field:string;message:string})=>`${item.field.replace(/^body\./,'')}: ${item.message}`).join(', ') : '';
    throw new ApiError(response.status, [body.error,details].filter(Boolean).join(' · ') || 'Произошла ошибка');
  }
  return response.status === 204 ? undefined as T : response.json();
}
export const json = (method:string, body?:unknown):RequestInit => ({method,body:body===undefined?undefined:JSON.stringify(body)});
export const rub = (value:string|number) => new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:0}).format(Number(value));
export const date = (value:string) => new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
export const seasonLabel = (card:Card) => {
  const selected = card.seasons.flatMap((entry,index) => entry.quality==='good' ? [index] : []);
  if (!selected.length) return 'Сезон не выбран';
  if (selected.length === 12) return 'Круглый год';
  const ranges:number[][] = [];
  for(const index of selected) {
    const previous = ranges.at(-1);
    if (previous && previous.at(-1) === index-1) previous.push(index);
    else ranges.push([index]);
  }
  if (ranges.length > 1 && ranges[0][0] === 0 && ranges.at(-1)?.at(-1) === 11) ranges[0] = [...ranges.pop()!,...ranges[0]];
  return ranges.map(range=>range.length>1?`${months[range[0]]}–${months[range.at(-1)!]}`:months[range[0]]).join(', ');
};
export const hasBudget = (value:Destination,actual=false) => (actual&&value.journal.actual_rub!=null)||value.budget.some(item=>item.actual===actual);
export const budgetLabel = (value:Destination) => value.totals.missing.length ? 'Нужен курс валют' : value.totals.missing_days?'Укажите длительность':hasBudget(value) ? `${rub(value.totals.person)} / чел.` : 'Бюджет не задан';
export const actualLabel = (value:Destination) => value.actual_totals.missing.length?'Нужен курс валют':hasBudget(value,true)?new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2}).format(Number(value.actual_totals.mean)):'Не указаны';
export const cardPlaces = (card:Card) => card.cities.length?card.cities:card.countries;
export const countriesFor = (card:Card) => [...new Set([...card.countries.map(place=>place.name),...card.cities.map(place=>place.country).filter(Boolean)])];
export const tripDate = (value:string) => new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(value));
export function useStored<T>(key:string, fallback:T) {
  const [value,setValue] = useState<T>(()=>{try {const saved=localStorage.getItem(key);return saved===null?fallback:JSON.parse(saved);} catch{return fallback;}});
  useEffect(()=>{try{localStorage.setItem(key,JSON.stringify(value));}catch{/* storage can be disabled */}},[key,value]);
  return [value,setValue] as const;
}
export function queryString(params:Record<string,string>) {
  return new URLSearchParams(Object.entries(params).filter(([,value])=>value!=='')).toString();
}
export function useList(filters:Partial<Filters> & {trash?:string}={}) {
  return useQuery({queryKey:['destinations',filters],queryFn:async () => {
    const items:Destination[] = [];
    let total:number;
    do {
      const params = queryString({...filters,limit:'100',offset:String(items.length)});
      const result = await api<{items:Destination[];total:number}>(`/destinations?${params}`);
      items.push(...result.items);
      total = result.total;
      if (!result.items.length) break;
    } while (items.length < total);
    return items;
  }});
}
export function useLive(enabled:boolean) {
  const client=useQueryClient();
  useEffect(()=>{
    if (!enabled) return;
    let active=true;
    let socket:WebSocket|undefined;
    let timer:number|undefined;
    let attempt=0;
    let connected=0;
    const update=()=>void client.invalidateQueries({predicate:query=>query.queryKey[0]!=='me'});
    const connect=()=>{
      if (!active) return;
      socket=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws/`);
      socket.onopen=()=>{attempt=0;connected=Date.now();update();};
      socket.onmessage=event=>{if(JSON.parse(event.data).type==='changed') update();};
      socket.onclose=()=>{
        if (!active) return;
        timer=window.setTimeout(async()=>{
          await api('/users/me').catch(()=>undefined);
          if (active) connect();
        }, Date.now()-connected>850000 || Date.now()-lastRefresh<1500 ? 250 : Math.min(15000,1000*2**attempt++));
        connected=Date.now();
      };
    };
    connect();
    window.addEventListener('online',update);
    return ()=>{active=false;socket?.close();clearTimeout(timer);window.removeEventListener('online',update);};
  },[enabled,client]);
}
