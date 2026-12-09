import {describe,expect,it} from 'vitest';
import type {LocationState} from '@saferide/shared';
import {acceptedPosition,headingDegrees,ownerTripsForFilter,shouldFollowObservation,speedKmh,trackingDisplay} from './tracking-presentation';

const base:LocationState={freshnessMs:15_000,kind:'run',tripId:'run-1',vehicleId:'vehicle-1',state:'FRESH',latitude:26.5,longitude:80.3,accuracy:20,speed:null,heading:null,observedAt:'2026-12-05T10:00:00.000Z',receivedAt:'2026-12-05T10:00:00.000Z',heartbeatAt:'2026-12-05T10:00:00.000Z',leaseUntil:null,connectivity:'CONNECTED',trackingPermission:'ACTIVE',locationAvailability:'AVAILABLE',gpsQuality:'GOOD',observationFreshness:'RECENT',tripLifecycle:'ACTIVE',revision:2,sessionId:null,sharing:true};
const now=Date.parse('2026-12-05T10:00:05.000Z');
describe('tracking presentation',()=>{
  it('uses successive accepted positions and follows only until user exploration',()=>{
    const first=acceptedPosition(base),second=acceptedPosition({...base,latitude:26.6,longitude:80.4,revision:3});
    expect(first).toEqual([26.5,80.3]);expect(second).toEqual([26.6,80.4]);
    const prior=first!.join(':'),next=second!.join(':');
    expect(shouldFollowObservation(prior,next,true)).toBe(true);
    expect(shouldFollowObservation(prior,next,false)).toBe(false);
    expect(shouldFollowObservation(next,next,true)).toBe(false);
    expect(shouldFollowObservation(prior,next,true)).toBe(true);
  });
  it('does not label poor accuracy, old fixes or heartbeat loss LIVE',()=>{
    expect(trackingDisplay(base,now)).toBe('LIVE');
    expect(trackingDisplay({...base,accuracy:80,gpsQuality:'APPROXIMATE'},now)).toBe('APPROXIMATE');
    expect(trackingDisplay({...base,accuracy:600,gpsQuality:'UNRELIABLE',state:'STALE'},now)).toBe('APPROXIMATE');
    expect(trackingDisplay(base,now+20_000)).toBe('DELAYED');
    expect(trackingDisplay(base,now+70_000)).toBe('STALE');
    expect(trackingDisplay({...base,freshnessMs:5_000},now+1_000)).toBe('DELAYED');
    expect(trackingDisplay({...base,connectivity:'LOST',state:'STALE'},now)).toBe('SIGNAL_LOST');
    expect(trackingDisplay({...base,latitude:null,longitude:null,locationAvailability:'NO_FIX'},now)).toBe('GPS_UNAVAILABLE');
  });
  it('clears stopped or revoked coordinates and handles nullable motion',()=>{
    const stopped={...base,sharing:false,trackingPermission:'STOPPED' as const};
    expect(acceptedPosition(stopped)).toBeNull();expect(trackingDisplay(stopped,now)).toBe('SHARING_STOPPED');
    expect(acceptedPosition({...base,accuracy:null})).toBeNull();
    expect(acceptedPosition({...base,receivedAt:null})).toBeNull();
    expect(acceptedPosition({...base,receivedAt:'invalid'})).toBeNull();
    expect(speedKmh(null)).toBeNull();expect(speedKmh(10)).toBe(36);
    expect(headingDegrees(null)).toBeNull();expect(headingDegrees(270.2)).toBe(270);
  });
  it('shows only selected authorized owner trip types',()=>{
    const trips=[{kind:'run' as const,id:'school'},{kind:'booking' as const,id:'private'}];
    expect(ownerTripsForFilter(trips,'all')).toEqual(trips);
    expect(ownerTripsForFilter(trips,'run').map(x=>x.id)).toEqual(['school']);
    expect(ownerTripsForFilter(trips,'booking').map(x=>x.id)).toEqual(['private']);
  });
});
