import type {LocationState} from '@saferide/shared';

export type TrackingSelection={kind:'run'|'booking';tripId:string;childId?:string};
export const trackingKey=({kind,tripId,childId}:TrackingSelection)=>`${kind}:${tripId}:${childId??''}`;
const redactionEpochs=new Map<string,number>();
export const trackingRedactionEpoch=(selection:TrackingSelection)=>redactionEpochs.get(trackingKey(selection))??0;
export function markTrackingRedacted(selection:TrackingSelection){const key=trackingKey(selection);redactionEpochs.set(key,trackingRedactionEpoch(selection)+1);}
export const trackingPollMs=(joined:boolean,visible:boolean)=>!visible?0:joined?60_000:20_000;
export const trackingTransport=(mode:string)=>mode==='vercel'?{path:'/api/live',addTrailingSlash:false,transports:['polling'] as Array<'polling'>}:{path:'/socket.io',addTrailingSlash:true,transports:['websocket'] as Array<'websocket'>};

export function mergeTracking(current:LocationState,incoming:LocationState,reauthorized=false):LocationState{
  if(current.kind!==incoming.kind||current.tripId!==incoming.tripId)return current;
  if(reauthorized&&current.revision===Number.MAX_SAFE_INTEGER)return incoming;
  if(incoming.revision<current.revision)return current;
  if(incoming.revision>current.revision)return incoming;
  // At one revision, a stopped or redacted point cannot be made live again.
  if(!current.sharing||current.trackingPermission!=='ACTIVE')return current;
  if(!incoming.sharing||incoming.trackingPermission!=='ACTIVE')return incoming;
  if(current.sessionId&&incoming.sessionId&&current.sessionId!==incoming.sessionId)return current;
  if(current.state==='FRESH'&&incoming.state!=='FRESH')return incoming;
  if(current.connectivity==='CONNECTED'&&incoming.connectivity==='LOST')return incoming;
  const freshness={NONE:0,STALE:1,DELAYED:2,RECENT:3};
  if(freshness[incoming.observationFreshness]<freshness[current.observationFreshness])return incoming;
  return current;
}

export function hideTracking(point:LocationState):LocationState{
  return {...point,revision:Number.MAX_SAFE_INTEGER,sharing:false,state:'DISABLED',trackingPermission:'STOPPED',connectivity:'UNKNOWN',latitude:null,longitude:null,accuracy:null,speed:null,heading:null,observedAt:null,receivedAt:null,heartbeatAt:null,locationAvailability:'NO_FIX',gpsQuality:'UNKNOWN',observationFreshness:'NONE',sessionId:null};
}
