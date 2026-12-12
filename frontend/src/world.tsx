import {useEffect,useMemo,useRef,useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import {ErrorText, PageTitle, StatusChip} from './common';
import {FilterControls,QuickFilters} from './library';
import {actualLabel,budgetLabel,cardPlaces,initialFilters,seasonLabel,useList,type Destination,type Place,type Status} from './data';

const colors:Record<Status,string>={idea:'#7a7b72',visited:'#32764d'};
type Point={lat:number;lon:number;name:string;status?:Status;item?:Destination};

function MapFrame({points,cluster=false}:{points:Point[];cluster?:boolean}){
  const element=useRef<HTMLDivElement>(null);
  const [tileError,setTileError]=useState(false);
  useEffect(()=>{
    if(!element.current) return;
    const map=L.map(element.current,{scrollWheelZoom:false,worldCopyJump:true,zoomAnimation:false,fadeAnimation:false,markerZoomAnimation:false}).setView([32,12],2);
    const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'}).addTo(map);
    tiles.on('tileerror',()=>setTileError(true));
    tiles.on('tileload',()=>setTileError(false));
    const roots:Root[]=[];
    const markers=cluster?L.markerClusterGroup({maxClusterRadius:45,animate:false}):L.layerGroup();
    for(const point of points){
      const pin=L.divIcon({className:'map-pin',html:`<span style="background:${colors[point.status??'idea']}"></span>`,iconSize:[25,30],iconAnchor:[12,29],popupAnchor:[0,-28]});
      const marker=L.marker([point.lat,point.lon],{icon:pin,alt:point.name,title:point.name});
      const content=document.createElement('div');
      if(point.item){
        const root=createRoot(content);roots.push(root);
        const item=point.item;
        root.render(<div className="map-popup">{item.image&&<img src={item.image} alt=""/>}<h3>{point.name}</h3><StatusChip value={item.status}/><p>{item.status==='visited'?actualLabel(item):`${budgetLabel(item)} · ${seasonLabel(item)}`}</p><a href={`/destinations/${item.id}`}>Открыть карточку →</a></div>);
      }else content.textContent=point.name;
      marker.bindPopup(content);
      markers.addLayer(marker);
    }
    markers.addTo(map);
    if(points.length){
      const bounds=L.latLngBounds(points.map(point=>[point.lat,point.lon]));
      map.fitBounds(bounds,{padding:[35,35],maxZoom:points.length===1?8:11,animate:false});
    }
    const observer=new ResizeObserver(()=>map.invalidateSize({animate:false,debounceMoveend:true}));observer.observe(element.current);
    return ()=>{observer.disconnect();map.stop();map.remove();queueMicrotask(()=>roots.forEach(root=>root.unmount()));};
  },[points,cluster]);
  return <div>{tileError&&<p className="message warning">Часть карты недоступна. Сохранённые точки остаются на карте.</p>}<div aria-label="Интерактивная карта" className="map-frame" ref={element}/></div>;
}

function placePoints(places:Place[]):Point[]{
  return places.flatMap(place=>place.lat!==null&&place.lon!==null?[{lat:place.lat,lon:place.lon,name:place.name}]:[]);
}
function destinationPoints(item:Destination):Point[]{
  const places=cardPlaces(item);
  const points=placePoints(places);
  if(!places.length&&item.lat!==null&&item.lon!==null) points.push({lat:item.lat,lon:item.lon,name:item.title});
  return points.map(point=>({...point,status:item.status,item}));
}
export function PlaceMap({places}:{places:Place[]}){
  const points=useMemo(()=>placePoints(places),[places]);
  return <MapFrame points={points}/>;
}
export function DetailMap({item}:{item:Destination}){
  const points=useMemo(()=>destinationPoints(item),[item]);
  return <MapFrame points={points}/>;
}
export default function World(){
  const [filters,setFilters]=useState(initialFilters);
  const all=useList(), items=useList(filters);
  const points=useMemo(()=>(items.data??[]).flatMap(destinationPoints),[items.data]);
  return <><PageTitle title="Карта мира" description="Отмеченные места и планы для будущих поездок."/><FilterControls filters={filters} set={setFilters} entries={all.data??[]} mode="map"/>
    <QuickFilters filters={filters} set={setFilters}/><section className="panel map-panel"><ErrorText error={items.error}/><MapFrame points={points} cluster/><div className="map-legend">{Object.keys(colors).map(value=><StatusChip key={value} value={value as Status}/>)}</div><p className="muted">Отмечено мест: {points.length}</p></section>
  </>;
}
