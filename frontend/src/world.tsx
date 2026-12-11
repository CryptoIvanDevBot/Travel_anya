import {useEffect,useMemo,useRef,useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import {ErrorText, PageTitle, StatusChip} from './common';
import {FilterControls} from './library';
import {budgetLabel,initialFilters,seasonLabel,useList,type Destination,type Status} from './data';

const colors:Record<Status,string>={idea:'#7a7b72',wanted:'#8465a1',priority:'#b46a4b',planning:'#5b8166',booked:'#528b9c',visited:'#32764d',later:'#a68759'};
type Point={lat:number;lon:number;name:string;status?:Status;item?:Destination};

function MapFrame({points,cluster=false,onPick,center}:{points:Point[];cluster?:boolean;onPick?:(lat:number,lon:number)=>void;center?:[number,number]}){
  const element=useRef<HTMLDivElement>(null);
  const [tileError,setTileError]=useState(false);
  const pick=useRef(onPick);
  pick.current=onPick;
  const picking=Boolean(onPick);
  useEffect(()=>{
    if(!element.current) return;
    const map=L.map(element.current,{scrollWheelZoom:false,worldCopyJump:true,zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false}).setView(center??[32,12],center?7:2);
    const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
    tiles.on('tileerror',()=>setTileError(true));
    tiles.on('tileload',()=>setTileError(false));
    const roots:Root[]=[];
    const markers=cluster?L.markerClusterGroup({maxClusterRadius:45,animate:false}):L.layerGroup();
    for(const point of points){
      const pin=L.divIcon({className:'map-pin',html:`<span style="background:${colors[point.status??'planning']}"></span>`,iconSize:[25,30],iconAnchor:[12,29],popupAnchor:[0,-28]});
      const marker=L.marker([point.lat,point.lon],{icon:pin,alt:point.name,title:point.name});
      const content=document.createElement('div');
      if(point.item){
        const root=createRoot(content);roots.push(root);
        const item=point.item;
        root.render(<div className="map-popup">{item.image&&<img src={item.image} alt=""/>}<h3>{item.name}</h3><StatusChip value={item.status}/><p>{budgetLabel(item)} · {seasonLabel(item)}</p><a href={`/destinations/${item.id}`}>Открыть карточку →</a></div>);
      }else content.textContent=point.name;
      marker.bindPopup(content);
      markers.addLayer(marker);
    }
    markers.addTo(map);
    if(points.length&&!picking){
      const bounds=L.latLngBounds(points.map(point=>[point.lat,point.lon]));
      map.fitBounds(bounds,{padding:[35,35],maxZoom:points.length===1?8:11,animate:false});
    }
    if(picking) map.on('click',event=>pick.current?.(Number(event.latlng.lat.toFixed(5)),Number((((event.latlng.lng+180)%360+360)%360-180).toFixed(5))));
    const observer=new ResizeObserver(()=>map.invalidateSize({animate:false,debounceMoveend:true}));observer.observe(element.current);
    return ()=>{observer.disconnect();map.stop();map.remove();queueMicrotask(()=>roots.forEach(root=>root.unmount()));};
  },[points,cluster,picking,center]);
  return <div>{tileError&&<p className="message warning">Часть карты недоступна. Сохранённые точки остаются на карте.</p>}<div aria-label="Интерактивная карта" className={`map-frame ${onPick?'picker':''}`} ref={element}/></div>;
}

export function Coordinates({lat,lon,change}:{lat:number|null;lon:number|null;change:(lat:number,lon:number)=>void}){
  const point=lat!==null&&lon!==null?[lat,lon]:undefined;
  const [location]=useState<[number,number]|undefined>(()=>lat!==null&&lon!==null?[lat,lon]:undefined);
  return <><p className="muted">Нажмите на карту или укажите координаты вручную в форме.</p><MapFrame points={point?[{lat:point[0],lon:point[1],name:'Выбранная точка'}]:[]} center={location} onPick={(latitude,longitude)=>change(latitude,longitude)}/></>;
}
export function DetailMap({item}:{item:Destination}){
  const points=useMemo(()=>{
    const result:Point[]=item.attractions.flatMap(spot=>spot.lat!==null&&spot.lon!==null?[{lat:spot.lat,lon:spot.lon,name:spot.name}]:[]);
    if(item.lat!==null&&item.lon!==null) result.unshift({lat:item.lat,lon:item.lon,name:item.name,status:item.status});
    return result;
  },[item]);
  return <MapFrame points={points}/>;
}
export default function World(){
  const [filters,setFilters]=useState(initialFilters);
  const all=useList(), items=useList(filters);
  const points=useMemo(()=>(items.data??[]).flatMap(item=>item.lat!==null&&item.lon!==null?[{lat:item.lat,lon:item.lon,name:item.name,status:item.status,item}]:[]),[items.data]);
  return <><PageTitle title="Карта мира" description="Отмеченные места и планы для будущих поездок."/><FilterControls filters={filters} set={setFilters} entries={all.data??[]} mode="map"/>
    <section className="panel map-panel"><ErrorText error={items.error}/><MapFrame points={points} cluster/><div className="map-legend">{Object.keys(colors).map(value=><StatusChip key={value} value={value as Status}/>)}</div><p className="muted">{points.length} из {items.data?.length??0} направлений имеют координаты.</p></section>
  </>;
}
