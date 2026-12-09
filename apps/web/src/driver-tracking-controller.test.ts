import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {LocationState} from '@saferide/shared';
import {DriverTrackingController,type Reading,type TrackingTransport,type TrackingView} from './driver-tracking-controller';

const duty={kind:'run' as const,tripId:'trip'};
const sessionId='11111111-1111-4111-8111-111111111111';
const state=(sharing:boolean):LocationState=>({sharing,sessionId:sharing?sessionId:null,freshnessMs:15_000,kind:'run',tripId:'trip',vehicleId:'vehicle',state:sharing?'NO_LOCATION':'DISABLED',latitude:null,longitude:null,accuracy:null,speed:null,heading:null,observedAt:null,receivedAt:null,heartbeatAt:null,leaseUntil:null,connectivity:sharing?'CONNECTED':'UNKNOWN',trackingPermission:sharing?'ACTIVE':'STOPPED',locationAvailability:'NO_FIX',gpsQuality:'UNKNOWN',observationFreshness:'NONE',tripLifecycle:'ACTIVE',revision:1});
const deferred=<T,>()=>{let resolve!:(value:T)=>void,reject!:(reason:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
let visible=true,online=true,readingCallback:(position:GeolocationPosition)=>void=()=>{};
const watch=vi.fn((_success:(position:GeolocationPosition)=>void)=>1),clearWatch=vi.fn();
const position=(timestamp:number,speed=1)=>({timestamp,coords:{latitude:23,longitude:80,accuracy:20,heading:0,speed}} as GeolocationPosition);
const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};
const reading=(at:number):Reading=>({...duty,sessionId,requestId:crypto.randomUUID(),latitude:23,longitude:80,accuracy:20,heading:0,speed:1,observedAt:new Date(at).toISOString()});

beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-05T10:00:00.000Z'));visible=true;online=true;
  watch.mockImplementation(success=>{readingCallback=success;return 1;});
  vi.stubGlobal('window',{isSecureContext:true,addEventListener:vi.fn(),removeEventListener:vi.fn(),setTimeout,clearTimeout,setInterval,clearInterval});
  vi.stubGlobal('document',{get hidden(){return !visible;},addEventListener:vi.fn(),removeEventListener:vi.fn()});
  vi.stubGlobal('navigator',{get onLine(){return online;},geolocation:{watchPosition:watch,clearWatch}});
  vi.stubGlobal('crypto',{randomUUID:vi.fn(()=>Math.random().toString(36))});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.clearAllMocks();});
