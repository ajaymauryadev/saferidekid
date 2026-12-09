import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {BookingInputSchema,ConfirmedBookingPointSchema,UrgentLocationSchema} from '@saferide/shared';
import {bookingDraftKey,readBookingDraft} from './booking-draft';
import {classifyPickup,startPickupAcquisition,type AcquisitionResult} from './pickup-location';

const now=Date.parse('2026-12-05T12:00:00Z');
const fix=(accuracy:number,latitude=26.8715,timestamp=Date.now())=>({coords:{latitude,longitude:80.8997,accuracy},timestamp} as GeolocationPosition);
function fakeGeo(){
  let success:(position:GeolocationPosition)=>void=()=>{},failure:(error:GeolocationPositionError)=>void=()=>{};
  const clearWatch=vi.fn();
  const geolocation={watchPosition:vi.fn((ok,err)=>{success=ok;failure=err;return 7;}),clearWatch} as unknown as Geolocation;
  return {geolocation,clearWatch,emit:(position:GeolocationPosition)=>success(position),fail:(code:number)=>failure({code,message:'test'} as GeolocationPositionError)};
}
beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

describe('bounded pickup acquisition',()=>{
  it('classifies configurable accuracy bands and rejects invalid or stale positions',()=>{
    expect([20,50,51,100,101,500,501].map(n=>classifyPickup(fix(n)))).toEqual(['high','good','usable','usable','approximate','approximate','unsuitable']);
    expect(classifyPickup(fix(20,91))).toBe('invalid');
    expect(classifyPickup(fix(20,26,now-16000))).toBe('invalid');
    expect(classifyPickup(fix(20,26,now+5000))).toBe('invalid');
  });
  it('keeps a better second observation and finishes early at preferred accuracy',()=>{
    const geo=fakeGeo(),results:AcquisitionResult[]=[];
    startPickupAcquisition(result=>results.push(result),{geolocation:geo.geolocation,secureContext:true});
    geo.emit(fix(450,27));geo.emit(fix(80,28));expect(results).toEqual([]);
    geo.emit(fix(40,29));expect(results).toEqual([{kind:'fix',fix:{latitude:29,longitude:80.8997,accuracy:40,timestamp:now,source:'GPS',quality:'good'},quality:'good'}]);
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    geo.emit(fix(10,30));expect(results).toHaveLength(1);
  });
  it('returns a usable observation before it can expire',()=>{
    const geo=fakeGeo(),results:AcquisitionResult[]=[];
    startPickupAcquisition(result=>results.push(result),{geolocation:geo.geolocation,secureContext:true});
    geo.emit(fix(80,27));vi.advanceTimersByTime(20000);geo.emit(fix(300,28));vi.advanceTimersByTime(8000);
    expect(results).toEqual([{kind:'fix',fix:{latitude:27,longitude:80.8997,accuracy:80,timestamp:now,source:'GPS',quality:'usable'},quality:'usable'}]);
  });
  it('does not reuse coordinates between successive sessions or after cancellation',()=>{
    const a=fakeGeo(),b=fakeGeo(),results:AcquisitionResult[]=[];
    const cancel=startPickupAcquisition(result=>results.push(result),{geolocation:a.geolocation,secureContext:true});
    a.emit(fix(70,27));cancel();a.emit(fix(30,28));
    startPickupAcquisition(result=>results.push(result),{geolocation:b.geolocation,secureContext:true});
    b.emit(fix(35,29));expect(results).toEqual([{kind:'fix',fix:{latitude:29,longitude:80.8997,accuracy:35,timestamp:now,source:'GPS',quality:'good'},quality:'good'}]);
  });
  it('separates denied, timeout, unavailable, unsuitable, insecure and unsupported outcomes',async()=>{
    const results:AcquisitionResult[]=[];
    const denied=fakeGeo();startPickupAcquisition(r=>results.push(r),{geolocation:denied.geolocation,secureContext:true});denied.fail(1);
    const timeout=fakeGeo();startPickupAcquisition(r=>results.push(r),{geolocation:timeout.geolocation,secureContext:true});timeout.fail(3);vi.advanceTimersByTime(28000);
    const unavailable=fakeGeo();startPickupAcquisition(r=>results.push(r),{geolocation:unavailable.geolocation,secureContext:true});unavailable.fail(2);vi.advanceTimersByTime(28000);
    const coarse=fakeGeo();startPickupAcquisition(r=>results.push(r),{geolocation:coarse.geolocation,secureContext:true});coarse.emit(fix(1500));vi.advanceTimersByTime(28000);
    startPickupAcquisition(r=>results.push(r),{secureContext:false});
    startPickupAcquisition(r=>results.push(r),{geolocation:{} as Geolocation,secureContext:true});
    await vi.runAllTicks();
    expect(results.map(r=>r.kind==='error'?r.reason:'fix')).toEqual(['denied','timeout','unavailable','unsuitable','insecure','unsupported']);
  });
});

describe('draft and server point contract',()=>{
  it('restores points only as saved candidates, never confirmed current GPS',()=>{
    const storage={getItem:vi.fn(()=>JSON.stringify({pickup:'Village landmark',pickupPoint:{latitude:27,longitude:81,source:'GPS',confirmed:true,accuracy:20,timestamp:now-86400_000}}))};
    vi.stubGlobal('sessionStorage',storage);
    const draft=readBookingDraft();
    expect(draft.pickupPoint).toBeNull();
    expect(draft.savedPickupPoint).toMatchObject({source:'SAVED',latitude:27,longitude:81});
    expect(ConfirmedBookingPointSchema.safeParse({...draft.savedPickupPoint,confirmed:true}).success).toBe(true);
    expect(storage.getItem).toHaveBeenCalledWith(bookingDraftKey);
  });
  it('rejects stale, unconfirmed and too-coarse GPS while retaining manual and reconfirmed saved points',()=>{
    const base={latitude:27,longitude:81,source:'GPS',accuracy:100,timestamp:now,confirmed:true};
    expect(ConfirmedBookingPointSchema.safeParse(base).success).toBe(true);
    expect(ConfirmedBookingPointSchema.safeParse({...base,accuracy:1001}).success).toBe(false);
    expect(ConfirmedBookingPointSchema.safeParse({...base,timestamp:now-6*60_000}).success).toBe(false);
    expect(ConfirmedBookingPointSchema.safeParse({...base,confirmed:false}).success).toBe(false);
    expect(ConfirmedBookingPointSchema.safeParse({latitude:27,longitude:81,source:'MAP',confirmed:true}).success).toBe(true);
    expect(ConfirmedBookingPointSchema.safeParse({latitude:27,longitude:81,source:'MAP',confirmed:true,accuracy:20}).success).toBe(false);
    expect(ConfirmedBookingPointSchema.safeParse({latitude:27,longitude:81,source:'SAVED',confirmed:true}).success).toBe(true);
    expect(UrgentLocationSchema.safeParse({...base,accuracy:1001}).success).toBe(false);
    expect(UrgentLocationSchema.safeParse({latitude:27,longitude:81,source:'MAP',confirmed:true}).success).toBe(true);
    expect(BookingInputSchema.shape.pickupPoint.safeParse({...base,confirmed:false}).success).toBe(false);
  });
});
