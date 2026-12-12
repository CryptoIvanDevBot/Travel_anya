import {type ReactNode, useEffect, useId, useRef} from 'react';
import {Link} from 'react-router-dom';
import {ArrowLeft, Compass, MapPin, X} from 'lucide-react';
import {statuses, type Status, type User} from './data';

export function Brand(){return <Link className="brand" to="/" aria-label="Our Next Adventure"><span className="brand-mark"><Compass size={23}/></span><span>Our Next <b>Adventure</b><small>ПУТЕШЕСТВУЕМ ВМЕСТЕ</small></span></Link>;}
export function Avatar({user,size=38}:{user:Pick<User,'name'|'avatar'>;size?:number}){
  return <span className="avatar" style={{width:size,height:size}}>{user.avatar?<img src={user.avatar} alt=""/>:user.name.trim().split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase()}</span>;
}
export function StatusChip({value}:{value:Status}){return <span className={`status status-${value}`}><i/>{statuses[value]}</span>;}
export function Empty({title='Здесь пока пусто',children}:{title?:string;children?:ReactNode}){
  return <div className="empty"><span className="empty-icon"><MapPin size={28}/></span><h2>{title}</h2>{children}</div>;
}
export function ErrorText({error}:{error:unknown}){return error?<p className="message error" role="alert">{error instanceof Error?error.message:String(error)}</p>:null;}
export function Skeleton(){return <div className="card-grid" aria-busy="true" aria-label="Загрузка">{[1,2,3].map(i=><div key={i} className="skeleton"/>)}</div>;}
export function PageTitle({title,description,action,back}:{title:string;description?:string;action?:ReactNode;back?:string}){
  return <><div className="page-title"><div>{back&&<Link className="back" to={back}><ArrowLeft size={17}/> К направлениям</Link>}<h1>{title}</h1>{description&&<p>{description}</p>}</div>{action}</div></>;
}
export function Dialog({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
  const element=useRef<HTMLDialogElement>(null);
  const titleId=useId();
  useEffect(()=>{const dialog=element.current;dialog?.showModal();return()=>dialog?.close();},[]);
  return <dialog ref={element} aria-labelledby={titleId} onCancel={event=>{event.preventDefault();close();}} onClick={event=>{if(event.target===event.currentTarget)close();}}><div className="dialog-content"><header><h2 id={titleId}>{title}</h2><button className="icon-btn" type="button" aria-label="Закрыть" onClick={close}><X size={21}/></button></header>{children}</div></dialog>;
}
export function Field({label,children,wide=false}:{label:string;children:ReactNode;wide?:boolean}){
  return <label className={wide?'field wide':'field'}><span>{label}</span>{children}</label>;
}
export function Options({values}:{values:Record<string,string>}){
  return <>{Object.entries(values).map(([key,title])=><option key={key} value={key}>{title}</option>)}</>;
}
