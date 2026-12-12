import {api,blankCard,cardPlaces,countriesFor,fullMonths,json,type Budget,type Card,type Credit,type Destination,type Place,type Resource,type Season,type Spot} from './data';
import {placeKey} from './places';

export type SuggestedRoute={title:string;cities:string[];days:number;description:string};
type SeasonPlan={high:number[];low:number[];shoulder:number[];notes:string;sources:string[]};
export type AiResult={draft:Partial<Card>&{routes?:SuggestedRoute[]};skipped?:string[];missing_budget?:Budget['category'][];budget_estimates?:Budget[];season_plan?:SeasonPlan};
export type CardDraft=AiResult&{climate?:{place:Place;period:string};warnings?:string[];aiStatus?:number;aiFailed?:boolean};

export function requestCover(place:Place,countryOnly:boolean,exclude:string[]=[]){
  const query=new URLSearchParams({country_only:String(countryOnly)});
  exclude.slice(-12).forEach(url=>query.append('exclude',url));
  return api<{cover:string;cover_credit:Credit}>(`/places/cover?${query}`,json('POST',place));
}

export function requestClimate(place:Place){
  return api<{seasons:Season[];period:string}>('/places/climate',json('POST',place));
}

export function mergeClimate(calendar:Season[],weather?:Season[],plan?:SeasonPlan):Season[] {
  const grades=new Map<number,Season['quality']>();
  plan?.high.forEach(month=>grades.set(month,'good'));
  plan?.low.forEach(month=>grades.set(month,'bad'));
  plan?.shoulder.forEach(month=>grades.set(month,'okay'));
  return calendar.map((current,index)=>({
    temp:weather?.[index]?.temp??(weather?null:current.temp),
    rain:weather?.[index]?.rain??(weather?'':current.rain),
    quality:plan?grades.get(index+1)??'unknown':current.quality,
  }));
}

export function newArticleLinks(current:Resource[],articles:Resource[]){
  const key=(url:string)=>url.trim().split('#')[0].replace(/\/$/,'');
  const seen=new Set(current.map(link=>key(link.url)));
  return articles.filter(link=>{
    const url=key(link.url);
    if(seen.has(url)) return false;
    seen.add(url);
    return true;
  }).slice(0,Math.max(0,100-current.length));
}

type SpotPhoto=Pick<Spot,'photo'|'photo_credit'>;

