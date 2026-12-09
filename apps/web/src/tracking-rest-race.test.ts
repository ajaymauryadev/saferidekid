import {afterEach,expect,it,vi} from 'vitest';

vi.mock('socket.io-client',()=>({io:()=>({on:()=>{},disconnect:()=>{}})}));
import {hideTracking,markTrackingRedacted} from './tracking-cache';
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});
const snapshot=(revision:number,sessionId:string)=>({freshnessMs:15000,kind:'run',tripId:'trip',vehicleId:'vehicle',state:'FRESH',latitude:23,longitude:80,accuracy:20,speed:null,heading:null,observedAt:'2026-12-05T10:00:00.000Z',receivedAt:null,heartbeatAt:null,leaseUntil:null,connectivity:'CONNECTED',trackingPermission:'ACTIVE',locationAvailability:'AVAILABLE',gpsQuality:'GOOD',observationFreshness:'RECENT',tripLifecycle:'ACTIVE',revision,sessionId,sharing:true});
it('keeps a newer socket cache update when a delayed REST response arrives',async()=>{
  vi.stubGlobal('document',{hidden:false,addEventListener:()=>{},removeEventListener:()=>{}});
  const NativeRequest=Request;vi.stubGlobal('Request',class extends NativeRequest{constructor(input:RequestInfo|URL,init?:RequestInit){super(typeof input==='string'&&input.startsWith('/')?`http://test.local${input}`:input,init);}});
  let finish!:(value:Response)=>void;let reads=0;
  vi.stubGlobal('fetch',vi.fn(async()=>{reads++;return reads===1?Response.json(snapshot(2,'11111111-1111-4111-8111-111111111111')):new Promise<Response>(resolve=>{finish=resolve;});}));
  const {customerApi,store,api}=await import('./store');const selection={kind:'run' as const,tripId:'trip'};
  const first=store.dispatch(customerApi.endpoints.location.initiate(selection));await first.unwrap();
  const delayed=store.dispatch(customerApi.endpoints.location.initiate(selection,{forceRefetch:true}));
  await Promise.resolve();await Promise.resolve();
  store.dispatch(customerApi.util.updateQueryData('location',selection,current=>{Object.assign(current,snapshot(4,'22222222-2222-4222-8222-222222222222'));}));
  finish(Response.json(snapshot(3,'11111111-1111-4111-8111-111111111111')));await delayed.unwrap();
  const cached=customerApi.endpoints.location.select(selection)(store.getState()).data;
  expect(cached?.revision).toBe(4);expect(cached?.sessionId).toBe('22222222-2222-4222-8222-222222222222');
  first.unsubscribe();delayed.unsubscribe();store.dispatch(api.util.resetApiState());
});
it('keeps a pre-revocation REST response hidden and accepts a later authorized session',async()=>{
  vi.stubGlobal('document',{hidden:false,addEventListener:()=>{},removeEventListener:()=>{}});
  const NativeRequest=Request;vi.stubGlobal('Request',class extends NativeRequest{constructor(input:RequestInfo|URL,init?:RequestInit){super(typeof input==='string'&&input.startsWith('/')?`http://test.local${input}`:input,init);}});
  let finish!:(value:Response)=>void;let reads=0;
  vi.stubGlobal('fetch',vi.fn(async()=>{reads++;return reads===1?Response.json(snapshot(2,'11111111-1111-4111-8111-111111111111')):reads===2?new Promise<Response>(resolve=>{finish=resolve;}):Response.json(snapshot(5,'22222222-2222-4222-8222-222222222222'));}));
  const {customerApi,store,api}=await import('./store');const selection={kind:'run' as const,tripId:'trip'};
  const initial=store.dispatch(customerApi.endpoints.location.initiate(selection));await initial.unwrap();
  const delayed=store.dispatch(customerApi.endpoints.location.initiate(selection,{forceRefetch:true}));await Promise.resolve();await Promise.resolve();
  markTrackingRedacted(selection);store.dispatch(customerApi.util.updateQueryData('location',selection,current=>{Object.assign(current,hideTracking(current));}));
  finish(Response.json(snapshot(4,'11111111-1111-4111-8111-111111111111')));await delayed.unwrap();
  expect(customerApi.endpoints.location.select(selection)(store.getState()).data?.latitude).toBeNull();
  const authorized=store.dispatch(customerApi.endpoints.location.initiate(selection,{forceRefetch:true}));await authorized.unwrap();await Promise.resolve();
  expect(customerApi.endpoints.location.select(selection)(store.getState()).data).toMatchObject({revision:5,sessionId:'22222222-2222-4222-8222-222222222222',sharing:true});
  initial.unsubscribe();delayed.unsubscribe();authorized.unsubscribe();store.dispatch(api.util.resetApiState());
});
it('does not enter old account data into the cache after logout',async()=>{
  const NativeRequest=Request;vi.stubGlobal('Request',class extends NativeRequest{constructor(input:RequestInfo|URL,init?:RequestInit){super(typeof input==='string'&&input.startsWith('/')?`http://test.local${input}`:input,init);}});
  let finish!:(value:Response)=>void;
  vi.stubGlobal('fetch',vi.fn(()=>new Promise<Response>(resolve=>{finish=resolve;})));
  const {customerApi,store,api,clearAuth}=await import('./store');const selection={kind:'run' as const,tripId:'trip'};
  const pending=store.dispatch(customerApi.endpoints.location.initiate(selection));
  await Promise.resolve();await Promise.resolve();
  store.dispatch(clearAuth());store.dispatch(api.util.resetApiState());
  finish(Response.json(snapshot(5,'11111111-1111-4111-8111-111111111111')));
  await pending;
  expect(customerApi.endpoints.location.select(selection)(store.getState()).data).toBeUndefined();
  pending.unsubscribe();store.dispatch(api.util.resetApiState());
});
it('clears the previous business and user cache on account replacement',async()=>{
  vi.stubGlobal('document',{hidden:false,addEventListener:()=>{},removeEventListener:()=>{}});
  const NativeRequest=Request;vi.stubGlobal('Request',class extends NativeRequest{constructor(input:RequestInfo|URL,init?:RequestInit){super(typeof input==='string'&&input.startsWith('/')?`http://test.local${input}`:input,init);}});
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json(snapshot(2,'11111111-1111-4111-8111-111111111111'))));
  const {customerApi,store,api,cacheAuthenticatedSession}=await import('./store');const selection={kind:'run' as const,tripId:'trip'};
  const previous=store.dispatch(customerApi.endpoints.location.initiate(selection));await previous.unwrap();expect(customerApi.endpoints.location.select(selection)(store.getState()).data).toBeDefined();
  await cacheAuthenticatedSession({csrfToken:'new',user:{id:'new-user',businessId:'new-business',role:'CUSTOMER',name:'New',mobile:'+919100008001',email:null,contactVerified:true,abilities:[]}});
  expect(customerApi.endpoints.location.select(selection)(store.getState()).data).toBeUndefined();
  previous.unsubscribe();store.dispatch(api.util.resetApiState());
});
