import {useState} from 'react';
import {Link} from 'react-router-dom';
import {Check, GitCompareArrows, X} from 'lucide-react';
import {Empty,ErrorText,PageTitle,Skeleton,StatusChip} from './common';
import {CardImage,FilterControls} from './library';
import {budgetLabel,countriesFor,criteria,fullMonths,initialFilters,months,quality,rub,seasonLabel,useList,type Destination,type Vote} from './data';

const ratingFormat=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const ratingCriteria=Object.keys(criteria) as (keyof Vote)[];

export function Calendar(){
  const [filters,setFilters]=useState(initialFilters);
  const [mobileMonth,setMobileMonth]=useState(new Date().getMonth()+1);
  const all=useList();
  const items=useList(filters);
  const rows=items.data??[];
  const renderMonth=(index:number)=>{const entry=(item:Destination)=>item.seasons[index];return <div className="mobile-calendar">
    {rows.filter(item=>['good','okay'].includes(entry(item).quality)).map(item=><Link className="calendar-mobile-item panel" key={item.id} to={`/destinations/${item.id}`}><b>{item.title}</b><span>{quality[entry(item).quality]}{entry(item).temp!==null?` · ${entry(item).temp}°C`:''}</span><StatusChip value={item.status}/></Link>)}
    {!rows.some(item=>['good','okay'].includes(entry(item).quality))&&<Empty title="На этот месяц пока нет направлений"/>}
  </div>;};
  return <><PageTitle title="Календарь сезонности" description="Сравните, в какие месяцы лучше ехать в каждое место."/>
    <FilterControls filters={filters} set={setFilters} entries={all.data??[]} mode="calendar"/>
    <div className="map-legend">{Object.entries(quality).map(([key,title])=><span key={key} className={`pill quality-${key}`}>{title}</span>)}</div>
    <label className="field calendar-select"><span>Месяц</span><select value={filters.month||String(mobileMonth)} onChange={event=>{setMobileMonth(Number(event.target.value)||new Date().getMonth()+1);setFilters({...filters,month:event.target.value});}}><option value="">Все месяцы</option>{fullMonths.map((month,index)=><option key={month} value={index+1}>{month}</option>)}</select></label>
    <ErrorText error={items.error}/>{items.isPending?<Skeleton/>:<>
      <div className="season-table panel"><table><thead><tr><th>Направление</th>{months.map((month,index)=><th key={month}><button className={filters.month===String(index+1)?'current':''} aria-label={fullMonths[index]} onClick={()=>setFilters({...filters,month:filters.month===String(index+1)?'':String(index+1)})}>{month}</button></th>)}</tr></thead>
      <tbody>{rows.map(item=><tr key={item.id}><th><Link to={`/destinations/${item.id}`}>{item.title}</Link></th>{item.seasons.map((entry,index)=><td key={index}><span className={`quality-${entry.quality}`} title={`${quality[entry.quality]}${entry.rain?` · ${entry.rain}`:''}`} aria-label={quality[entry.quality]}>{entry.temp!==null?`${entry.temp}°`:'·'}</span></td>)}</tr>)}</tbody></table>
      {!rows.length&&<Empty title="Подходящих направлений пока нет"/>}</div>
      {renderMonth(Number(filters.month||mobileMonth)-1)}
    </>}
  </>;
}

