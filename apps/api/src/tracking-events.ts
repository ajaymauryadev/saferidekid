type TripKind='run'|'booking';
type Listener=(kind:TripKind,tripId:string)=>void;
const listeners=new Set<Listener>();
export function onTrackingChange(listener:Listener){listeners.add(listener);return()=>listeners.delete(listener);}
// Consumers fetch the current revision after a change; events never carry a stale point.
export function trackingChanged(kind:TripKind,tripId:string){for(const listener of listeners)listener(kind,tripId);}
