import {useEffect,useState} from 'react';
import {classifyPickup,type FixQuality} from './pickup-location';

declare const __APP_BUILD_ID__: string;
type Point={latitude:number;longitude:number};
const formatPoint=(point:Point|null)=>point?`${point.latitude.toFixed(7)}, ${point.longitude.toFixed(7)}`:'None';

export function GpsDiagnostics({selected,center,marker,source,reverseStatus,address,draftRestored,clearDraft}:{
  selected:Point|null;center:Point|null;marker:Point|null;source:string;reverseStatus:string;address:string;draftRestored:boolean;clearDraft:()=>void;
}) {
  const [permission,setPermission]=useState('Unknown');
  const [raw,setRaw]=useState<(Point & {accuracy:number;timestamp:number;source:'GPS';quality:FixQuality})|null>(null);
  const [rawStatus,setRawStatus]=useState('Not requested');
  useEffect(()=>{
    let active=true;
    if(!navigator.permissions?.query){setPermission('Permissions API unavailable');return;}
    let status:PermissionStatus|undefined;
    void navigator.permissions.query({name:'geolocation'}).then(result=>{
      if(!active)return;
      status=result;setPermission(result.state);
      result.onchange=()=>setPermission(result.state);
    }).catch(()=>{if(active)setPermission('Unavailable');});
    return()=>{active=false;if(status)status.onchange=null;};
  },[]);
  function readRaw(){
    if(!navigator.geolocation){setRawStatus('Geolocation unavailable');return;}
    setRawStatus('Requesting');
    navigator.geolocation.getCurrentPosition(position=>{
      setRaw({source:'GPS',quality:classifyPickup(position),latitude:position.coords.latitude,longitude:position.coords.longitude,accuracy:position.coords.accuracy,timestamp:position.timestamp});
      setRawStatus('Received');
    },error=>setRawStatus(`Error ${error.code}: ${error.message}`),{enableHighAccuracy:true,maximumAge:0,timeout:12000});
  }
  return <details className="card" style={{marginTop:16,padding:16}}><summary>GPS diagnostics (device only)</summary>
    <p>Coordinates on this screen stay in this browser. Do not copy them into public reports.</p>
    <dl>
      <dt>Secure context</dt><dd>{window.isSecureContext?'Yes':'No'}</dd>
      <dt>Location permission</dt><dd>{permission}</dd>
      <dt>Raw browser latitude, longitude</dt><dd>{formatPoint(raw)}</dd>
      <dt>Raw accuracy</dt><dd>{raw?`±${raw.accuracy} m`:'None'}</dd>
      <dt>Raw observation time</dt><dd>{raw?new Date(raw.timestamp).toISOString():'None'}</dd>
      <dt>Raw GPS status</dt><dd>{rawStatus}</dd>
      <dt>Selected pickup coordinates</dt><dd>{formatPoint(selected)}</dd>
      <dt>Leaflet center</dt><dd>{formatPoint(center)}</dd>
      <dt>Leaflet marker</dt><dd>{formatPoint(marker)}</dd>
      <dt>Location source</dt><dd>{source}</dd>
      <dt>Reverse geocoder</dt><dd>{reverseStatus}</dd>
      <dt>Reverse address</dt><dd>{address||'None'}</dd>
      <dt>Booking draft restored</dt><dd>{draftRestored?'Yes':'No'}</dd>
      <dt>Application build</dt><dd>{__APP_BUILD_ID__}</dd>
    </dl>
    <button type="button" className="button secondary" onClick={readRaw}>Request another raw GPS reading</button>{' '}
    <button type="button" className="button secondary" onClick={clearDraft}>Clear location draft only</button>
  </details>;
}
