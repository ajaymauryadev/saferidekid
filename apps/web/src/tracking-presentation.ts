import type {LocationState} from '@saferide/shared';

export type TrackingDisplay='LIVE'|'APPROXIMATE'|'DELAYED'|'STALE'|'GPS_UNAVAILABLE'|'SIGNAL_LOST'|'SHARING_STOPPED';
export function acceptedPosition(point:LocationState):[number,number]|null{
  if(!point.sharing||point.trackingPermission!=='ACTIVE'||point.tripLifecycle!=='ACTIVE'||point.locationAvailability!=='AVAILABLE'||!point.observedAt||!point.receivedAt||point.latitude==null||point.longitude==null||point.accuracy==null)return null;
  if(!Number.isFinite(Date.parse(point.observedAt))||!Number.isFinite(Date.parse(point.receivedAt)))return null;
  if(!Number.isFinite(point.latitude)||!Number.isFinite(point.longitude)||Math.abs(point.latitude)>90||Math.abs(point.longitude)>180||!Number.isFinite(point.accuracy)||point.accuracy<=0)return null;
  return [point.latitude,point.longitude];
}
export function trackingDisplay(point:LocationState,now:number):TrackingDisplay{
  if(!point.sharing||point.trackingPermission!=='ACTIVE')return 'SHARING_STOPPED';
  const position=acceptedPosition(point);
  if(!position)return point.connectivity==='LOST'?'SIGNAL_LOST':'GPS_UNAVAILABLE';
  const observed=new Date(point.observedAt!).getTime();
  const elapsed=now-observed;
  if(point.connectivity==='LOST')return 'SIGNAL_LOST';
  if(!Number.isFinite(observed)||elapsed< -1000||elapsed>60_000||point.observationFreshness==='STALE')return 'STALE';
  if(elapsed>Math.min(point.freshnessMs,15_000)||point.observationFreshness==='DELAYED')return 'DELAYED';
  if(point.connectivity!=='CONNECTED'||point.gpsQuality!=='GOOD'||point.accuracy!>50||point.state!=='FRESH')return 'APPROXIMATE';
  return 'LIVE';
}
export const speedKmh=(speed:number|null)=>speed!=null&&Number.isFinite(speed)&&speed>=0?Math.round(speed*3.6):null;
export const headingDegrees=(heading:number|null)=>heading!=null&&Number.isFinite(heading)&&heading>=0&&heading<360?Math.round(heading):null;
export const shouldFollowObservation=(previous:string,current:string,follow:boolean)=>follow&&previous!==current;
export const ownerTripsForFilter=<T extends {kind:'run'|'booking'}>(items:T[],filter:'all'|'run'|'booking')=>items.filter(item=>filter==='all'||item.kind===filter);
