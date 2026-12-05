import {useEffect,useRef,useState} from 'react';
import {usePublicLocale} from './public-locale';
import {Circle,CircleMarker,MapContainer,TileLayer,Tooltip,useMap,useMapEvents} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';

export type MapPoint={latitude:number;longitude:number};
export type DevicePoint=MapPoint&{accuracy:number;timestamp:number};

function MapControls({point,device,hi}:{point:MapPoint|null;device:DevicePoint|null;hi:boolean}){
  const map=useMap();
  return <div className="leaflet-top leaflet-right"><div className="leaflet-control" style={{display:'grid',gap:4,margin:10}}>
    {device&&<button type="button" className="button secondary" onClick={()=>map.setView([device.latitude,device.longitude],Math.max(map.getZoom(),15))}>{hi?'GPS पर जाएँ':'Recenter GPS'}</button>}
    {point&&<button type="button" className="button secondary" onClick={()=>map.setView([point.latitude,point.longitude],Math.max(map.getZoom(),15))}>{hi?'पिन पर जाएँ':'Recenter pin'}</button>}
  </div></div>;
}
function Viewport({target,report,minimumZoom}:{target:MapPoint|null;report?:(point:MapPoint)=>void;minimumZoom:number}){
  const map=useMap();
  const previous=useRef<MapPoint|null>(null);
  useEffect(()=>{
    if(target&&(previous.current?.latitude!==target.latitude||previous.current?.longitude!==target.longitude)){
      map.panTo([target.latitude,target.longitude]);
      if(map.getZoom()<minimumZoom)map.setZoom(minimumZoom);
    }
    previous.current=target;
  },[map,target,minimumZoom]);
  useMapEvents({moveend:()=>{if(report){const center=map.getCenter();report({latitude:center.lat,longitude:center.lng});}}});
  useEffect(()=>{if(report){const center=map.getCenter();report({latitude:center.lat,longitude:center.lng});}},[map,report]);
  return null;
}
function PinEvents({select}:{select:(point:MapPoint)=>void}){
  useMapEvents({click:({latlng})=>select({latitude:latlng.lat,longitude:latlng.wrap().lng})});
  return null;
}
export default function BookingPinMap({point,device,searchCenter,label,select,onCenter}:{point:MapPoint|null;device?:DevicePoint|null;searchCenter?:MapPoint|null;label?:string;select:(point:MapPoint)=>void;onCenter?:(point:MapPoint)=>void}){
  const [tileError,setTileError]=useState(false);
  const hi=usePublicLocale().language==='hi';
  const initial=point??device??searchCenter;
  return <div>
    {!device&&searchCenter&&!point&&<p role="status">{hi?'नक्शे का केंद्र खोजी गई जगह है, आपकी GPS जगह नहीं। सही जगह पर टैप करें।':'The map is centered on a searched place, not your GPS. Tap the exact spot.'}</p>}
    {tileError&&<p role="status">{hi?'नक्शे का कुछ हिस्सा नहीं खुला। जगह पहचान में न आए तो पता लिखें।':'Some map tiles are unavailable. Use your address if you cannot identify the landmark.'}</p>}
    {initial&&<MapContainer className="urgent-pin-map" style={{height:260,width:'100%',zIndex:0}} center={[initial.latitude,initial.longitude]} zoom={device||point?15:12} scrollWheelZoom={false}>
      <TileLayer eventHandlers={{tileerror:()=>setTileError(true)}} url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'/>
      {device&&<><Circle center={[device.latitude,device.longitude]} radius={device.accuracy} pathOptions={{color:'#125fd4',weight:1,fillOpacity:.08}}/><CircleMarker center={[device.latitude,device.longitude]} radius={7} pathOptions={{color:'#fff',weight:2,fillColor:'#125fd4',fillOpacity:1}}/></>}
      {point&&<CircleMarker center={[point.latitude,point.longitude]} radius={9} pathOptions={{color:'#8b1e55',weight:3,fillColor:'#f43f8e',fillOpacity:1}}>{label&&<Tooltip direction="top" offset={[0,-10]} permanent>{label.slice(0,100)}</Tooltip>}</CircleMarker>}
      <PinEvents select={select}/><Viewport target={point??device??searchCenter??null} minimumZoom={device||point?15:12} report={onCenter}/><MapControls point={point} device={device??null} hi={hi}/>
    </MapContainer>}
  </div>;
}
