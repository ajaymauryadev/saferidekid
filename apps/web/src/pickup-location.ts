import {useEffect,useRef,useState} from 'react';

export type PickupFix={latitude:number;longitude:number;accuracy:number;timestamp:number;source:'GPS';quality:Exclude<FixQuality,'invalid'|'unsuitable'>};
export type FixQuality='high'|'good'|'usable'|'approximate'|'unsuitable'|'invalid';
export type AcquisitionResult={kind:'fix';fix:PickupFix;quality:Exclude<FixQuality,'invalid'|'unsuitable'>}|{kind:'error';reason:'denied'|'timeout'|'unavailable'|'unsupported'|'insecure'|'unsuitable'};
export type AcquisitionThresholds={high:number;preferred:number;usable:number;approximate:number;freshMs:number;durationMs:number};
export const pickupThresholds:AcquisitionThresholds={high:20,preferred:50,usable:100,approximate:500,freshMs:15000,durationMs:28000};
export const pickupOptions:PositionOptions={enableHighAccuracy:true,maximumAge:0,timeout:12000};

export function classifyPickup(position:{coords:Pick<GeolocationCoordinates,'latitude'|'longitude'|'accuracy'>;timestamp:number},now=Date.now(),limits=pickupThresholds):FixQuality {
  const {latitude,longitude,accuracy}=position.coords,age=now-position.timestamp;
  if(![latitude,longitude,accuracy,age].every(Number.isFinite)||Math.abs(latitude)>90||Math.abs(longitude)>180||accuracy<0||age< -1000||age>limits.freshMs)return 'invalid';
  if(accuracy<=limits.high)return 'high';
  if(accuracy<=limits.preferred)return 'good';
  if(accuracy<=limits.usable)return 'usable';
  if(accuracy<=limits.approximate)return 'approximate';
  return 'unsuitable';
}

export function startPickupAcquisition(onResult:(result:AcquisitionResult)=>void, options:{geolocation?:Geolocation;secureContext?:boolean;limits?:AcquisitionThresholds;now?:()=>number}={}) {
  const geo=options.geolocation??(typeof navigator==='undefined'?undefined:navigator.geolocation);
  const secure=options.secureContext??(typeof window!=='undefined'&&window.isSecureContext);
  const limits=options.limits??pickupThresholds,now=options.now??Date.now;
  let active=true,watchId:number|undefined,refinement:ReturnType<typeof setTimeout>|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  const observations:PickupFix[]=[];
  let denied=false,timedOut=false,unavailable=false,unsuitable=false;
  const cancel=()=>{active=false;clearTimeout(refinement);if(timer!==undefined)clearTimeout(timer);if(watchId!==undefined)geo?.clearWatch(watchId);};
  const finish=()=>{
    if(!active)return;
    const best=observations.filter(fix=>classifyPickup({coords:fix,timestamp:fix.timestamp},now(),limits)!=='invalid').sort((a,b)=>a.accuracy-b.accuracy||b.timestamp-a.timestamp)[0];
    const quality=best?classifyPickup({coords:best,timestamp:best.timestamp},now(),limits):'invalid';
    cancel();
    if(!denied&&best&&quality!=='invalid'&&quality!=='unsuitable')onResult({kind:'fix',fix:best,quality});
    else onResult({kind:'error',reason:denied?'denied':unsuitable?'unsuitable':timedOut?'timeout':unavailable?'unavailable':'timeout'});
  };
  if(!secure){queueMicrotask(()=>{if(active){cancel();onResult({kind:'error',reason:'insecure'});}});return cancel;}
  if(!geo?.watchPosition){queueMicrotask(()=>{if(active){cancel();onResult({kind:'error',reason:'unsupported'});}});return cancel;}
  timer=setTimeout(finish,limits.durationMs);
  try {
    watchId=geo.watchPosition(position=>{
      if(!active)return;
      const quality=classifyPickup(position,now(),limits);
      if(quality==='invalid')return;
      if(quality==='unsuitable'){unsuitable=true;return;}
      const {latitude,longitude,accuracy}=position.coords;
      observations.push({latitude,longitude,accuracy,timestamp:position.timestamp,source:'GPS',quality});
      if(observations.length>30)observations.shift();
      if(quality==='high'||quality==='good'){finish();return;}
      if(refinement===undefined){
        const remaining=limits.freshMs-(now()-position.timestamp);
        if(remaining<=1000){finish();return;}
        refinement=setTimeout(finish,Math.min(2500,remaining-1000));
      }
    },error=>{
      if(!active)return;
      if(error.code===1){denied=true;finish();}
      else if(error.code===3)timedOut=true;
      else unavailable=true;
    },pickupOptions);
    if(!active)geo.clearWatch(watchId);
  } catch {unavailable=true;finish();}
  return cancel;
}

