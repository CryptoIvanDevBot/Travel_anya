import {useState,type FormEvent} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {Copy, Download, Link2, Plus, Save, Trash2, Upload} from 'lucide-react';
import {Avatar,Dialog,ErrorText,Field,PageTitle,Skeleton} from './common';
import {api,json,type Settings as Preferences,type User} from './data';

function Account({user}:{user:User}){
  const [name,setName]=useState(user.name);
  const [avatar,setAvatar]=useState(user.avatar);
  const [oldPassword,setOldPassword]=useState('');
  const [newPassword,setNewPassword]=useState('');
  const client=useQueryClient();
  const profile=useMutation({mutationFn:()=>api<User>('/users/me',json('PUT',{name,avatar})),onSuccess:data=>{client.setQueryData(['me'],data);void client.invalidateQueries({queryKey:['members']});}});
  const password=useMutation({mutationFn:()=>api('/auth/password',json('PUT',{current:oldPassword,password:newPassword})),onSuccess:()=>{setOldPassword('');setNewPassword('');}});
  return <section className="panel content-panel"><h2>Профиль</h2><div className="account-title"><Avatar user={user} size={52}/><div><b>{user.name}</b><p className="muted">@{user.login}</p></div></div>
    <form className="form-grid" onSubmit={event=>{event.preventDefault();profile.mutate();}}>
      <Field label="Имя"><input value={name} onChange={event=>setName(event.target.value)} required maxLength={100}/></Field>
      <Field label="Ссылка на аватар"><input value={avatar} onChange={event=>setAvatar(event.target.value)} type="url"/></Field>
      <button className="button primary" disabled={profile.isPending}><Save size={17}/> Сохранить профиль</button>
    </form><ErrorText error={profile.error}/>{profile.isSuccess&&<p className="message success" role="status">Профиль сохранён.</p>}
    <h3>Пароль</h3><form className="form-grid" onSubmit={event=>{event.preventDefault();password.mutate();}}>
      <Field label="Текущий пароль"><input value={oldPassword} onChange={event=>setOldPassword(event.target.value)} type="password" autoComplete="current-password" required/></Field>
      <Field label="Новый пароль"><input value={newPassword} onChange={event=>setNewPassword(event.target.value)} type="password" autoComplete="new-password" minLength={12} maxLength={128} required/></Field>
      <button className="button ghost" disabled={password.isPending}>Изменить пароль</button>
    </form><ErrorText error={password.error}/>{password.isSuccess&&<p className="message success" role="status">Пароль изменён.</p>}
  </section>;
}
type Rate={code:string;value:string;date:string};
function WorkspaceSettings({user,initial}:{user:User;initial:Preferences}){
  const owner=user.role==='owner';
  const client=useQueryClient();
  const [state,setState]=useState(initial);
  const [rates,setRates]=useState<Rate[]>(Object.entries(initial.rates).map(([code,entry])=>({code,...entry})));
  const [copied,setCopied]=useState(false);
  const members=useQuery({queryKey:['members'],queryFn:()=>api<Pick<User,'id'|'name'|'role'>[]>('/workspaces/current')});
  const save=useMutation({
    mutationFn:()=>api<Preferences>('/settings',json('PUT',{...state,rates:Object.fromEntries(rates.map(({code,...entry})=>[code.toUpperCase(),entry]))})),
    onSuccess:data=>{client.setQueryData(['settings'],data);void client.invalidateQueries({queryKey:['destinations']});void client.invalidateQueries({queryKey:['ai']});void client.invalidateQueries({queryKey:['me']});},
  });
  const fetchRates=useMutation({mutationFn:()=>api<Preferences['rates']>('/settings/rates'),onSuccess:data=>setRates(current=>Object.entries({...Object.fromEntries(current.map(({code,...entry})=>[code,entry])),...data}).map(([code,entry])=>({code,...entry})))});
  const invitation=useMutation({mutationFn:()=>api<{url:string;code:string;expires:string}>('/invitations',json('POST')),onSuccess:()=>setCopied(false)});
  const copy=async()=>{try{await navigator.clipboard.writeText(invitation.data?.url??'');setCopied(true);}catch{setCopied(false);}};
  const submit=(event:FormEvent)=>{event.preventDefault();save.mutate();};
  const editRate=(index:number,patch:Partial<Rate>)=>setRates(items=>items.map((entry,position)=>position===index?{...entry,...patch}:entry));
  return <section className="panel content-panel"><h2>Совместное пространство</h2>
    <div className="participants">{members.data?.map(member=><span className="pill" key={member.id}>{member.name} · {member.role==='owner'?'Владелец':'Участник'}</span>)}</div>
    <ErrorText error={members.error??invitation.error}/>
    {owner&&<><button className="button ghost" onClick={()=>invitation.mutate()} disabled={invitation.isPending}><Link2 size={17}/> Создать приглашение</button>
      {invitation.data&&<div className="invite-box"><p>Ссылка действует 3 дня и открывает регистрацию одного участника.</p><Field label="Ссылка-приглашение"><input value={invitation.data.url} readOnly onFocus={event=>event.target.select()}/></Field><button className="button ghost small" onClick={()=>void copy()}><Copy size={16}/> {copied?'Скопировано':'Копировать'}</button></div>}</>}
    <form onSubmit={submit}><fieldset disabled={!owner||save.isPending}>
      <div className="form-grid">
        <Field label="Название пространства"><input value={state.name} onChange={event=>setState({...state,name:event.target.value})} required maxLength={100}/></Field>
        <Field label="Город отправления по умолчанию"><input value={state.departure} onChange={event=>setState({...state,departure:event.target.value})} required/></Field>
        <Field label="Число путешественников"><input type="number" min={1} max={100} value={state.people} onChange={event=>setState({...state,people:Number(event.target.value)})} required/></Field>
        <label className="check"><input type="checkbox" checked={state.ai} onChange={event=>setState({...state,ai:event.target.checked})}/> Разрешить генерацию с ИИ, если провайдер настроен</label>
      </div>
      <h3>Курсы валют</h3><p className="muted">Укажите стоимость одной единицы валюты в рублях. RUB рассчитывается автоматически.</p>
      <div className="rate-list">{rates.map((rate,index)=><div className="rate-row" key={index}><Field label="Код"><input value={rate.code} onChange={event=>editRate(index,{code:event.target.value.toUpperCase()})} required pattern="[A-Z]{3}"/></Field><Field label="Рублей за единицу"><input type="number" min="0.00000001" step="0.00000001" value={rate.value} onChange={event=>editRate(index,{value:event.target.value})} required/></Field><Field label="Дата курса"><input type="date" value={rate.date} onChange={event=>editRate(index,{date:event.target.value})} required/></Field>{owner&&<button type="button" className="icon-btn danger" aria-label="Удалить курс" onClick={()=>setRates(rates.filter((_,position)=>position!==index))}><Trash2 size={17}/></button>}</div>)}</div>
      {owner&&<><div className="title-actions"><button type="button" className="button ghost" onClick={()=>setRates([...rates,{code:'',value:'',date:new Date().toISOString().slice(0,10)}])}><Plus size={16}/> Добавить курс</button><button type="button" className="button ghost" onClick={()=>fetchRates.mutate()} disabled={fetchRates.isPending}>{fetchRates.isPending?'Загружаем…':'Загрузить курсы ЦБ'}</button></div><ErrorText error={fetchRates.error}/><button className="button primary section-submit"><Save size={17}/> Сохранить настройки</button></>}
    </fieldset></form>
    <ErrorText error={save.error}/>{save.isSuccess&&<p className="message success" role="status">Настройки сохранены.</p>}
  </section>;
}

