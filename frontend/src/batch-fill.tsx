import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {Sparkles} from 'lucide-react';
import {Dialog} from './common';
import {ApiError,api,editCard,json,type Destination} from './data';
import {applyDraft,fillDraft,isLocationOnly} from './fill';

export function BatchFill({items}:{items:Destination[]}){
  const client=useQueryClient();
  const availability=useQuery({queryKey:['ai'],queryFn:()=>api<{enabled:boolean;web_search:boolean}>('/ai')});
  const [open,setOpen]=useState(false);
  const [progress,setProgress]=useState<{title:string;number:number;total:number}>();
  const candidates=items.filter(isLocationOnly);
  const run=useMutation({mutationFn:async (cards:Destination[])=>{
    const results:{id:string;title:string;message:string;success:boolean}[]=[];
    let remaining=0;
    for(const [index,item] of cards.entries()){
      setProgress({title:item.title,number:index+1,total:cards.length});
      try{
        const current=await api<Destination>(`/destinations/${item.id}`);
        if(!isLocationOnly(current)){
          results.push({id:item.id,title:item.title,message:'Уже заполнена',success:false});
          continue;
        }
        const card=editCard(current);
        const result=await fillDraft(card,'all');
        if(result.aiStatus===429){
          results.push({id:item.id,title:item.title,message:result.warnings?.[0]??'Лимит ИИ исчерпан',success:false});
          remaining=cards.length-index-1;
          break;
        }
        if(result.aiFailed||!Object.values(result.draft).some(value=>value!==undefined)){
          results.push({id:item.id,title:item.title,message:result.warnings?.[0]??'Данных для заполнения мало',success:false});
          continue;
        }
        const updated=applyDraft(card,result.draft);
        await api<Destination>(`/destinations/${item.id}`,json('PUT',{...updated,version:current.version}));
        results.push({id:item.id,title:item.title,message:result.warnings?.join(' ')||'Заполнена',success:true});
      }catch(error){
        const message=error instanceof ApiError&&error.status===409?'Карточку изменили во время заполнения':
          error instanceof Error?error.message:'Не удалось заполнить';
        results.push({id:item.id,title:item.title,message,success:false});
      }
    }
    return {results,remaining};
  },onSettled:()=>client.invalidateQueries({queryKey:['destinations']})});

  if(!availability.data?.enabled||!availability.data.web_search) return null;
  return <>
    <button type="button" className="button ghost batch-button" title="Заполнить пустые карточки" onClick={()=>{run.reset();setProgress(undefined);setOpen(true);}}>
      <Sparkles size={17}/> Заполнить пустые карточки
    </button>
    {open&&<Dialog title="Заполнить пустые карточки" close={()=>{if(!run.isPending)setOpen(false);}}>
      {run.isPending&&progress?<p role="status">Карточка {progress.number} из {progress.total} · {progress.title}</p>
        :run.data?<div>
          <p>Сохранено карточек: {run.data.results.filter(item=>item.success).length} из {run.data.results.length+run.data.remaining}.</p>
          {run.data.remaining>0&&<p>Осталось обработать после восстановления лимита: {run.data.remaining}.</p>}
          <ul className="resource-list">{run.data.results.map(entry=><li key={entry.id}><b>{entry.title}</b><p>{entry.message}</p></li>)}</ul>
        </div>:<><p>Найдено карточек, где указано только место: <b>{candidates.length}</b>.</p>
          {candidates.length>0&&<><p>По одной генерации OpenRouter на карточку. Результаты сохраняются автоматически. Оставьте страницу открытой до завершения.</p>
            <button className="button primary" type="button" disabled={run.isPending} onClick={()=>run.mutate(candidates)}>Начать заполнение</button>
          </>}
        </>}
    </Dialog>}
  </>;
}
