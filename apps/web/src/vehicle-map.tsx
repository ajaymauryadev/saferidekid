import {useEffect,useState} from 'react';
import type {LocationState} from '@saferide/shared';
import {acceptedPosition,trackingDisplay} from './tracking-presentation';
import {usePublicLocale} from './public-locale';
import SharedMap from './shared-map';
import './shared-map.css';
export default function VehicleMap({point}:{point:LocationState}){
  const hi=usePublicLocale().language==='hi';
  const [follow,setFollow]=useState(true),[now,setNow]=useState(Date.now);
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),5_000);return()=>clearInterval(timer);},[]);
  const center=acceptedPosition(point);
  if(!center)return null;
  const display=trackingDisplay(point,now),lastKnown=display==='DELAYED'||display==='STALE'||display==='SIGNAL_LOST';
  const mapLabel=lastKnown?(hi?'अधिकृत आखिरी ज्ञात जगह · लाइव नहीं':'Authorized last-known position · not live'):display==='APPROXIMATE'?(hi?'अनुमानित GPS जगह':'Approximate GPS position'):(hi?'हाल की GPS जगह':'Recent GPS position');
  return <div className="track-map-wrap" aria-label={mapLabel}>
    <SharedMap point={{latitude:center[0],longitude:center[1]}} accuracy={point.accuracy??undefined} vehicle follow={follow} exploreVillages={!follow} onExplore={()=>setFollow(false)} onRecenter={()=>setFollow(true)} hi={hi} label={mapLabel}/>
    <button type="button" className="button secondary" aria-pressed={follow} onClick={()=>setFollow(value=>!value)}>{follow?(hi?'गाड़ी का पीछा चालू · रोकें':'Following vehicle · pause'):(hi?'गाड़ी पर केंद्र · पीछा चालू':'Recenter and follow')}</button>
    <p>{mapLabel} · {hi?'GPS सटीकता':'GPS accuracy'} ±{Math.round(point.accuracy!)} m</p>
  </div>;
}