export async function findSpotPhotos(spots:Spot[],country:string){
  const names=[...new Set(spots.filter(spot=>!spot.photo&&spot.name).map(spot=>spot.name))];
  let photos:Record<string,SpotPhoto>={};
  for(let index=0;index<names.length;index+=12){
    const batch=await api<Record<string,SpotPhoto>>('/places/spot-photos',json('POST',{
      names:names.slice(index,index+12),country:country.slice(0,150),
    })).catch(()=>({}));
    photos={...photos,...batch};
  }
  return photos;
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

export function aiInput(card:Card){
  return {countries:card.countries.map(place=>place.name),cities:card.cities.map(place=>place.name),
    departure:card.departure,people:card.people,days:card.days,kind:card.types.join(', ').slice(0,150)};
}

export async function fillDraft(card:Card,section:string,climateKey='',options:{
  route?:SuggestedRoute|null;month?:number|null;budget?:string;preferences?:string;loadWeather?:boolean;
  budgetCategories?:Budget['category'][];preserveDays?:boolean;
}={}):Promise<CardDraft>{
  const chosen=section==='all'&&card.countries.length===1&&!card.cities.length?options.route:null;
  const cities=chosen?await routePlaces(chosen,card.countries[0]):card.cities;
  const duration=card.days??chosen?.days??null;
  const locations=cities.length?cities:card.countries;
  const place=locations[0];
  const requestPhoto=()=>requestCover(place,!cities.length);
  if(section==='cover') return {draft:await requestPhoto()};
  const requestAi=()=>api<AiResult>('/ai',json('POST',{
    ...aiInput(card),cities:cities.map(city=>city.name),days:duration,month:options.month??null,
    budget:options.budget??'',preferences:options.preferences??'',section,
    budget_categories:options.budgetCategories,preserve_days:options.preserveDays,
  }));
  const enrich=async (result:AiResult)=>{
    const links=newArticleLinks(card.links,result.draft.links??[]);
    const spots=result.draft.attractions;
    if(spots?.length){
      const photos=await findSpotPhotos(spots,countriesFor({...card,cities})[0]??'');
      return {...result.draft,links:links.length?links:undefined,
        attractions:spots.map(spot=>!spot.photo&&Object.prototype.hasOwnProperty.call(photos,spot.name)?{...spot,...photos[spot.name]}:spot)};
    }
    return {...result.draft,links:links.length?links:undefined};
  };
  const whole=section==='all', publicOnly=section==='public';
  if(!whole&&!publicOnly&&!['seasons','season_budget'].includes(section)&&!(section==='budget'&&options.preserveDays)){
    const result=await requestAi();
    return {...result,draft:await enrich(result)};
  }
  const weatherPlaces=locations.filter(candidate=>candidate.lat!==null&&candidate.lon!==null);
  const preferredWeather=climateKey||(card.climate_place?placeKey(card.climate_place):'');
  const weatherPlace=weatherPlaces.find(candidate=>placeKey(candidate)===preferredWeather)??weatherPlaces[0];
  const loadWeather=options.loadWeather!==false;
  const [aiReply,photoReply,weatherReply]=await Promise.allSettled([
    publicOnly?null:requestAi(),(whole||publicOnly)&&!card.cover?requestPhoto():null,
    loadWeather&&weatherPlace?requestClimate(weatherPlace):null,
  ]);
  const warnings=[];
  if(aiReply.status==='rejected'){
    warnings.push(aiReply.reason instanceof Error?aiReply.reason.message:'Не удалось получить ответ от ИИ.');
  }
  if(photoReply.status==='rejected') warnings.push('Подобрать обложку не удалось.');
  if(weatherReply.status==='rejected') warnings.push(`Не удалось загрузить погоду для места «${weatherPlace.name}».`);
  if(loadWeather&&!weatherPlace) warnings.push('Для погоды выберите населённый пункт или страну с координатами из подсказок.');
  const result=aiReply.status==='fulfilled'&&aiReply.value?aiReply.value:{draft:{}};
  const photo=photoReply.status==='fulfilled'?photoReply.value:null;
  const weather=weatherReply.status==='fulfilled'?weatherReply.value:null;
  const plan=result.season_plan;
  const months=(numbers:number[])=>fullMonths.filter((_,index)=>numbers.includes(index+1)).join(', ');
  return {
    ...result,warnings,
    aiStatus:aiReply.status==='rejected'?aiReply.reason?.status:undefined,
    aiFailed:aiReply.status==='rejected',
    draft:{...await enrich(result),...photo,
      ...(weather?{climate_place:weatherPlace}:{}),
      ...(weather||plan?{seasons:mergeClimate(card.seasons,weather?.seasons,plan)}:{}),
      ...(plan?{high_season:months(plan.high),low_season:months(plan.low),season_notes:plan.notes,season_sources:plan.sources}:{}),
      ...(chosen?{cities,days:duration}:{})},
    climate:weather?{place:weatherPlace,period:weather.period}:undefined,
  };
}

export function applyDraft(card:Card,value:Partial<Card>):Card {
  const budget=value.budget?[...value.budget,...card.budget.filter(entry=>entry.actual||!value.budget?.some(draft=>draft.category===entry.category))]:card.budget;
  const links=value.links?[...card.links,...newArticleLinks(card.links,value.links)]:card.links;
  return {...card,...value,...(value.cover?{cover_override:true}:{}),links,budget};
}

export function isLocationOnly(item:Destination){
  if(!cardPlaces(item).length||item.status!=='idea'||item.photos.length||item.ratings.length) return false;
  const oldName=item.name.trim().toLocaleLowerCase('ru');
  if(oldName&&![...item.countries,...item.cities].some(place=>place.name.toLocaleLowerCase('ru')===oldName)) return false;
  const base=blankCard();
  const geographic=new Set(['name','country','region','city','lat','lon','countries','cities','people','departure']);
  return (Object.keys(base) as (keyof Card)[]).every(key=>{
    if(geographic.has(key)) return true;
    if(key==='seasons') return item.seasons.every(entry=>entry.quality==='unknown'&&entry.temp===null&&!entry.rain);
    if(key==='season_sources') return !item.season_sources?.length;
    if(key==='journal'||key==='transport'){
      const current=item[key]??{};
      return Object.values(current).every(value=>Array.isArray(value)?!value.length:!value);
    }
    return JSON.stringify(item[key])===JSON.stringify(base[key]);
  });
}