function setup(initial=false){
  let current:TrackingView|null=null;
  const transport:TrackingTransport={status:vi.fn(async()=>state(initial)),start:vi.fn(async()=>state(true)),stop:vi.fn(async()=>state(false)),heartbeat:vi.fn(async()=>state(true)),point:vi.fn(async()=>state(true))};
  const controller=new DriverTrackingController(duty,transport,view=>{current=view;});
  controller.mount();return {controller,transport,view:()=>current!};
}
describe('foreground driver tracking',()=>{
  it('starts only after server acknowledgement and uses browser observation time',async()=>{
    const start=deferred<LocationState>();const x=setup();await flush();vi.mocked(x.transport.start).mockReturnValueOnce(start.promise);
    const starting=x.controller.start();expect(watch).not.toHaveBeenCalled();start.resolve(state(true));await starting;
    expect(watch).toHaveBeenCalledOnce();const observed=Date.now()-1000;readingCallback(position(observed));await vi.advanceTimersByTimeAsync(15_000);
    expect(x.transport.point).toHaveBeenCalledWith(expect.objectContaining({observedAt:new Date(observed).toISOString()}));x.controller.dispose();
  });
  it('keeps the newer pending reading after a slow request and dropped response',async()=>{
    const x=setup(true);await flush();const first=deferred<LocationState>();vi.mocked(x.transport.point).mockReturnValueOnce(first.promise);
    const a=reading(Date.now()),b=reading(Date.now()+1000);x.controller.queue(a);await vi.advanceTimersByTimeAsync(30_000);x.controller.queue(b);
    first.reject({status:'FETCH_ERROR'});await flush();await vi.advanceTimersByTimeAsync(4000);
    expect(x.transport.point).toHaveBeenCalledTimes(2);expect(vi.mocked(x.transport.point).mock.calls[1][0].observedAt).toBe(b.observedAt);x.controller.dispose();
  });
  it('keeps a newer reading after an older upload succeeds',async()=>{
    const x=setup(true);await flush();const first=deferred<LocationState>();vi.mocked(x.transport.point).mockReturnValueOnce(first.promise);
    x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(0);expect(x.transport.point).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);const latest=reading(Date.now());x.controller.queue(latest);
    first.resolve(state(true));await flush();await vi.advanceTimersByTimeAsync(7_500);
    expect(x.transport.point).toHaveBeenCalledTimes(2);expect(vi.mocked(x.transport.point).mock.calls[1][0].observedAt).toBe(latest.observedAt);x.controller.dispose();
  });
  it('uses the 7.5 second moving upload gate',async()=>{
    const x=setup(true);await flush();x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);x.controller.queue(reading(Date.now()));
    await vi.advanceTimersByTimeAsync(6_499);expect(x.transport.point).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);expect(x.transport.point).toHaveBeenCalledTimes(2);x.controller.dispose();
  });
  it('uses only fresh queued readings after network loss and reconnect',async()=>{
    const x=setup(true);await flush();online=false;x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(61_000);
    online=true;await x.controller.recover();await flush();expect(x.transport.point).not.toHaveBeenCalled();
    x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(30_000);expect(x.transport.point).toHaveBeenCalledOnce();x.controller.dispose();
  });
  it('recovers server sharing after refresh, pauses when hidden, and stops only on acknowledgement',async()=>{
    const x=setup(true);await flush();expect(x.view().sharing).toBe(true);
    visible=false;(x.controller as unknown as {visibility:()=>void}).visibility();expect(clearWatch).toHaveBeenCalled();expect(x.view().message).toContain('hidden');
    visible=true;await x.controller.recover();const stop=deferred<LocationState>();vi.mocked(x.transport.stop).mockReturnValueOnce(stop.promise);
    const stopping=x.controller.stop();expect(x.view().sharing).toBe(true);stop.resolve(state(false));await stopping;expect(x.view().sharing).toBe(false);x.controller.dispose();
  });
  it('keeps collection paused after a failed stop until the server acknowledges retry',async()=>{
    const x=setup(true);await flush();vi.mocked(x.transport.stop).mockRejectedValueOnce({status:'FETCH_ERROR'});
    await x.controller.stop();expect(x.view().sharing).toBe(true);expect(x.view().message).toContain('paused');
    const previousWatches=watch.mock.calls.length;x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(2_000);
    expect(watch).toHaveBeenCalledTimes(previousWatches);expect(x.transport.point).not.toHaveBeenCalled();
    expect(x.transport.stop).toHaveBeenCalledTimes(2);expect(x.view().sharing).toBe(false);x.controller.dispose();
  });
  it('cancels an in-flight upload when stopping and ignores its late result',async()=>{
    const x=setup(true);await flush();const request=deferred<LocationState>();const cancel=vi.fn();
    vi.mocked(x.transport.point).mockReturnValueOnce(Object.assign(request.promise,{cancel}));
    x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(0);expect(x.transport.point).toHaveBeenCalledOnce();
    await x.controller.stop();expect(cancel).toHaveBeenCalledOnce();
    request.resolve(state(true));await flush();expect(x.view().sharing).toBe(false);expect(x.view().lastSent).toBeNull();x.controller.dispose();
  });
  it('heartbeats independently when browser GPS is unavailable',async()=>{
    vi.stubGlobal('navigator',{get onLine(){return online;},geolocation:undefined});
    const x=setup(true);await flush();await vi.advanceTimersByTimeAsync(15_000);
    expect(x.transport.heartbeat).toHaveBeenCalledOnce();expect(x.transport.point).not.toHaveBeenCalled();x.controller.dispose();
  });
  it('drops the session on server expiry and cancels work on disposal',async()=>{
    const x=setup(true);await flush();vi.mocked(x.transport.point).mockRejectedValueOnce({status:409,data:{error:{code:'SESSION_REVOKED'}}});vi.mocked(x.transport.status).mockResolvedValueOnce(state(false));
    x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(30_000);await flush();expect(x.view().sharing).toBe(false);
    x.controller.dispose();expect(clearWatch).toHaveBeenCalled();
  });
  it('backs off on throttling and never retries an expired observation',async()=>{
    const x=setup(true);await flush();vi.mocked(x.transport.point).mockRejectedValueOnce({status:429,data:{error:{code:'LOCATION_THROTTLED'}}});
    x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(1000);expect(x.transport.point).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(61_000);expect(x.transport.point).toHaveBeenCalledTimes(2);
    x.controller.queue(reading(Date.now()-61_000));await vi.advanceTimersByTimeAsync(30_000);expect(x.transport.point).toHaveBeenCalledTimes(2);x.controller.dispose();
  });
  it('halts collection after authentication rejection',async()=>{
    const x=setup(true);await flush();vi.mocked(x.transport.point).mockRejectedValueOnce({status:401});
    x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(1000);
    expect(x.view().sharing).toBe(false);expect(x.view().message).toContain('authorization');
    x.controller.queue(reading(Date.now()));await vi.advanceTimersByTimeAsync(30_000);expect(x.transport.point).toHaveBeenCalledTimes(1);x.controller.dispose();
  });
});