function Exports(){
  const [file,setFile]=useState<File|null>(null);
  const [result,setResult]=useState('');
  const client=useQueryClient();
  const download=useMutation({mutationFn:async (kind:string)=>{
    const response=await fetch(`/api/v1/export/${kind}`);
    if(!response.ok) throw new Error('Экспорт недоступен. Проверьте сессию и попробуйте ещё раз.');
    const blob=await response.blob();
    const url=URL.createObjectURL(blob);
    const anchor=document.createElement('a');anchor.href=url;anchor.download=kind==='zip'?'adventure-data.zip':kind==='json'?'adventure.json':`${kind}.csv`;
    anchor.click();window.setTimeout(()=>URL.revokeObjectURL(url),2000);
  }});
  const imported=useMutation({mutationFn:async ()=>{
    if(!file||file.size>40*1024*1024) throw new Error('Размер файла должен быть до 40 МБ.');
    return api<{created:string[];skipped_photos:number}>('/import',{method:'POST',body:await file.text()});
  },onSuccess:data=>{setResult(`Добавлено направлений: ${data.created.length}.${data.skipped_photos?` Недоступных локальных фотографий: ${data.skipped_photos}.`:''}`);setFile(null);void client.invalidateQueries({queryKey:['destinations']});}});
  return <section className="panel content-panel"><h2>Экспорт и импорт</h2><div className="title-actions">{Object.entries({json:'JSON направлений',destinations:'CSV направлений',budget:'CSV бюджета',zip:'ZIP с фотографиями'}).map(([key,title])=><button className="button ghost" key={key} disabled={download.isPending} onClick={()=>download.mutate(key)}><Download size={17}/>{title}</button>)}</div>
    <ErrorText error={download.error}/><p className="muted">Импорт из JSON создаёт новые карточки в текущем пространстве.</p>
    <label className="button primary upload-button"><Upload size={17}/> Импортировать JSON<input type="file" accept=".json,application/json" aria-label="Импортировать JSON" onChange={event=>{setFile(event.target.files?.[0]??null);event.target.value='';}}/></label>
    {result&&<p className="message success" role="status">{result}</p>}
    {file&&<Dialog title="Импортировать направления?" close={()=>setFile(null)}><p>{file.name} · существующие карточки сохранятся.</p><button className="button primary" onClick={()=>imported.mutate()} disabled={imported.isPending}>Импортировать</button><ErrorText error={imported.error}/></Dialog>}
  </section>;
}
export default function Settings({user}:{user:User}){
  const settings=useQuery({queryKey:['settings'],queryFn:()=>api<Preferences>('/settings')});
  return <><PageTitle title="Настройки" description="Аккаунт, участники и данные ваших путешествий."/><div className="detail-sections">
    <Account user={user}/><ErrorText error={settings.error}/>{settings.isPending?<Skeleton/>:settings.data&&<WorkspaceSettings user={user} initial={settings.data}/>}
    <Exports/>
    <section className="panel content-panel"><h2>Установить приложение</h2><p><b>iPhone</b> · откройте в Safari, нажмите «Поделиться», затем «На экран Домой».</p><p><b>Android</b> · откройте меню Chrome и выберите «Установить приложение» или «Добавить на главный экран».</p><p><a className="text-link" href="/licenses/images.html">Фотографии и шрифты</a></p></section>
  </div></>;
}
