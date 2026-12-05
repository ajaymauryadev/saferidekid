import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {ConfirmedBookingPointSchema,type BookingInput} from '@saferide/shared';
import {usePickupLookup} from './pickup-location';
import {usePublicLocale} from './public-locale';
const PinMap=lazy(()=>import('./booking-pin-map'));
type Point=NonNullable<BookingInput['pickupPoint']>;
type SavedPoint={latitude:number;longitude:number;source:'SAVED';accuracy?:number;timestamp?:number};
const diagnosticsEnabled=import.meta.env.DEV||import.meta.env.VITE_ENABLE_GPS_DIAGNOSTICS==='true';
const GpsDiagnostics=lazy(()=>import('./gps-diagnostics').then(module=>({default:module.GpsDiagnostics})));
type Props={field:'pickup'|'destination';onPending:(pending:boolean)=>void;address:string;point:Point|null;setAddress:(text:string)=>void;setPoint:(point:Point|null)=>void;savedPoint?:SavedPoint|null;discardSaved?:()=>void;draftRestored?:boolean;clearLocationDraft?:()=>void;compact?:boolean};
export function BookingLocation({field,address,point,setAddress,setPoint,onPending,savedPoint=null,discardSaved=()=>{},draftRestored=false,clearLocationDraft,compact=false}:Props){
  const hi=usePublicLocale().language==='hi', pickup=field==='pickup';
  const name=hi?(pickup?'पिकअप':'गंतव्य'):field;
  const [proposal,setProposal]=useState<Omit<Point,'confirmed'>|null>(null);
  const [device,setDevice]=useState<{latitude:number;longitude:number;accuracy:number;timestamp:number}|null>(null);
  useEffect(()=>onPending(!!proposal||!!savedPoint),[proposal,savedPoint,onPending]);
  const [open,setOpen]=useState(false);
  const [mapCenter,setMapCenter]=useState<{latitude:number;longitude:number}|null>(null);
  const [searchCenter,setSearchCenter]=useState<{latitude:number;longitude:number}|null>(null);
  const [searchMessage,setSearchMessage]=useState('');
  const [searching,setSearching]=useState(false);
  const searchRequest=useRef(0);
  useEffect(()=>()=>{searchRequest.current++;},[]);
  async function searchPlace(){
    const query=address.trim();
    if(query.length<3)return;
    const request=++searchRequest.current;
    setSearching(true);setSearchMessage('');setOpen(true);
    try{
      const response=await fetch(`/api/public/place-search?q=${encodeURIComponent(query)}`);
      if(request!==searchRequest.current)return;
      if(!response.ok)throw new Error('Search unavailable');
      const data:unknown=await response.json();
      if(typeof data!=='object'||data===null||!('latitude' in data)||!('longitude' in data)||typeof data.latitude!=='number'||typeof data.longitude!=='number'||!Number.isFinite(data.latitude)||!Number.isFinite(data.longitude))throw new Error('Invalid place');
      gps.cancel();setPoint(null);setProposal(null);setDevice(null);discardSaved();
      setSearchCenter({latitude:data.latitude,longitude:data.longitude});
      setSearchMessage(hi?'नक्शा मिली हुई जगह के पास खुला है। सही पिकअप/गंतव्य पर टैप करें; खोज का नतीजा GPS नहीं है।':'Map moved near the search result. Tap the exact pickup/destination; this is not a GPS fix.');
    }catch{if(request===searchRequest.current)setSearchMessage(hi?'जगह नहीं मिली। पास का कस्बा या पिन कोड लिखें, या सिर्फ़ लिखा पता इस्तेमाल करें।':'Place not found. Try a nearby town or PIN code, or use the typed address.');}
    finally{if(request===searchRequest.current)setSearching(false);}
  }
  const selected=proposal??point??savedPoint;
  const gps=usePickupLookup(hi,fix=>{
    setPoint(null);discardSaved();
    setDevice(fix);
    setSearchCenter(null);
    setProposal(fix?{...fix,source:'GPS'}:null);
    if(fix)setOpen(true);
  },found=>{if(!address.trim())setAddress(found);});
  function clear(){
    searchRequest.current++;gps.cancel();setProposal(null);setPoint(null);setDevice(null);setSearchCenter(null);setSearchMessage('');setSearching(false);discardSaved();setOpen(false);
  }
  return <div className="booking-location">
    <label>{hi?name+' गाँव या पहचान की जगह':(pickup?'Pickup':'Destination')+' village or landmark'}
      <input autoComplete={pickup?'street-address':'off'} value={address} maxLength={250} placeholder={hi?'गाँव, सड़क, पिन कोड या पहचान की जगह':'Village, road, PIN code or landmark'} onChange={e=>{
        const keepSelectedPin=!gps.locating&&!!selected&&(selected.source==='GPS'||selected.source==='MAP');
        searchRequest.current++;gps.cancel();setAddress(e.target.value);setSearchCenter(null);setSearchMessage('');setSearching(false);discardSaved();
        if(keepSelectedPin){
          if(point){const {confirmed: _confirmed,...candidate}=point;void _confirmed;setProposal(candidate);setPoint(null);}
        }else{setPoint(null);setDevice(null);setProposal(null);setOpen(false);}
      }}/>
    </label>
    <div className="booking-location-actions">
      {(!compact||pickup)&&<button type="button" className="button secondary" disabled={gps.locating} onClick={gps.locate}>{hi?(pickup?'मेरी लोकेशन लें':'गंतव्य के लिए मेरी लोकेशन लें'):(pickup?'Use my location':'Use my location for destination')}</button>}
      <button type="button" className="button secondary" disabled={gps.locating} onClick={()=>{if(selected||device||searchCenter){gps.cancel();setOpen(true)}else if(address.trim().length>=3)void searchPlace();else if(pickup)gps.locate();else setSearchMessage(hi?'पहले गंतव्य गाँव या पहचान की जगह लिखें।':'Enter the destination village or landmark first.')}}>{compact?(hi?'नक्शे पर चुनें':'Choose on map'):(hi?name+' नक्शे पर चुनें':'Choose '+field+' on map')}</button>
      {address.trim().length>=3&&<button type="button" className="button secondary" disabled={searching} onClick={()=>void searchPlace()}>{searching?(hi?'जगह खोज रहे हैं…':'Searching…'):(hi?'लिखी जगह खोजें':'Find typed place')}</button>}
    </div>
    {searchMessage&&<p role="status">{searchMessage} <small>© OpenStreetMap contributors</small></p>}
    {gps.message&&<p role="status">{gps.message}</p>}
    {gps.addressMessage&&<p role="status">{gps.addressMessage}</p>}
    {gps.suggestion&&<p>{hi?'पते का सुझाव':'Suggested address'} · {gps.suggestion} <button type="button" className="button secondary" onClick={()=>setAddress(gps.suggestion)}>{hi?'यह पता इस्तेमाल करें':'Use this address'}</button></p>}
    {open&&(selected||device||searchCenter)&&<><p>{hi?'नक्शा ज़ूम करें और सही जगह पर टैप करें, या सिर्फ़ पता लिखें।':'Zoom to your landmark and tap to place a pin, or use the typed address.'}</p>
      <Suspense fallback={<p>…</p>}><PinMap point={selected??null} device={device} searchCenter={searchCenter} label={address.trim()} onCenter={diagnosticsEnabled&&pickup?setMapCenter:undefined} select={p=>{gps.cancel();setPoint(null);discardSaved();setProposal({...p,source:'MAP'})}}/></Suspense></>}
    {selected&&<div className="quick-confirm"><strong>{hi?name+' जगह की पुष्टि करें':'Confirm '+field+' location'}</strong>
      <p>{selected.latitude.toFixed(5)}, {selected.longitude.toFixed(5)} · {selected.source==='SAVED'?(hi?'पहले सहेजी गई जगह — फिर पुष्टि करें':'Saved location — reconfirm before booking'):selected.source==='GPS'?'GPS':hi?'मानचित्र पिन':'Map pin'} {selected.accuracy!=null&&'±'+Math.round(selected.accuracy)+' m'} {selected.timestamp&&new Date(selected.timestamp).toLocaleString()}</p>
      {(proposal||savedPoint)?<button type="button" className="button secondary" disabled={address.trim().length<5} onClick={()=>{const candidate=proposal??savedPoint;if(!candidate)return;const confirmed={...candidate,confirmed:true as const};if(!ConfirmedBookingPointSchema.safeParse(confirmed).success){gps.setMessage(hi?'GPS जगह पुरानी है। फिर से GPS लें या पिन चुनें।':'GPS reading is stale. Retry GPS or choose a map pin.');setProposal(null);return;}gps.cancel();setPoint(confirmed);setProposal(null);discardSaved();}}>{hi?'यह '+name+' पक्का करें':'Confirm '+field}</button>:<span>{hi?'पुष्टि हो गई':'Confirmed'}</span>}
      <button type="button" className="button secondary" onClick={clear}>{hi?'सिर्फ़ लिखे पते का उपयोग करें':'Use typed address only'}</button>
    </div>}
    {diagnosticsEnabled&&pickup&&clearLocationDraft&&<Suspense fallback={null}><GpsDiagnostics selected={selected??null} center={open?mapCenter:null} marker={open?selected??null:null} source={selected?.source==='SAVED'?'Saved location':selected?.source==='MAP'?'Manual pin':selected?.source==='GPS'?'GPS':'None'} reverseStatus={gps.reverseStatus} address={gps.suggestion} draftRestored={draftRestored} clearDraft={()=>{gps.cancel();setProposal(null);setOpen(false);setMapCenter(null);clearLocationDraft();}}/></Suspense>}
  </div>;
}