const messages={
  en:{denied:'Location permission denied. Allow precise location or enter your village and landmark.',timeout:'GPS timed out. Retry outdoors or use a map pin or typed landmark.',unavailable:'Location signal unavailable. Retry or use a map pin or typed landmark.',unsupported:'This browser does not support location. Use a map pin or typed landmark.',insecure:'Location requires a secure HTTPS page. Use a map pin or typed landmark.',unsuitable:'Location is too approximate for automatic pickup. Use a map pin or typed landmark.'},
  hi:{denied:'लोकेशन की अनुमति नहीं मिली। सटीक अनुमति दें या गाँव और पहचान की जगह लिखें।',timeout:'GPS समय पर नहीं मिला। फिर कोशिश करें या नक्शे का पिन/पता चुनें।',unavailable:'लोकेशन सिग्नल नहीं मिला। फिर कोशिश करें या नक्शे का पिन/पता चुनें।',unsupported:'यह ब्राउज़र लोकेशन नहीं देता। नक्शे का पिन या पता चुनें।',insecure:'लोकेशन के लिए सुरक्षित HTTPS पेज चाहिए। नक्शे का पिन या पता चुनें।',unsuitable:'लोकेशन बहुत अनुमानित है। नक्शे का पिन या पता चुनें।'}
} as const;

export function usePickupLookup(hi:boolean,select:(point:PickupFix|null)=>void,onAddressFound?:(address:string)=>void) {
  const version=useRef(0),session=useRef<(()=>void)|null>(null);
  const reverseAbort=useRef<AbortController|null>(null);
  const [message,setMessage]=useState(''),[suggestion,setSuggestion]=useState(''),[placeLabel,setPlaceLabel]=useState(''),[addressMessage,setAddressMessage]=useState(''),[reverseStatus,setReverseStatus]=useState('Not requested'),[locating,setLocating]=useState(false);
  function cancel(){version.current++;session.current?.();session.current=null;reverseAbort.current?.abort();reverseAbort.current=null;setLocating(false);setMessage('');setSuggestion('');setPlaceLabel('');setAddressMessage('');setReverseStatus('Not requested');}
  useEffect(()=>()=>{version.current++;session.current?.();session.current=null;reverseAbort.current?.abort();},[]);
  useEffect(()=>{cancel();},[hi]);
  function locate(){
    cancel();select(null);
    const request=version.current;
    setLocating(true);setMessage(hi?'सटीक GPS जगह खोज रहे हैं…':'Looking for a precise GPS location…');
    session.current=startPickupAcquisition(result=>{
      if(request!==version.current)return;
      session.current=null;setLocating(false);
      if(result.kind==='error'){setMessage(messages[hi?'hi':'en'][result.reason]);return;}
      const {fix,quality}=result,radius=`±${Math.round(fix.accuracy)} m`;
      select(fix);
      setMessage(new Date(fix.timestamp).toLocaleTimeString()+' · '+((quality==='approximate'||quality==='usable')?(hi?`लोकेशन अनुमानित है (${radius}); सटीक अनुमति जाँचें और नक्शे/पते से पुष्टि करें।`:`Location is approximate (${radius}); check precise permission and confirm against the map/address.`):(hi?`GPS जगह मिली (${radius})। नक्शे और पते से पुष्टि करें।`:`GPS location found (${radius}). Confirm against the map and address.`)));
      if(quality==='approximate'){setAddressMessage(hi?'GPS अनुमानित है। सही गाँव या पहचान की जगह खुद लिखें।':'GPS is approximate. Enter the actual village or landmark.');return;}
      void (async()=>{
        try{
          setReverseStatus('Requesting');
          const controller=new AbortController();reverseAbort.current=controller;
          const response=await fetch('/api/public/reverse-location',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({latitude:fix.latitude,longitude:fix.longitude}),signal:controller.signal});
          if(request!==version.current)return;
          setReverseStatus(`HTTP ${response.status}`);
          if(!response.ok){setAddressMessage(hi?'GPS पिन मिल गया, लेकिन गाँव का नाम नहीं मिला। सही गाँव या पहचान की जगह लिखें।':'GPS pin found, but the village name was unavailable. Enter the actual village or landmark.');return;}
          const data:unknown=await response.json();
          if(request===version.current&&typeof data==='object'&&data!==null&&'address' in data&&typeof data.address==='string'){
            const found=data.address.trim();
            const item=data as Record<string,unknown>;
            const locality=typeof item.village==='string'&&item.village.trim()?item.village.trim():typeof item.locality==='string'&&item.locality.trim()?item.locality.trim():'';
            if(locality){const distance=typeof item.distanceMeters==='number'&&Number.isFinite(item.distanceMeters)?` · ${Math.round(item.distanceMeters)} m`:'';setPlaceLabel((hi?'GPS के पास नक्शे पर दर्ज जगह: ':'Nearby mapped place: ')+locality+distance);}
            if(found){setSuggestion(found);onAddressFound?.(found);setAddressMessage(hi?'यह GPS पिन के पास मिले नक्शे के डेटा का सुझाव है। गाँव और पिकअप जगह जाँचें।':'This is a map-data suggestion near the GPS pin. Check the village and pickup spot.');}
          }
        }catch{if(request===version.current){setReverseStatus('Network error');setAddressMessage(hi?'गाँव का नाम नहीं मिल सका। सही गाँव या पहचान की जगह लिखें।':'Village name lookup failed. Enter the actual village or landmark.');}}
      })();
    });
  }
  return {locate,locating,message,setMessage,suggestion,placeLabel,addressMessage,reverseStatus,cancel};
}
