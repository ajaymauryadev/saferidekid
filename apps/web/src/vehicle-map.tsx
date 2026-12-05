import {useEffect,useRef,useState} from 'react';
import {Circle,Marker,MapContainer,TileLayer,useMap,useMapEvents} from 'react-leaflet';
import {divIcon} from 'leaflet';
import type {LocationState} from '@saferide/shared';
import {usePublicLocale} from './public-locale';
import {acceptedPosition,shouldFollowObservation,trackingDisplay} from './tracking-presentation';

const vehicleIcon=divIcon({className:'track-vehicle',iconSize:[44,32],iconAnchor:[22,16],
  html:'<svg width="44" height="32" viewBox="0 0 44 32" aria-hidden="true"><rect x="2" y="5" width="39" height="23" rx="7" fill="white" stroke="#174371" stroke-width="2"/><path d="M6 9h9v8H6zm12 0h8v8h-8zm11 0h5l4 8h-9z" fill="#32678e"/><path d="M4 21h35" stroke="#eeaa32" stroke-width="3"/><circle cx="11" cy="27" r="4" fill="#193955"/><circle cx="33" cy="27" r="4" fill="#193955"/></svg>'});
function Viewport({center,follow,onExplore}:{center:[number,number];follow:boolean;onExplore:()=>void}){
  const map=useMap(),previous=useRef('');
  const observation=`${center[0]}:${center[1]}`;
  useEffect(()=>{if(shouldFollowObservation(previous.current,observation,follow))map.panTo(center);previous.current=observation;},[map,observation,follow,center]);
  useMapEvents({dragstart:onExplore,zoomstart:onExplore});
  return null;
}
function Recenter({center,follow,setFollow,hi}:{center:[number,number];follow:boolean;setFollow:(value:boolean)=>void;hi:boolean}){
  const map=useMap();
  return <div className="leaflet-top leaflet-right"><div className="leaflet-control track-map-controls">
    <button className="button secondary" type="button" aria-pressed={follow} onClick={()=>{setFollow(!follow);if(!follow)map.panTo(center);}}>{follow?(hi?'फ़ॉलो चालू':'Following · on'):(hi?'फ़ॉलो बंद':'Follow · off')}</button>
    <button className="button secondary" type="button" onClick={()=>map.panTo(center)}>{hi?'गाड़ी पर वापस जाएँ':'Recenter vehicle'}</button>
  </div></div>;
}

export default function VehicleMap({point}:{point:LocationState}){
  const hi=usePublicLocale().language==='hi';
  const [failed,setFailed]=useState(false),[follow,setFollow]=useState(true);
  const center=acceptedPosition(point);
  if(!center)return null;
  const display=trackingDisplay(point,Date.now()),lastKnown=display!=='LIVE'&&display!=='APPROXIMATE';
  return <div className="track-map-wrap" aria-label={lastKnown?(hi?'गाड़ी की अधिकृत आखिरी ज्ञात जगह':'Authorized last-known vehicle position'):(hi?'गाड़ी की हाल की जगह':'Recent observed vehicle position')}>
    <MapContainer className="track-map" center={center} zoom={15} scrollWheelZoom={false}>
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' maxZoom={19} eventHandlers={{tileerror:()=>setFailed(true)}}/>
      <Circle center={center} radius={point.accuracy!} pathOptions={{color:lastKnown?'#8a6426':'#125fd4',weight:1,fillOpacity:.08}}/>
      <Marker position={center} icon={vehicleIcon} title={lastKnown?(hi?'आखिरी ज्ञात जगह':'Last-known position'):(hi?'गाड़ी की जगह':'Observed position')}/>
      <Viewport center={center} follow={follow} onExplore={()=>setFollow(false)}/>
      <Recenter center={center} follow={follow} setFollow={setFollow} hi={hi}/>
    </MapContainer>
    {failed&&<div className="track-map-fallback" role="status">{hi?'नक्शा उपलब्ध नहीं है। नीचे समय और GPS सटीकता देखें; ज़रूरत पर ड्राइवर या ऑपरेटर को कॉल करें।':'Map unavailable. Check GPS time and accuracy below, or call the driver or operator.'}</div>}
  </div>;
}
