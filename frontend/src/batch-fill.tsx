import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {CalendarDays,Sparkles} from 'lucide-react';
import {Dialog} from './common';
import {ApiError,api,cardPlaces,editCard,json,type Destination} from './data';
import {applyDraft,fillDraft,isLocationOnly} from './fill';

type Operation='all'|'seasons';
const titles={all:'Заполнить пустые карточки',seasons:'Обновить сезонность'};

function eligible(item:Destination,operation:Operation){
  return operation==='all'?isLocationOnly(item):cardPlaces(item).length>0&&!isLocationOnly(item)&&!item.season_sources?.length;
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
        const result=await fillDraft(card,section,'',{loadWeather:section==='all'});
        if(result.aiStatus===429){
          results.push({id:item.id,title:item.title,message:result.warnings?.[0]??'Лимит ИИ исчерпан',success:false});
          remaining=cards.length-index-1;
          break;
        }
        const hasDraft=section==='seasons'?Boolean(result.draft.season_sources?.length):
          Object.values(result.draft).some(value=>value!==undefined);
        if(result.aiFailed||!hasDraft){
          results.push({id:item.id,title:item.title,message:result.warnings?.[0]??(section==='seasons'?
            'Не удалось определить сезонность по статьям':'Данных для заполнения мало'),success:false});
          continue;
        }
        const updated=applyDraft(card,result.draft);
        await api<Destination>(`/destinations/${item.id}`,json('PUT',{...updated,version:current.version}));
        results.push({id:item.id,title:item.title,message:result.warnings?.join(' ')||(section==='seasons'?'Сезонность обновлена':'Заполнена'),success:true});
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
    <button type="button" className="button ghost batch-button" title={titles.seasons} onClick={()=>show('seasons')}>
      <CalendarDays size={17}/> {titles.seasons}
    </button>
    {operation&&<Dialog title={titles[operation]} close={()=>{if(!run.isPending)setOperation(undefined);}}>
      {run.isPending&&progress?<p role="status">Карточка {progress.number} из {progress.total} · {progress.title}</p>
        :run.data?<div>
          <p>Сохранено карточек: {run.data.results.filter(item=>item.success).length} из {run.data.results.length+run.data.remaining}.</p>
          {run.data.remaining>0&&<p>Осталось обработать после восстановления лимита: {run.data.remaining}.</p>}
          <ul className="resource-list">{run.data.results.map(entry=><li key={entry.id}><b>{entry.title}</b><p>{entry.message}</p></li>)}</ul>
        </div>:<><p>{operation==='seasons'?'Заполненных карточек без источников сезонности:':'Найдено карточек, где указано только место:'} <b>{candidates.length}</b></p>
          {operation==='seasons'&&candidates.length>0&&<p>Обновятся оценки месяцев, объяснения сезонности и ссылки на статьи.</p>}
          {candidates.length>0&&<><p>По одной генерации OpenRouter на карточку. Результаты сохраняются автоматически. Оставьте страницу открытой до завершения.</p>
            <button className="button primary" type="button" disabled={run.isPending} onClick={()=>run.mutate({cards:candidates,section:operation})}>{operation==='seasons'?'Начать обновление':'Начать заполнение'}</button>
          </>}
        </>}
    </Dialog>}
  </>;
}
