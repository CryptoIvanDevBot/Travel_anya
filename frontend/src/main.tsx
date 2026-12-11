import {lazy,Suspense,useEffect,useRef,useState,type FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider,useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {BrowserRouter,Link,NavLink,Navigate,Route,Routes,useLocation,useNavigate} from 'react-router-dom';
import {ArrowRight, BookOpen, CalendarDays, ChevronDown, Compass, GitCompareArrows, Heart, History as HistoryIcon, LogOut, Map, Menu, Plus, Settings as SettingsIcon, Trash2, WifiOff} from 'lucide-react';
import {Avatar,Brand,ErrorText,Field,PageTitle,Skeleton} from './common';
import {ApiError,api,json,useLive,useStored,type User} from './data';
import {Library} from './library';
import {Calendar,Compare} from './planning';
import './style.css';

const World=lazy(()=>import('./world'));
const Detail=lazy(()=>import('./detail'));
const Editor=lazy(()=>import('./editor'));
const Settings=lazy(()=>import('./settings'));
const History=lazy(()=>import('./detail').then(module=>({default:module.History})));
const query=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:15000},mutations:{retry:false}}});

function Login(){
  const client=useQueryClient();
  const navigate=useNavigate();
  const setup=useQuery({queryKey:['setup'],queryFn:()=>api<{first:boolean;preview:boolean}>('/auth/setup',{},false)});
  const [invite]=useState(()=>new URLSearchParams(location.hash.slice(1)).get('invite')??'');
  const [manual,setManual]=useState(Boolean(invite));
  const [mode,setMode]=useState<'login'|'register'>(invite?'register':'login');
  const [login,setLogin]=useState('');
  const [password,setPassword]=useState('');
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [token,setToken]=useState(invite);
  const first=Boolean(setup.data?.first);
  const register=mode==='register'||first;
  const finish=(user:User)=>{client.removeQueries({predicate:entry=>entry.queryKey[0]!=='me'});client.setQueryData(['me'],user);navigate('/',{replace:true});};
  const mutation=useMutation({mutationFn:()=>api<User>(register?'/auth/register':'/auth/login',json('POST',register?{login,password,name,email,...(first?{setup:token}:{invite:token})}:{login,password}),false),onSuccess:finish});
  const demo=useMutation({mutationFn:()=>api<User>('/auth/preview',json('POST'),false),onSuccess:finish});
  const demoStarted=useRef(false);
  useEffect(()=>{
    if(setup.data?.preview&&!manual&&!demoStarted.current&&!sessionStorage.getItem('ona-preview-logout')){
      demoStarted.current=true;
      demo.mutate();
    }
  },[setup.data?.preview,manual,demo.mutate]);
  const submit=(event:FormEvent)=>{event.preventDefault();mutation.mutate();};
  return <main className="auth-page"><section className="auth-form"><Brand/><div className="auth-content"><span className="auth-symbol"><Compass size={27}/></span>
    <h1>{first?'Начнём путешествие':register?'Присоединиться':'Ваши путешествия'}</h1>
    <p>{first?'Создайте первый аккаунт и своё пространство.':register?'Создайте свой аккаунт по приглашению.':'Войдите, чтобы планировать следующую поездку вместе.'}</p>
    <ErrorText error={setup.error??mutation.error??demo.error}/>
    {setup.isPending||demo.isPending?<p className="message" role="status">Открываем пространство…</p>:<form onSubmit={submit}>
      {register&&<Field label="Имя"><input autoComplete="name" value={name} onChange={event=>setName(event.target.value)} maxLength={100} required/></Field>}
      <Field label={register?'Логин':'Логин или почта'}><input value={login} onChange={event=>setLogin(event.target.value)} autoComplete="username" required pattern={register?String.raw`[A-Za-z0-9_.\-]{3,64}`:undefined}/></Field>
      {register&&<Field label="Почта (необязательно)"><input type="email" autoComplete="email" value={email} onChange={event=>setEmail(event.target.value)}/></Field>}
      <Field label="Пароль"><input type="password" value={password} onChange={event=>setPassword(event.target.value)} autoComplete={register?'new-password':'current-password'} minLength={register?12:1} maxLength={128} required/></Field>
      {register&&<Field label={first?'Код первоначальной настройки':'Код приглашения'}><input type="password" value={token} onChange={event=>setToken(event.target.value)} autoComplete="off" required/></Field>}
      <button className="button primary auth-submit" disabled={mutation.isPending}>{register?'Создать аккаунт':'Войти'} <ArrowRight size={18}/></button>
    </form>}
    {!first&&!setup.isPending&&<div className="auth-extra"><button className="bare text-link" onClick={()=>{setManual(true);setMode(register?'login':'register');mutation.reset();}}>{register?'Уже есть аккаунт? Войти':'Есть приглашение?'}</button>{setup.data?.preview&&<button className="bare text-link" onClick={()=>demo.mutate()}>Открыть демо</button>}</div>}
  </div></section><aside className="auth-landscape"><div><Compass size={44} strokeWidth={1.3}/><h2>Куда поедем дальше?</h2><p>Места, о которых мечтаете. Поездки, которые ждут.</p></div></aside></main>;
}

