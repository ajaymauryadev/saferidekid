import {useEffect,useId,useRef,useState} from 'react';
import maplibregl,{type Map as MapLibreMap,type Marker} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {NearbyVillagesResponseSchema,PlaceSearchResultsSchema,type NearbyVillage,type PlaceSearchResult} from '@saferide/shared';
import {asLngLat,mapStyle,regionalOverview,validPoint,type DevicePoint,type MapPoint} from './map-provider';

type Props={point?:MapPoint|null;device?:DevicePoint|null;searchCenter?:MapPoint|null;label?:string;select?:(point:MapPoint)=>void;onCenter?:(point:MapPoint)=>void;vehicle?:boolean;follow?:boolean;onExplore?:()=>void;onRecenter?:()=>void;hi?:boolean;accuracy?:number;route?:MapPoint[]};
const villageZoom=10.5;
function distanceMeters(a:MapPoint,b:MapPoint){const radians=Math.PI/180,dl=(a.longitude-b.longitude)*radians,dp=(a.latitude-b.latitude)*radians;const haversine=Math.sin(dp/2)**2+Math.cos(a.latitude*radians)*Math.cos(b.latitude*radians)*Math.sin(dl/2)**2;return Math.round(12_742_000*Math.atan2(Math.sqrt(haversine),Math.sqrt(1-haversine)));}
type VisiblePlace=MapPoint&{id:string;name:string;kind:string;distanceMeters:number};
function mappedPlaces(instance:MapLibreMap,hi:boolean):VisiblePlace[]{
  if(!instance.getSource('openmaptiles'))return [];
  const unique=new Map<string,VisiblePlace>();
  const bounds=instance.getBounds(),center=instance.getCenter(),position={latitude:center.lat,longitude:center.lng};
  for(const feature of instance.querySourceFeatures('openmaptiles',{sourceLayer:'place'})){
    const kind=String(feature.properties.class);
    if(feature.geometry.type!=='Point'||!['city','town','village','hamlet','locality','suburb'].includes(kind))continue;
    const [longitude,latitude]=feature.geometry.coordinates;
    const name=String((hi?feature.properties.name:feature.properties.name_en||feature.properties.name)||'').trim();
    if(!name||!validPoint({latitude,longitude})||!bounds.contains([longitude,latitude]))continue;
    const id=String(feature.properties.osm_id||`${name}:${latitude.toFixed(5)}:${longitude.toFixed(5)}`);
    unique.set(id,{id,name,kind,latitude,longitude,distanceMeters:distanceMeters(position,{latitude,longitude})});
  }
  return [...unique.values()].sort((a,b)=>a.distanceMeters-b.distanceMeters||a.name.localeCompare(b.name)).slice(0,40);
}
function accuracyRing(center:MapPoint,radius:number):[number,number][]{const latRadius=radius/111_320,lonRadius=radius/(111_320*Math.max(.1,Math.cos(center.latitude*Math.PI/180)));return Array.from({length:49},(_,i)=>{const theta=i*Math.PI*2/48;return [center.longitude+lonRadius*Math.cos(theta),center.latitude+latRadius*Math.sin(theta)];});}
function markerElement(kind:'pin'|'device'|'vehicle'){
  const element=document.createElement('div');element.className=`sr-map-marker sr-map-marker-${kind}`;
  element.setAttribute('aria-label',kind==='vehicle'?'Vehicle location':kind==='device'?'Device GPS':'Selected pin');
  return element;
}
function nearbyMappedPlace(instance:MapLibreMap,position:MapPoint,hi:boolean){
  if(!instance.getSource('openmaptiles'))return '';
  let closest:{name:string;meters:number}|null=null;
  for(const feature of instance.querySourceFeatures('openmaptiles',{sourceLayer:'place'})){
    if(feature.geometry.type!=='Point'||!['village','hamlet','town','city'].includes(String(feature.properties.class)))continue;
    const coordinates=feature.geometry.coordinates;
    const name=String((hi?feature.properties.name:feature.properties.name_en||feature.properties.name)||'').trim();
    if(!name||!Number.isFinite(coordinates[0])||!Number.isFinite(coordinates[1]))continue;
    const meters=distanceMeters(position,{latitude:coordinates[1],longitude:coordinates[0]});
    if(meters<=3000&&(!closest||meters<closest.meters))closest={name,meters};
  }
  return closest?`${closest.name} · ${closest.meters} m`:'';
}
export default function SharedMap({point=null,device=null,searchCenter=null,label,select,onCenter,onRecenter,vehicle=false,follow=false,onExplore,hi=false,accuracy,route=[]}:Props){
  const searchId=useId();
  const host=useRef<HTMLDivElement>(null),map=useRef<MapLibreMap|null>(null),pointMarker=useRef<Marker|null>(null),deviceMarker=useRef<Marker|null>(null);
  const callbacks=useRef({select,onCenter,onExplore});callbacks.current={select,onCenter,onExplore};
  const [error,setError]=useState(''),[retry,setRetry]=useState(0),[loaded,setLoaded]=useState(false),[ready,setReady]=useState(false),[nearby,setNearby]=useState(''),[visiblePlaces,setVisiblePlaces]=useState<VisiblePlace[]>([]),[placesScanned,setPlacesScanned]=useState(false),[lgdVillages,setLgdVillages]=useState<NearbyVillage[]|null>(null),[lgdDate,setLgdDate]=useState<string|null>(null);
  const [searchText,setSearchText]=useState(''),[searchResults,setSearchResults]=useState<PlaceSearchResult[]>([]),[searching,setSearching]=useState(false),[searchMessage,setSearchMessage]=useState('');
  const searchAbort=useRef<AbortController|null>(null);
  const shownPlaces=[...visiblePlaces,...(lgdVillages??[]).filter(village=>map.current?.getBounds().contains(asLngLat(village))&&!visiblePlaces.some(place=>distanceMeters(place,village)<200&&place.name.toLocaleLowerCase()===village.name.toLocaleLowerCase())).map(village=>{const center=map.current!.getCenter();return {...village,kind:'village',distanceMeters:distanceMeters({latitude:center.lat,longitude:center.lng},village)};})].sort((a,b)=>a.distanceMeters-b.distanceMeters).slice(0,40);
  const villageLookupLatitude=validPoint(device)?Math.round(device.latitude*1000)/1000:null;
  const villageLookupLongitude=validPoint(device)?Math.round(device.longitude*1000)/1000:null;
  const initial=validPoint(point)?point:validPoint(device)?device:validPoint(searchCenter)?searchCenter:regionalOverview;
  const initialRef=useRef(initial);
  initialRef.current=initial;
  async function searchPlace(){
    const query=searchText.trim();if(query.length<3)return;
    searchAbort.current?.abort();const controller=new AbortController();searchAbort.current=controller;
    setSearching(true);setSearchMessage('');
    const local=visiblePlaces.filter(place=>place.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(place=>({latitude:place.latitude,longitude:place.longitude,label:place.name,attribution:'© OpenStreetMap contributors'}));
    setSearchResults(local);
    try{
      const response=await fetch(`/api/public/place-search?q=${encodeURIComponent(query)}&scope=wide`,{signal:controller.signal});
      if(!response.ok)throw new Error('Search unavailable');
      const external=PlaceSearchResultsSchema.parse(await response.json());
      if(controller.signal.aborted)return;
      const combined=[...local,...external.filter(place=>!local.some(near=>distanceMeters(near,place)<200&&near.label.toLocaleLowerCase()===place.label.toLocaleLowerCase()))];
      setSearchResults(combined);if(!combined.length)setSearchMessage(hi?'जगह नहीं मिली। पास का शहर या पिन कोड लिखें।':'Place not found. Try a nearby town or PIN code.');
    }catch{if(!controller.signal.aborted)setSearchMessage(local.length?'':hi?'ऑनलाइन खोज अभी उपलब्ध नहीं है। नक्शे की दिख रही जगहें चुनें या पता लिखें।':'Online search is unavailable. Choose a visible mapped place or enter an address.');}
    finally{if(searchAbort.current===controller){searchAbort.current=null;setSearching(false);}}
  }
  useEffect(()=>{
    if(!host.current)return;
    let instance:MapLibreMap;
    try{instance=new maplibregl.Map({container:host.current,style:mapStyle,center:asLngLat(initialRef.current),zoom:validPoint(device)?villageZoom:validPoint(point)?15:validPoint(searchCenter)?12:9,attributionControl:false,dragRotate:false,pitchWithRotate:false,cooperativeGestures:false});}
    catch{queueMicrotask(()=>setError('Map could not start.'));return;}
    map.current=instance;instance.addControl(new maplibregl.AttributionControl({compact:true}));
    let baseTileSeen=false;
    instance.on('sourcedata',event=>{if(event.tile&&!['location-accuracy','trip-route'].includes(event.sourceId))baseTileSeen=true;});
    instance.on('load',()=>setLoaded(true));
    instance.on('idle',()=>{if(baseTileSeen&&instance.isStyleLoaded()){setError('');setReady(true);}});
    instance.on('error',()=>setError('Map data is temporarily unavailable.'));
    instance.on('click',event=>{callbacks.current.select?.({latitude:event.lngLat.lat,longitude:event.lngLat.wrap().lng});});
    instance.on('moveend',()=>{const center=instance.getCenter();callbacks.current.onCenter?.({latitude:center.lat,longitude:center.lng});});
    instance.on('dragstart',event=>{if(event.originalEvent)callbacks.current.onExplore?.();});
    instance.on('zoomstart',event=>{if(event.originalEvent)callbacks.current.onExplore?.();});
    const exploreByWheel=()=>callbacks.current.onExplore?.(),element=host.current;
    element.addEventListener('wheel',exploreByWheel,{passive:true});
    return()=>{element.removeEventListener('wheel',exploreByWheel);searchAbort.current?.abort();pointMarker.current?.remove();deviceMarker.current?.remove();pointMarker.current=null;deviceMarker.current=null;map.current=null;instance.remove();setLoaded(false);setReady(false);};
  },[retry]);
  useEffect(()=>{const instance=map.current;if(!instance)return;if(!validPoint(point)){pointMarker.current?.remove();pointMarker.current=null;return;}if(!pointMarker.current){const marker=new maplibregl.Marker({element:markerElement(vehicle?'vehicle':'pin'),draggable:!!select}).setLngLat(asLngLat(point)).addTo(instance);marker.on('dragend',()=>{const p=marker.getLngLat();callbacks.current.select?.({latitude:p.lat,longitude:p.wrap().lng});});pointMarker.current=marker;}pointMarker.current.setLngLat(asLngLat(point));pointMarker.current.getElement().title=label||'';if(follow){if(vehicle)instance.jumpTo({center:asLngLat(point)});else instance.easeTo({center:asLngLat(point),duration:400});}},[point?.latitude,point?.longitude,vehicle,label,follow,loaded,select]);
  useEffect(()=>{const instance=map.current;if(!instance)return;if(validPoint(device)){if(!deviceMarker.current)deviceMarker.current=new maplibregl.Marker({element:markerElement('device')}).setLngLat(asLngLat(device)).addTo(instance);deviceMarker.current.setLngLat(asLngLat(device));}else{deviceMarker.current?.remove();deviceMarker.current=null;}},[device?.latitude,device?.longitude,loaded]);
  useEffect(()=>{
    if(!vehicle&&validPoint(device))map.current?.easeTo({center:asLngLat(device),zoom:villageZoom});
  },[device?.latitude,device?.longitude,vehicle]);
  useEffect(()=>{const instance=map.current;if(!instance||!validPoint(searchCenter)||validPoint(device))return;instance.easeTo({center:asLngLat(searchCenter),zoom:Math.max(instance.getZoom(),12)});},[searchCenter?.latitude,searchCenter?.longitude,loaded]);
  useEffect(()=>{const instance=map.current;if(!instance||!loaded)return;const center=validPoint(device)?device:validPoint(point)?point:null;const radius=device?.accuracy??accuracy;const ring=center&&radius&&radius>0&&radius<100_000?accuracyRing(center,radius):[];const data:GeoJSON.FeatureCollection={type:'FeatureCollection',features:ring.length?[{type:'Feature',geometry:{type:'Polygon',coordinates:[ring]},properties:{}}]:[]};const source=instance.getSource('location-accuracy') as maplibregl.GeoJSONSource|undefined;if(source)source.setData(data);else{instance.addSource('location-accuracy',{type:'geojson',data});instance.addLayer({id:'location-accuracy-fill',type:'fill',source:'location-accuracy',paint:{'fill-color':'#1976d2','fill-opacity':.12}});instance.addLayer({id:'location-accuracy-outline',type:'line',source:'location-accuracy',paint:{'line-color':'#1976d2','line-width':1}});}},[loaded,point?.latitude,point?.longitude,device?.latitude,device?.longitude,device?.accuracy,accuracy]);
  useEffect(()=>{const instance=map.current;if(!instance||!loaded)return;const data:GeoJSON.FeatureCollection={type:'FeatureCollection',features:route.length>=2&&route.every(validPoint)?[{type:'Feature',geometry:{type:'LineString',coordinates:route.map(asLngLat)},properties:{}}]:[]};const source=instance.getSource('trip-route') as maplibregl.GeoJSONSource|undefined;if(source)source.setData(data);else{instance.addSource('trip-route',{type:'geojson',data});instance.addLayer({id:'trip-route-line',type:'line',source:'trip-route',paint:{'line-color':'#1268a5','line-width':4,'line-opacity':.8}});}},[loaded,route]);
  useEffect(()=>{const instance=map.current,position=validPoint(device)?device:validPoint(point)?point:null;if(!instance||!position){setNearby('');return;}const update=()=>{if(instance.isStyleLoaded())setNearby(nearbyMappedPlace(instance,position,hi));};update();instance.on('idle',update);return()=>{instance.off('idle',update);};},[loaded,retry,point?.latitude,point?.longitude,device?.latitude,device?.longitude,hi]);
  useEffect(()=>{const instance=map.current;if(!instance)return;let timer:ReturnType<typeof setTimeout>|null=null;const update=()=>{if(!instance.getSource('openmaptiles'))return;setVisiblePlaces(mappedPlaces(instance,hi));setPlacesScanned(true);};const schedule=()=>{if(timer)clearTimeout(timer);timer=setTimeout(update,120);};update();instance.on('idle',update);instance.on('moveend',schedule);instance.on('sourcedata',schedule);return()=>{if(timer)clearTimeout(timer);instance.off('idle',update);instance.off('moveend',schedule);instance.off('sourcedata',schedule);};},[loaded,retry,hi]);
  useEffect(()=>{setLgdVillages(null);setLgdDate(null);if(villageLookupLatitude===null||villageLookupLongitude===null)return;const controller=new AbortController();void(async()=>{for(let attempt=0;attempt<3&&!controller.signal.aborted;attempt++){try{const response=await fetch('/api/public/nearby-villages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({latitude:villageLookupLatitude,longitude:villageLookupLongitude}),signal:controller.signal});if(response.ok){const parsed=NearbyVillagesResponseSchema.safeParse(await response.json());if(!controller.signal.aborted&&parsed.success&&parsed.data.villages.length){setLgdVillages(parsed.data.villages);setLgdDate(parsed.data.dataDate);return;}}else if(response.status!==429&&response.status!==503)return;}catch{/* Retry a temporary network failure. */}if(attempt<2)await new Promise(resolve=>setTimeout(resolve,1500*(attempt+1)));}})();return()=>controller.abort();},[villageLookupLatitude,villageLookupLongitude]);
  useEffect(()=>{const instance=map.current;if(!instance||!loaded)return;const data:GeoJSON.FeatureCollection={type:'FeatureCollection',features:(lgdVillages??[]).map(village=>({type:'Feature',geometry:{type:'Point',coordinates:asLngLat(village)},properties:{name:village.name}}))};const source=instance.getSource('nearby-lgd-villages') as maplibregl.GeoJSONSource|undefined;if(source)source.setData(data);else{instance.addSource('nearby-lgd-villages',{type:'geojson',data});instance.addLayer({id:'nearby-lgd-dots',type:'circle',source:'nearby-lgd-villages',paint:{'circle-color':'#9b1c63','circle-radius':4,'circle-stroke-color':'#fff','circle-stroke-width':1}});instance.addLayer({id:'nearby-lgd-labels',type:'symbol',source:'nearby-lgd-villages',layout:{'text-field':['get','name'],'text-font':['Noto Sans Regular'],'text-size':12,'text-offset':[0,1.1],'text-anchor':'top','text-optional':true},paint:{'text-color':'#67154d','text-halo-color':'#fff','text-halo-width':1.5}});}},[loaded,lgdVillages]);
  return <>
    <div className="sr-map-search">
      <label htmlFor={searchId}>{hi?'गाँव, शहर या जगह खोजें':'Search village, city or place'}</label>
      <div><input id={searchId} value={searchText} maxLength={120} onChange={event=>{searchAbort.current?.abort();setSearchText(event.target.value);setSearchResults([]);setSearchMessage('');setSearching(false);}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();void searchPlace();}}} placeholder={hi?'गाँव, शहर, सड़क या पिन कोड':'Village, city, road or PIN code'}/><button type="button" onClick={()=>void searchPlace()} disabled={searching||searchText.trim().length<3}>{searching?(hi?'खोज रहे हैं…':'Searching…'):(hi?'खोजें':'Search')}</button></div>
      <small>{hi?'नतीजा चुनने से नक्शा वहाँ जाएगा; पिकअप पिन नहीं चुनेगा।':'Choosing a result moves the map; it does not select a pickup pin.'}</small>
    </div>
    {searchResults.length>0&&<div className="sr-map-results" role="group" aria-label={hi?'खोज के नतीजे':'Place search results'}>{searchResults.map((result,index)=><button type="button" key={`${result.latitude}:${result.longitude}:${index}`} onClick={()=>{callbacks.current.onExplore?.();map.current?.easeTo({center:asLngLat(result),zoom:Math.max(map.current.getZoom(),13)});setSearchResults([]);setSearchMessage(hi?`${result.label} नक्शे पर दिखाया गया।`:`Showing ${result.label} on map.`);}}>{result.label} <small>{result.attribution}</small></button>)}</div>}
    {searchMessage&&<p className="sr-map-search-message" role="status">{searchMessage}</p>}
    <div className="sr-map-wrap" data-map-ready={ready}>
      <div ref={host} className="sr-map" aria-label={vehicle?(hi?'गाड़ी का मानचित्र':'Vehicle map'):'Interactive location map'}/>
      <div className="sr-map-controls">
        <button type="button" aria-label="Zoom in" onClick={()=>map.current?.zoomIn()}>+</button>
        <button type="button" aria-label="Zoom out" onClick={()=>map.current?.zoomOut()}>−</button>
        <button type="button" onClick={()=>{const target=validPoint(point)?point:validPoint(device)?device:validPoint(searchCenter)?searchCenter:regionalOverview;if(vehicle){map.current?.jumpTo({center:asLngLat(target)});onRecenter?.();}else map.current?.easeTo({center:asLngLat(target),zoom:Math.max(map.current.getZoom(),target===regionalOverview?9:14)});}}>{vehicle?(hi?'गाड़ी पर केंद्र':'Vehicle'):hi?'फिर केंद्र':'Recenter'}</button>
        {validPoint(device)&&<button type="button" onClick={()=>map.current?.easeTo({center:asLngLat(device),zoom:Math.max(map.current.getZoom(),15)})}>GPS</button>}
        {validPoint(device)&&<button type="button" onClick={()=>map.current?.easeTo({center:asLngLat(device),zoom:villageZoom})}>{hi?'आस-पास के गाँव':'Villages'}</button>}
        <button type="button" aria-label="Full screen map" onClick={()=>{if(host.current?.parentElement?.requestFullscreen)void host.current.parentElement.requestFullscreen();}}>⛶</button>
      </div>
      {!validPoint(point)&&!validPoint(device)&&!validPoint(searchCenter)&&<p className="sr-map-hint">{hi?'क्षेत्रीय मानचित्र · आपकी लोकेशन नहीं':'Regional map · not your location'}</p>}
      {device&&<p className="sr-map-hint sr-map-accuracy">GPS ±{Math.round(device.accuracy)} m</p>}
      {nearby&&<p className="sr-map-hint sr-map-nearby" role="status">{hi?'GPS के पास नक्शे पर दर्ज जगह':'Nearby mapped place'} · {nearby}</p>}
      {!ready&&!error&&<p className="sr-map-loading" role="status">{hi?'नक्शा खुल रहा है…':'Loading map…'}</p>}
      {error&&<div className="sr-map-error" role="status">{vehicle?(hi?'मानचित्र उपलब्ध नहीं है। नीचे GPS का समय और स्थिति देखें।':'Map unavailable. Check the GPS time and status below.'):hi?'मानचित्र उपलब्ध नहीं है। फिर कोशिश करें या पता लिखें।':error+' Retry or enter a written address.'} <button type="button" onClick={()=>{setError('');setLoaded(false);setReady(false);setRetry(x=>x+1);}}>{hi?'फिर कोशिश करें':'Retry map'}</button></div>}
    </div>
    <section className="sr-nearby-villages" data-village-source={lgdVillages?'LGD_AND_OSM':'OSM_TILES'} aria-label={hi?'दिख रहे क्षेत्र की जगहें':'Places in visible map area'}>
      <strong>{hi?'नक्शे पर दिख रहे गाँव और शहर':'Villages and cities in view'}</strong>
      {shownPlaces.length?<div className="sr-village-list">{shownPlaces.map(place=><button type="button" key={place.id} onClick={()=>{callbacks.current.onExplore?.();map.current?.easeTo({center:asLngLat(place),zoom:Math.max(map.current.getZoom(),13)});}}>{place.name} <small>{({city:hi?'शहर':'City',town:hi?'कस्बा':'Town',village:hi?'गाँव':'Village',hamlet:hi?'बस्ती':'Hamlet',locality:hi?'जगह':'Locality',suburb:hi?'इलाका':'Area'} as Record<string,string>)[place.kind]||place.kind}</small></button>)}</div>:<p role="status">{placesScanned?(hi?'इस हिस्से में दर्ज नाम नहीं मिले; नक्शा खिसकाएँ या खोजें।':'No mapped names in this view. Pan the map or search.'):(hi?'नक्शे की जगहें लोड हो रही हैं…':'Loading mapped places…')}</p>}
      <small>{hi?'नक्शा खिसकाने या ज़ूम करने पर सूची बदलेगी। केवल स्रोत में दर्ज नाम दिखेंगे।':'The list updates as you pan or zoom. Only names in the map data can appear.'}{lgdVillages?(hi?' · GPS के पास के LGD गाँव भी शामिल हैं':' · Includes LGD villages near GPS')+(lgdDate?' · '+lgdDate:''):''}</small>
    </section>
  </>;
}
