import {afterEach,expect,it,vi} from 'vitest';
import {trackingKey} from './tracking-cache';

const fake=vi.hoisted(()=>({handlers:new Map<string,(...args:unknown[])=>void>(),joins:[] as Array<(reply:unknown)=>void>,connected:false}));
vi.mock('socket.io-client',()=>({io:()=>({
  get connected(){return fake.connected;},
  on:(event:string,handler:(...args:unknown[])=>void)=>{fake.handlers.set(event,handler);},
  emit:(event:string,_selection:unknown,reply:(value:unknown)=>void)=>{if(event==='tracking:join')fake.joins.push(reply);},
  connect:()=>{fake.connected=true;fake.handlers.get('connect')?.();},
  disconnect:()=>{fake.connected=false;fake.handlers.get('disconnect')?.();}
})}));
afterEach(()=>{vi.unstubAllGlobals();fake.handlers.clear();fake.joins.length=0;fake.connected=false;});
const point=(revision:number)=>({freshnessMs:15_000,kind:'run',tripId:'trip',vehicleId:'vehicle',state:'FRESH',latitude:23,longitude:80,accuracy:20,speed:null,heading:null,observedAt:'2026-12-05T10:00:00.000Z',receivedAt:null,heartbeatAt:null,leaseUntil:null,connectivity:'CONNECTED',trackingPermission:'ACTIVE',locationAvailability:'AVAILABLE',gpsQuality:'GOOD',observationFreshness:'RECENT',tripLifecycle:'ACTIVE',revision,sessionId:'11111111-1111-4111-8111-111111111111',sharing:true});

it('ignores an old join acknowledgment after a reconnect',async()=>{
  vi.stubGlobal('document',{hidden:false,addEventListener:()=>{},removeEventListener:()=>{}});
  vi.stubGlobal('window',{setTimeout,clearTimeout});
  const NativeRequest=Request;vi.stubGlobal('Request',class extends NativeRequest{constructor(input:RequestInfo|URL,init?:RequestInit){super(typeof input==='string'&&input.startsWith('/')?`http://test.local${input}`:input,init);}});
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json(point(1))));
  const {customerApi,store,api}=await import('./store');const selection={kind:'run' as const,tripId:'trip'};
  const query=store.dispatch(customerApi.endpoints.location.initiate(selection));await query.unwrap();
  await vi.waitFor(()=>expect(fake.handlers.has('connect')).toBe(true));
  fake.connected=true;fake.handlers.get('connect')?.();expect(fake.joins).toHaveLength(1);
  fake.connected=false;fake.handlers.get('disconnect')?.();fake.connected=true;fake.handlers.get('connect')?.();expect(fake.joins).toHaveLength(2);
  fake.joins[0]({ok:true,point:point(10)});
  expect(store.getState().trackingSocket[trackingKey(selection)]).toBe(false);
  fake.joins[1]({ok:true,point:point(2)});
  expect(store.getState().trackingSocket[trackingKey(selection)]).toBe(true);
  expect(customerApi.endpoints.location.select(selection)(store.getState()).data?.revision).toBe(2);
  query.unsubscribe();store.dispatch(api.util.resetApiState());
});