export function Compare({selection,toggle,clear}:{selection:string[];toggle:(id:string)=>void;clear:()=>void}){
  const list=useList();
  const entries=list.data??[];
  const picked=selection.map(id=>entries.find(item=>item.id===id)).filter((item):item is Destination=>Boolean(item));
  const cheapest=(values:(number|null)[])=>{const valid=values.filter((value):value is number=>value!==null);return valid.length>1&&Math.min(...valid)!==Math.max(...valid)?Math.min(...valid):null;};
  const get=(item:Destination,key:'flights'|'stay')=>item.totals.missing.length||item.totals.missing_days?null:item.totals.person_categories[key]===undefined?null:Number(item.totals.person_categories[key]);
  const amount=(item:Destination)=>item.totals.missing.length||item.totals.missing_days||!item.budget.some(entry=>!entry.actual)?null:Number(item.totals.person);
  const minimum=cheapest(picked.map(amount)), flight=cheapest(picked.map(item=>get(item,'flights'))), stay=cheapest(picked.map(item=>get(item,'stay')));
  const currency=(value:number|null)=>value===null?'—':rub(value);
  return <><PageTitle title="Сравнение направлений" description="Выберите от двух до четырёх мест и сопоставьте условия поездки." action={selection.length>0&&<button className="button ghost" onClick={clear}><X size={17}/> Сбросить выбор</button>}/>
    <ErrorText error={list.error}/>{list.isPending?<Skeleton/>:<>
      <div className="panel compare-pick"><h2>Выбранные направления · {picked.length}/4</h2><div className="pill-row">{entries.map(item=><button key={item.id} className={`button ghost small ${selection.includes(item.id)?'selected':''}`} aria-pressed={selection.includes(item.id)} disabled={selection.length>=4&&!selection.includes(item.id)} onClick={()=>toggle(item.id)}>{selection.includes(item.id)&&<Check size={15}/>} {item.title}</button>)}</div></div>
      {picked.length<2?<Empty title="Выберите ещё направления"><p>Отметьте карточки выше или в библиотеке.</p><Link className="button ghost" to="/"><GitCompareArrows size={17}/> Открыть библиотеку</Link></Empty>:
      <div className="compare-grid">{picked.map(item=><article className="destination-card" key={item.id}><CardImage item={item}/><div className="card-body"><h2><Link to={`/destinations/${item.id}`}>{item.title}</Link></h2><StatusChip value={item.status}/>
        <dl className="compare-data">
          <div><dt>Страна</dt><dd>{countriesFor(item).join(', ')||'—'}</dd></div>
          <div className={minimum!==null&&amount(item)===minimum?'best':''}><dt>Общий бюджет</dt><dd>{budgetLabel(item)}</dd></div>
          <div className={flight!==null&&get(item,'flights')===flight?'best':''}><dt>Перелёт</dt><dd>{currency(get(item,'flights'))}</dd></div>
          <div className={stay!==null&&get(item,'stay')===stay?'best':''}><dt>Проживание</dt><dd>{currency(get(item,'stay'))}</dd></div>
          <div><dt>Продолжительность</dt><dd>{item.days!==null?`${item.days} дн.`:'—'}</dd></div>
          <div><dt>Лучший сезон</dt><dd>{seasonLabel(item)}</dd></div>
          <div><dt>Температура</dt><dd>{item.seasons.flatMap((entry,index)=>entry.temp===null?[]:[`${months[index]} ${entry.temp}°`]).join(' · ')||'—'}</dd></div>
          <div><dt>Тип отдыха</dt><dd>{item.types.join(', ')||'—'}</dd></div>
          <div><dt>Виза</dt><dd>{item.transport.visa||'—'}{item.transport.verify_visa&&' · проверить'}</dd></div>
          <div><dt>Время в пути</dt><dd>{item.transport.travel_time||'—'}</dd></div>
          <div><dt>Места</dt><dd>{item.attractions.map(spot=>spot.name).join(', ')||'—'}</dd></div>
          <div><dt>Итоговая оценка</dt><dd>{item.score===null?'—':`${ratingFormat.format(item.score)}/10`}</dd></div>
          <div><dt>Оценки участников</dt><dd>{item.ratings.map(vote=>{
            const average=ratingCriteria.reduce((sum,key)=>sum+vote[key],0)/ratingCriteria.length;
            return `${vote.name} ${ratingFormat.format(average)}/10`;
          }).join(' · ')||'—'}</dd></div>
        </dl></div></article>)}</div>}
    </>}</>;
}
