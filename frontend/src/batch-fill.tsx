import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {CalendarDays,Sparkles} from 'lucide-react';
import {Dialog} from './common';
import {ApiError,api,cardPlaces,categories,editCard,json,type Budget,type Card,type Destination} from './data';
import {applyDraft,fillDraft,isLocationOnly} from './fill';

type Operation='all'|'season_budget';
const titles={all:'Заполнить пустые карточки',season_budget:'Обновить сезонность и бюджет'};
const coreBudgetCategories=['flights','stay','food','transport'] as const;

function eligible(item:Destination,operation:Operation){
  return operation==='all'?isLocationOnly(item):cardPlaces(item).length>0&&(!item.season_sources?.length||budgetUpdate(item).needed);
}

function budgetUpdate(card:Card){
  const existing=new Set(card.budget.filter(row=>!row.actual).map(row=>row.category));
  return {
    needed:coreBudgetCategories.some(key=>!existing.has(key)),
    missing:(Object.keys(categories) as Budget['category'][]).filter(key=>!existing.has(key)&&(key!=='trip_total'||!existing.size)),
  };
}

export function BatchFill({items}:{items:Destination[]}){
  const client=useQueryClient();
  const availability=useQuery({queryKey:['ai'],queryFn:()=>api<{enabled:boolean;web_search:boolean}>('/ai')});
  const [operation,setOperation]=useState<Operation>();
  const [progress,setProgress]=useState<{title:string;number:number;total:number}>();
  const candidates=operation?items.filter(item=>eligible(item,operation)):[];
  const run=useMutation({mutationFn:async ({cards,section}:{cards:Destination[];section:Operation})=>{
    const results:{id:string;title:string;message:string;success:boolean}[]=[];
    let remaining=0;
    for(const [index,item] of cards.entries()){
      setProgress({title:item.title,number:index+1,total:cards.length});
      try{
        const current=await api<Destination>(`/destinations/${item.id}`);
        if(!eligible(current,section)){
          results.push({id:item.id,title:item.title,message:'Состояние карточки изменилось',success:false});
          continue;
        }
        const card=editCard(current);
        const full=section==='all';
        const updateBudget=budgetUpdate(card);
        const needsSeason=!card.season_sources?.length;
        const plan=full?'all':needsSeason&&updateBudget.needed?'season_budget':needsSeason?'seasons':'budget';
        const result=await fillDraft(card,plan,'',{
          loadWeather:full,preserveDays:!full,
          budgetCategories:!full&&updateBudget.needed?updateBudget.missing:undefined,
        });
        if(result.aiStatus===429){
          results.push({id:item.id,title:item.title,message:result.warnings?.[0]??'Лимит ИИ исчерпан',success:false});
          remaining=cards.length-index-1;
          break;
        }
        const budget=[...(result.draft.budget??[]),...(result.budget_estimates??[])]
          .filter(row=>full||updateBudget.needed&&updateBudget.missing.includes(row.category));
        const draft:Partial<Card>=full?{...result.draft}:{};
        if(!full&&needsSeason&&result.draft.season_sources?.length){
          const {seasons,season_sources,season_notes,high_season,low_season}=result.draft;
          Object.assign(draft,{seasons,season_sources,season_notes,high_season,low_season});
        }
        if(budget.length) draft.budget=budget;
        if(result.aiFailed||!Object.values(draft).some(value=>value!==undefined)){
          results.push({id:item.id,title:item.title,message:result.warnings?.[0]??'Нет новых данных для заполнения',success:false});
          continue;
        }
        const updated=applyDraft(card,draft);
        await api<Destination>(`/destinations/${item.id}`,json('PUT',{...updated,version:current.version}));
        const message=full?(result.warnings?.join(' ')||'Заполнена'):
          [draft.season_sources?.length?'Сезонность обновлена':'',budget.length?`Добавлено статей бюджета: ${budget.length}`:''].filter(Boolean).join(' · ');
        results.push({id:item.id,title:item.title,message,success:true});
      }catch(error){
        const message=error instanceof ApiError&&error.status===409?'Карточку изменили во время заполнения':
          error instanceof Error?error.message:'Не удалось заполнить';
        results.push({id:item.id,title:item.title,message,success:false});
      }
    }
    return {results,remaining};
  },onSettled:()=>client.invalidateQueries({queryKey:['destinations']})});

  if(!availability.data?.enabled||!availability.data.web_search) return null;
  const show=(section:Operation)=>{run.reset();setProgress(undefined);setOperation(section);};
  return <>
    <button type="button" className="button ghost batch-button" title={titles.all} onClick={()=>show('all')}>
      <Sparkles size={17}/> {titles.all}
    </button>
    <button type="button" className="button ghost batch-button" title={titles.season_budget} onClick={()=>show('season_budget')}>
      <CalendarDays size={17}/> {titles.season_budget}
    </button>
    {operation&&<Dialog title={titles[operation]} close={()=>{if(!run.isPending)setOperation(undefined);}}>
      {run.isPending&&progress?<p role="status">Карточка {progress.number} из {progress.total} · {progress.title}</p>
        :run.data?<div>
          <p>Сохранено карточек: {run.data.results.filter(item=>item.success).length} из {run.data.results.length+run.data.remaining}.</p>
          {run.data.remaining>0&&<p>Осталось обработать после восстановления лимита: {run.data.remaining}.</p>}
          <ul className="resource-list">{run.data.results.map(entry=><li key={entry.id}><b>{entry.title}</b><p>{entry.message}</p></li>)}</ul>
        </div>:<><p>{operation==='season_budget'?'Карточки с пробелами в сезонности или бюджете:':'Найдено карточек, где указано только место:'} <b>{candidates.length}</b></p>
          {operation==='season_budget'&&candidates.length>0&&<p>Добавим недостающие статьи расходов, включая ориентиры ИИ. Сезонность обновится в карточках без источников.</p>}
          {candidates.length>0&&<><p>По одной генерации OpenRouter на карточку. Результаты сохраняются автоматически. Оставьте страницу открытой до завершения.</p>
            <button className="button primary" type="button" disabled={run.isPending} onClick={()=>run.mutate({cards:candidates,section:operation})}>{operation==='season_budget'?'Начать обновление':'Начать заполнение'}</button>
          </>}
        </>}
    </Dialog>}
  </>;
}
