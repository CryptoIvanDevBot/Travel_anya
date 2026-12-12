import {useEffect,useState} from 'react';
import {useQueries,useQuery} from '@tanstack/react-query';
import {Plus,X} from 'lucide-react';
import {ErrorText,Field} from './common';
import {api,type Card,type Place} from './data';

const manual=(name:string):Place=>({name,code:'',country:'',lat:null,lon:null,id:''});
const normalized=(value:string)=>value.trim().toLocaleLowerCase('ru').replaceAll('ё','е');
const matches=(name:string,query:string)=>normalized(name).includes(normalized(query));
export const placeKey=(place:Place)=>place.id||`${place.code}:${normalized(place.name)}`;
const citiesUrl=(q:string,codes:string[]=[])=>{
  const params=new URLSearchParams({q});
  codes.forEach(code=>params.append('country',code));
  return `/places/cities?${params}`;
};

function Picker({label,value,options,matchValue,query,changeQuery,change,loading,max}:{
  label:string;value:Place[];options:Place[];matchValue?:Place;query:string;changeQuery:(value:string)=>void;
  change:(value:Place[])=>void;loading?:boolean;max:number;
}){
  const [open,setOpen]=useState(false);
  const add=(place:Place)=>{
    if(!value.some(item=>placeKey(item)===placeKey(place))&&value.length<max) change([...value,place]);
    changeQuery('');setOpen(false);
  };
  const submit=()=>{
    if(!query.trim()) return;
    const exact=options.filter(item=>normalized(item.name)===normalized(query));
    if(exact.length>1&&!matchValue){setOpen(true);return;}
    add(matchValue??exact[0]??manual(query.trim()));
  };
  const visible=options.filter(item=>!value.some(saved=>placeKey(saved)===placeKey(item)));
  return <div className="place-picker">
    <Field label={label}>
      <input value={query} maxLength={150} autoComplete="off" disabled={value.length>=max}
        placeholder="Выберите или введите название" onFocus={()=>setOpen(true)}
        onBlur={()=>setOpen(false)} onChange={event=>{changeQuery(event.target.value);setOpen(true);}}
        onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();if(!loading)submit();}if(event.key==='Escape'){event.stopPropagation();setOpen(false);}}}/>
    </Field>
    <div className="pill-row">{value.map(place=><span className="pill" key={placeKey(place)}>{place.name}
      <button className="bare" type="button" aria-label={`Убрать ${place.name}`} onClick={()=>change(value.filter(item=>placeKey(item)!==placeKey(place)))}><X size={14}/></button>
    </span>)}</div>
    {open&&visible.length>0&&<ul className="place-options" aria-label={`Варианты: ${label}`}>
      {visible.slice(0,20).map(place=><li key={placeKey(place)}><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>add(place)}>{place.name}{place.country&&<small>{place.country}</small>}</button></li>)}
    </ul>}
    {query.trim()&&<button type="button" className="button ghost small" disabled={loading||value.length>=max} onMouseDown={event=>event.preventDefault()} onClick={submit}><Plus size={15}/> Добавить «{query.trim()}»</button>}
  </div>;
}

export function Geography({card,change}:{card:Card;change:(field:'countries'|'cities',value:Place[])=>void}){
  const [countryQuery,setCountryQuery]=useState('');
  const [cityQuery,setCityQuery]=useState('');
  const [settled,setSettled]=useState('');
  useEffect(()=>{
    const timer=window.setTimeout(()=>setSettled(cityQuery.trim()),260);
    return ()=>window.clearTimeout(timer);
  },[cityQuery]);
  const countryData=useQuery({queryKey:['place-countries'],queryFn:()=>api<Place[]>('/places/countries'),staleTime:Infinity});
  const codes=card.countries.map(place=>place.code).filter(Boolean);
  const lowerCity=settled.toLocaleLowerCase('ru');
  const cityData=useQuery({queryKey:['place-cities',lowerCity,codes],queryFn:()=>api<Place[]>(citiesUrl(settled,codes)),enabled:settled.length>=2,staleTime:900000});
  const citySearches=useQueries({queries:card.cities.filter(place=>!place.code&&place.name.length>=2).map(place=>({
    queryKey:['place-cities',place.name.toLocaleLowerCase('ru'),[]],
    queryFn:()=>api<Place[]>(citiesUrl(place.name)),staleTime:900000,
  }))});
  const cityCodes=new Set(card.cities.map(place=>place.code).filter(Boolean));
  const names=new Set(card.cities.map(place=>normalized(place.name)));
  for(const lookup of citySearches){
    for(const place of lookup.data??[]) if(names.has(normalized(place.name))) cityCodes.add(place.code);
  }
  const countries=countryData.data??[];
  const eligibleCountries=countries.filter(place=>(!card.cities.length||cityCodes.has(place.code))&&matches(place.name,countryQuery));
  const exactCountry=eligibleCountries.find(place=>normalized(place.name)===normalized(countryQuery));
  const resultCities=settled===cityQuery.trim()?cityData.data??[]:[];
  return <div className="form-grid geography wide">
    <Picker label="Страна" value={card.countries} options={eligibleCountries}
      matchValue={exactCountry} query={countryQuery} changeQuery={setCountryQuery} change={value=>change('countries',value)} max={20}/>
    <Picker label="Город" value={card.cities} options={resultCities}
      query={cityQuery} changeQuery={setCityQuery} change={value=>change('cities',value)} max={30}
      loading={cityQuery.trim().length>=2&&(settled!==cityQuery.trim()||cityData.isFetching)}/>
    <ErrorText error={countryData.error??cityData.error}/>
  </div>;
}
