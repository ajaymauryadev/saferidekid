import {afterEach,expect,it,vi} from 'vitest';
import {trackingPollMs} from './tracking-cache';

vi.mock('socket.io-client',()=>({io:()=>({on:()=>{},disconnect:()=>{}})}));
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.restoreAllMocks();});
it('counts joined reconciliation, fallback polling and hidden-page requests over one minute',async()=>{
  vi.useFakeTimers();
  vi.stubGlobal('document',{hidden:false,addEventListener:()=>{},removeEventListener:()=>{}});
  vi.stubGlobal('window',{clearTimeout,setTimeout});
  const NativeRequest=Request;
  vi.stubGlobal('Request',class extends NativeRequest{constructor(input:RequestInfo|URL,init?:RequestInit){super(typeof input==='string'&&input.startsWith('/')?`http://test.local${input}`:input,init);}});
  const response={freshnessMs:15000,kind:'run',tripId:'trip',vehicleId:'vehicle',state:'NO_LOCATION',latitude:null,longitude:null,accuracy:null,speed:null,heading:null,observedAt:null,receivedAt:null,heartbeatAt:null,leaseUntil:null,connectivity:'UNKNOWN',trackingPermission:'STOPPED',locationAvailability:'NO_FIX',gpsQuality:'UNKNOWN',observationFreshness:'NONE',tripLifecycle:'ACTIVE',revision:0,sessionId:null,sharing:false};
  const fetch=vi.fn(async()=>new Response(JSON.stringify(response),{status:200,headers:{'content-type':'application/json'}}));vi.stubGlobal('fetch',fetch);
  const {customerApi,trackingApi,store,api}=await import('./store');
  const healthy=store.dispatch(customerApi.endpoints.location.initiate({kind:'run',tripId:'trip'},{subscriptionOptions:{pollingInterval:trackingPollMs(true,true)}}));
  await healthy.unwrap();await vi.advanceTimersByTimeAsync(60_100);expect(fetch).toHaveBeenCalledTimes(2);
  await store.dispatch(trackingApi.endpoints.heartbeat.initiate({kind:'run',tripId:'trip',sessionId:'11111111-1111-4111-8111-111111111111'})).unwrap();
  await store.dispatch(trackingApi.endpoints.point.initiate({kind:'run',tripId:'trip',sessionId:'11111111-1111-4111-8111-111111111111',requestId:'22222222-2222-4222-8222-222222222222',latitude:23,longitude:80,accuracy:20,observedAt:'2026-12-05T10:00:00.000Z'})).unwrap();
  expect((fetch.mock.calls as unknown as [Request][]).filter(([request])=>request.method==='GET')).toHaveLength(2);
  healthy.unsubscribe();store.dispatch(api.util.resetApiState());fetch.mockClear();
  const fallback=store.dispatch(customerApi.endpoints.location.initiate({kind:'run',tripId:'trip'},{subscriptionOptions:{pollingInterval:trackingPollMs(false,true)}}));
  await fallback.unwrap();await vi.advanceTimersByTimeAsync(60_100);expect(fetch).toHaveBeenCalledTimes(4);fallback.unsubscribe();store.dispatch(api.util.resetApiState());
  fetch.mockClear();
  const hidden=store.dispatch(customerApi.endpoints.location.initiate({kind:'run',tripId:'trip'},{subscriptionOptions:{pollingInterval:trackingPollMs(false,false)}}));
  await hidden.unwrap();await vi.advanceTimersByTimeAsync(60_100);expect(fetch).toHaveBeenCalledTimes(1);hidden.unsubscribe();store.dispatch(api.util.resetApiState());
});
