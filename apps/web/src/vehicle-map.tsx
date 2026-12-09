import {useState} from 'react';
import type {LocationState} from '@saferide/shared';
import {acceptedPosition,trackingDisplay} from './tracking-presentation';
import SharedMap from './shared-map';
import './shared-map.css';
export default function VehicleMap({point}:{point:LocationState}){
  const [follow,setFollow]=useState(true),center=acceptedPosition(point);
  if(!center)return null;
  const display=trackingDisplay(point,Date.now()),lastKnown=display!=='LIVE'&&display!=='APPROXIMATE';
  return <div className="track-map-wrap" aria-label={lastKnown?'Authorized last-known vehicle position':'Recent observed vehicle position'}>
    <SharedMap point={{latitude:center[0],longitude:center[1]}} accuracy={point.accuracy??undefined} vehicle follow={follow} onExplore={()=>setFollow(false)} label={lastKnown?'Last-known position':'Observed position'}/>
    <button type="button" className="button secondary" aria-pressed={follow} onClick={()=>setFollow(value=>!value)}>{follow?'Following · on':'Follow · off'}</button>
    <p>{lastKnown?'Last known vehicle location':'Recent vehicle location'} · GPS accuracy ±{Math.round(point.accuracy??0)} m</p>
  </div>;
}
