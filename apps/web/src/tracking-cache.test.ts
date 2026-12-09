import {afterEach,describe,expect,it,vi} from 'vitest';
import type {LocationState} from '@saferide/shared';
import {hideTracking,mergeTracking,trackingKey,trackingPollMs} from './tracking-cache';

const sessionA='11111111-1111-4111-8111-111111111111',sessionB='22222222-2222-4222-8222-222222222222';
const point=(revision:number,sessionId:string|null=sessionA):LocationState=>({freshnessMs:15_000,kind:'run',tripId:'trip',vehicleId:'vehicle',state:sessionId?'FRESH':'DISABLED',latitude:sessionId?23:null,longitude:sessionId?80:null,accuracy:sessionId?20:null,speed:null,heading:null,observedAt:sessionId?'2026-12-05T10:00:00.000Z':null,receivedAt:null,heartbeatAt:null,leaseUntil:null,connectivity:sessionId?'CONNECTED':'UNKNOWN',trackingPermission:sessionId?'ACTIVE':'STOPPED',locationAvailability:sessionId?'AVAILABLE':'NO_FIX',gpsQuality:sessionId?'GOOD':'UNKNOWN',observationFreshness:sessionId?'RECENT':'NONE',tripLifecycle:'ACTIVE',revision,sessionId,sharing:!!sessionId});
afterEach(()=>vi.restoreAllMocks());
describe('tracking cache ordering and scope',()=>{
  it('rejects delayed REST and reversed socket revisions',()=>{const newest=point(8);expect(mergeTracking(newest,point(7))).toBe(newest);expect(mergeTracking(newest,point(6))).toBe(newest);});
  it('does not revive a stopped or revoked session at the same or older revision',()=>{const stopped=point(9,null);expect(mergeTracking(stopped,point(8))).toBe(stopped);expect(mergeTracking(stopped,point(9))).toBe(stopped);const hidden=hideTracking(point(9));expect(hidden.latitude).toBeNull();expect(mergeTracking(hidden,point(9))).toBe(hidden);expect(mergeTracking(hidden,point(10,sessionB),true)).toEqual(point(10,sessionB));});
  it('does not restore a fresher label from an older same-revision response',()=>{const delayed={...point(9),state:'STALE' as const,observationFreshness:'DELAYED' as const};expect(mergeTracking(delayed,point(9))).toBe(delayed);});
  it('accepts a newer authorized session and rejects a foreign trip',()=>{const old=point(9),replacement=point(10,sessionB);expect(mergeTracking(old,replacement)).toBe(replacement);expect(mergeTracking(replacement,old)).toBe(replacement);expect(mergeTracking(old,{...replacement,tripId:'other'})).toBe(old);});
  it('keeps child selections separate and uses slower REST while joined',()=>{expect(trackingKey({kind:'run',tripId:'trip',childId:'a'})).not.toBe(trackingKey({kind:'run',tripId:'trip',childId:'b'}));expect(trackingPollMs(true,true)).toBe(60_000);expect(trackingPollMs(false,true)).toBe(20_000);expect(trackingPollMs(false,false)).toBe(0);});
});