const navigation=[
  {to:'/',title:'Направления',icon:Compass},{to:'/map',title:'Карта мира',icon:Map},{to:'/calendar',title:'Сезонность',icon:CalendarDays},
  {to:'/compare',title:'Сравнение',icon:GitCompareArrows},{to:'/favorites',title:'Избранное',icon:Heart},{to:'/journal',title:'Журнал поездок',icon:BookOpen},
];
const manage=[{to:'/history',title:'История изменений',icon:HistoryIcon},{to:'/trash',title:'Корзина',icon:Trash2},{to:'/settings',title:'Настройки',icon:SettingsIcon}];

function Workspace({user}:{user:User}){
  const [selected,setSelected]=useStored<string[]>(`ona-compare-${user.id}`,[]);
  const [profile,setProfile]=useState(false);
  const [message,setMessage]=useState('');
  const [offline,setOffline]=useState(!navigator.onLine);
  const client=useQueryClient();
  const navigate=useNavigate();
  const location=useLocation();
  useLive(true);
  useEffect(()=>{
    const update=()=>setOffline(!navigator.onLine);
    window.addEventListener('online',update);window.addEventListener('offline',update);
    return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};
  },[]);
  useEffect(()=>{window.scrollTo(0,0);setProfile(false);},[location.pathname]);
  const logout=useMutation({mutationFn:()=>api('/auth/logout',json('POST'),false),onSuccess:()=>{
    sessionStorage.setItem('ona-preview-logout','1');
    client.removeQueries({predicate:entry=>entry.queryKey[0]!=='me'});client.setQueryData(['me'],null);navigate('/login',{replace:true});
  }});
  const toggle=(id:string)=>{if(selected.includes(id))setSelected(selected.filter(value=>value!==id));else if(selected.length<4)setSelected([...selected,id]);else {setMessage('Для сравнения можно выбрать до четырёх направлений.');window.setTimeout(()=>setMessage(''),4000);}};
  const activeLinks=(links:typeof navigation)=>links.map(({to,title,icon:Icon})=><NavLink key={to} to={to} end={to==='/'}><Icon size={20}/><span>{title}</span>{to==='/compare'&&selected.length>0&&<b className="count-badge">{selected.length}</b>}</NavLink>);
  return <div className="app-shell">
    <aside className="sidebar"><Brand/><div className="nav-block"><p>ПЛАНИРОВАНИЕ</p><nav aria-label="Планирование">{activeLinks(navigation)}</nav></div><div className="nav-block manage"><p>ПРОСТРАНСТВО</p><nav aria-label="Пространство">{activeLinks(manage)}</nav></div>
      <Link to="/settings" className="sidebar-profile"><Avatar user={user}/><span><b>{user.name}</b><small>{user.workspace}</small></span><ChevronDown size={16}/></Link>
    </aside>
    <div className="workspace-main"><header className="mobile-header"><Brand/><button className="icon-btn" aria-label="Открыть меню" aria-expanded={profile} onClick={()=>setProfile(!profile)}><Avatar user={user} size={34}/></button></header>
      {profile&&<div className="mobile-menu panel"><nav aria-label="Дополнительное меню">{activeLinks([navigation[2],navigation[3],navigation[5],...manage])}</nav><button className="button ghost" onClick={()=>logout.mutate()}><LogOut size={17}/> Выйти</button></div>}
      <main className="workspace-content">
        {offline&&<p className="message warning" role="status"><WifiOff size={17}/> Нет подключения к интернету. Сохранение доступно после восстановления связи.</p>}
        {message&&<p className="floating-notice" role="status">{message}</p>}
        <Suspense fallback={<Skeleton/>}><Routes>
          <Route path="/" element={<Library user={user} selection={selected} toggle={toggle}/>}/>
          <Route path="/favorites" element={<Library key="favorites" user={user} selection={selected} toggle={toggle} mode="favorites"/>}/>
          <Route path="/journal" element={<Library key="journal" user={user} selection={selected} toggle={toggle} mode="journal"/>}/>
          <Route path="/trash" element={<Library key="trash" user={user} selection={selected} toggle={toggle} mode="trash"/>}/>
          <Route path="/destinations/new" element={<Editor/>}/>
          <Route path="/destinations/:id/edit" element={<Editor/>}/>
          <Route path="/destinations/:id" element={<Detail user={user}/>}/>
          <Route path="/calendar" element={<Calendar/>}/>
          <Route path="/map" element={<World/>}/>
          <Route path="/compare" element={<Compare selection={selected} toggle={toggle} clear={()=>setSelected([])}/>}/>
          <Route path="/settings" element={<><Settings user={user}/><button className="button ghost logout" onClick={()=>logout.mutate()} disabled={logout.isPending}><LogOut size={17}/> Выйти из аккаунта</button><ErrorText error={logout.error}/></>}/>
          <Route path="/history" element={<History/>}/>
          <Route path="/login" element={<Navigate to="/" replace/>}/>
          <Route path="*" element={<PageTitle title="Страница не найдена" back="/"/>}/>
        </Routes></Suspense>
      </main>
    </div>
    <nav className="bottom-nav" aria-label="Мобильная навигация">
      <NavLink to="/" end><Compass size={21}/><span>Направления</span></NavLink><NavLink to="/map"><Map size={21}/><span>Карта</span></NavLink>
      <Link className="bottom-add" to="/destinations/new"><span><Plus size={23}/></span><small>Добавить</small></Link>
      <NavLink to="/favorites"><Heart size={21}/><span>Избранное</span></NavLink>
      <button aria-expanded={profile} onClick={()=>setProfile(!profile)}><Menu size={21}/><span>Ещё</span></button>
    </nav>
  </div>;
}

function App(){
  const client=useQueryClient();
  const me=useQuery({queryKey:['me'],queryFn:async()=>{
    try{return await api<User>('/users/me');}catch(error){if(error instanceof ApiError&&error.status===401)return null;throw error;}
  }});
  useEffect(()=>{
    const clear=()=>{client.removeQueries({predicate:entry=>entry.queryKey[0]!=='me'});client.setQueryData(['me'],null);};
    window.addEventListener('ona-session-ended',clear);return()=>window.removeEventListener('ona-session-ended',clear);
  },[client]);
  if(me.isPending) return <div className="initial"><Brand/><Skeleton/></div>;
  if(me.error) return <div className="initial"><Brand/><ErrorText error={me.error}/><button className="button primary" onClick={()=>void me.refetch()}>Повторить подключение</button></div>;
  return me.data?<Workspace key={me.data.id} user={me.data}/>:<Routes><Route path="/login" element={<Login/>}/><Route path="*" element={<Navigate to="/login" replace/>}/></Routes>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={query}><BrowserRouter><App/></BrowserRouter></QueryClientProvider>);
if('serviceWorker' in navigator&&import.meta.env.PROD) window.addEventListener('load',()=>void navigator.serviceWorker.register('/sw.js').catch(()=>undefined));
