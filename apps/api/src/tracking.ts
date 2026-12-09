import {createHash,randomUUID} from 'node:crypto';
import {Router,type Response} from 'express';
import mongoose,{Schema} from 'mongoose';
import {LocationUploadSchema,LocationStateSchema,TrackingDutySchema,TrackingStartSchema,TrackingStopSchema,TrackingHeartbeatSchema} from '@saferide/shared';
import {requireAuth,requireCsrf,requireOrigin,requireRole,requireAbility} from './auth.js';
import {SchoolRun} from './run-models.js';
import {CustomerBooking,SchoolChild,SchoolSubscription,GuardianStudentLink} from './customer-models.js';
import {User,Session} from './auth-models.js';
import {SchoolRoute,ScheduleBlock,Business} from './models.js';
import {trackingChanged} from './tracking-events.js';

type Kind='run'|'booking';
const configured=(name:string,fallback:number,min:number,max:number)=>{const n=Number(process.env[name]);return Number.isFinite(n)&&n>=min?Math.min(n,max):fallback;};
export const trackingPolicy={recentMs:configured('TRACKING_RECENT_MS',15_000,5_000,15_000),delayedMs:configured('TRACKING_DELAYED_MS',60_000,15_000,60_000),heartbeatTargetMs:15_000,leaseMs:configured('TRACKING_LEASE_MS',45_000,30_000,60_000),uploadIntervalMs:configured('TRACKING_UPLOAD_INTERVAL_MS',7_500,5_000,10_000)};
const TrackingSchema=new Schema({businessId:{type:Schema.Types.ObjectId,required:true},kind:{type:String,enum:['run','booking'],required:true},tripId:{type:Schema.Types.ObjectId,required:true},vehicleId:{type:Schema.Types.ObjectId,required:true},driverId:{type:Schema.Types.ObjectId,required:true},sessionId:{type:String,default:null},startKey:{type:String,default:null},authSessionId:{type:Schema.Types.ObjectId,default:null},sharing:{type:Boolean,default:false},startedAt:{type:Date,default:null},stoppedAt:{type:Date,default:null},stoppedReason:{type:String,default:null},heartbeatAt:{type:Date,default:null},leaseUntil:{type:Date,default:null},latitude:{type:Number,default:null},longitude:{type:Number,default:null},accuracy:{type:Number,default:null},heading:{type:Number,default:null},speed:{type:Number,default:null},observedAt:{type:Date,default:null},receivedAt:{type:Date,default:null},lastRequestId:{type:String,default:null},lastRequestHash:{type:String,default:null},revision:{type:Number,default:0},expiresAt:{type:Date,required:true}},{timestamps:false});
TrackingSchema.index({businessId:1,kind:1,tripId:1},{unique:true});
TrackingSchema.index({expiresAt:1},{expireAfterSeconds:0});
export const TripLocation=mongoose.model('TripLocation',TrackingSchema);
const key=(v:unknown)=>String(v);
const error=(res:Response,status:number,code:string,message:string)=>res.status(status).json({error:{code,message}});
const retention=async(businessId:unknown)=>{const b=await Business.findById(businessId).select('gpsRetentionDays').lean();return Math.min(Math.max(b?.gpsRetentionDays??1,1),365)*86_400_000;};
const activeBooking=(b:{status:string;actualStartedAt?:Date|null;actualEndedAt?:Date|null})=>b.status==='IN_PROGRESS'&&!!b.actualStartedAt&&!b.actualEndedAt;
async function trip(kind:string,tripId:string,businessId:unknown){if(!mongoose.isValidObjectId(tripId))return null;if(kind==='run'){const run=await SchoolRun.findOne({_id:tripId,businessId,status:'ACTIVE'});if(!run)return null;if(await SchoolRoute.exists({_id:run.routeId,businessId,driverId:run.driverId,vehicleId:run.vehicleId,active:true}))return run;await revokeTrackingForTrip(businessId,'run',tripId);return null;}if(kind!=='booking')return null;const booking=await CustomerBooking.findOne({_id:tripId,businessId,status:'IN_PROGRESS',actualStartedAt:{$ne:null},actualEndedAt:null});return booking?.driverId&&booking.vehicleId?booking:null;}
async function authorized(kind:Kind,record:{_id:unknown;businessId:unknown;driverId?:unknown;vehicleId?:unknown;rosterChildIds?:mongoose.Types.ObjectId[]|null;routeId?:unknown;customerId?:unknown},user:InstanceType<typeof User>,childId?:string){
 if(user.role==='OWNER'&&childId===undefined&&key(record.driverId)!==key(user._id))return true;
 if(user.role==='DRIVER'||user.role==='OWNER'&&user.abilities.includes('DRIVER_DUTY'))return key(record.driverId)===key(user._id)&&(kind==='run'?!!await SchoolRoute.exists({_id:record.routeId,businessId:user.businessId,driverId:user._id,vehicleId:record.vehicleId,active:true}):!!await ScheduleBlock.exists({businessId:user.businessId,type:'BOOKING',relatedId:record._id,driverId:user._id,vehicleId:record.vehicleId,active:true}));
 if(user.role==='STUDENT'&&kind==='run'&&childId&&key(user.studentProfileId)===childId){const child=await SchoolChild.findOne({_id:childId,businessId:user.businessId,status:'ACTIVE'}).select('subscriptionId routeId').lean();return !!child&&!!await SchoolSubscription.exists({_id:child.subscriptionId,businessId:user.businessId,status:'ACTIVE'})&&!!(record.rosterChildIds?record.rosterChildIds.some(id=>key(id)===childId):key(child.routeId)===key(record.routeId));}
 if(user.role!=='CUSTOMER')return false;
 if(kind==='booking')return key(record.customerId)===key(user._id);
 if(!childId||!mongoose.isValidObjectId(childId))return false;
 const child=await SchoolChild.findOne({_id:childId,businessId:user.businessId,status:'ACTIVE'}).select('customerId subscriptionId routeId').lean();
 if(!child||!(record.rosterChildIds?record.rosterChildIds.some(id=>key(id)===childId):key(child.routeId)===key(record.routeId)))return false;
 if(!await SchoolSubscription.exists({_id:child.subscriptionId,businessId:user.businessId,status:'ACTIVE'}))return false;
 return key(child.customerId)===key(user._id)||!!await GuardianStudentLink.exists({businessId:user.businessId,childId,customerId:user._id,status:'APPROVED'});
}
async function dutyStillAssigned(kind:Kind,tripId:string,user:InstanceType<typeof User>,driverId:unknown,vehicleId:unknown){const current=await trip(kind,tripId,user.businessId);return !!current&&key(current.driverId)===key(driverId)&&key(current.vehicleId)===key(vehicleId)&&await authorized(kind,current,user);}
function output(kind:Kind,record:{_id:unknown;vehicleId?:unknown;driverId?:unknown},saved:InstanceType<typeof TripLocation>|null,driver=false){
 const point=saved&&key(saved.driverId)===key(record.driverId)&&key(saved.vehicleId)===key(record.vehicleId)?saved:null;
 const now=Date.now(),active=!!point?.sharing&&!!point.leaseUntil&&point.leaseUntil.getTime()>now;
 const permission=active?'ACTIVE':point?.sharing||point?.stoppedReason==='EXPIRED'?'EXPIRED':'STOPPED';
 const connected=active&&!!point?.heartbeatAt&&now-point.heartbeatAt.getTime()<=trackingPolicy.leaseMs;
 const hasFix=!!point?.observedAt&&point.latitude!=null&&point.longitude!=null;
 const age=hasFix?now-point!.observedAt!.getTime():Infinity;
 const quality=!hasFix||point?.accuracy==null?'UNKNOWN':point.accuracy<=50?'GOOD':point.accuracy<=100?'APPROXIMATE':point.accuracy<=500?'POOR':'UNRELIABLE';
 const freshness=!hasFix?'NONE':age<=trackingPolicy.recentMs&&age>=-1000?'RECENT':age<=trackingPolicy.delayedMs&&age>=-1000?'DELAYED':'STALE';
 const state=!point?'NO_LOCATION':!active?'DISABLED':!hasFix?'NO_LOCATION':connected&&freshness==='RECENT'&&(quality==='GOOD'||quality==='APPROXIMATE')?'FRESH':'STALE';
 const visible=active&&hasFix;
 return LocationStateSchema.parse({freshnessMs:trackingPolicy.recentMs,kind,tripId:key(record._id),vehicleId:key(record.vehicleId),state,latitude:visible?point!.latitude:null,longitude:visible?point!.longitude:null,accuracy:visible?point!.accuracy:null,speed:visible?point!.speed??null:null,heading:visible?point!.heading??null:null,observedAt:visible?point!.observedAt?.toISOString()??null:null,receivedAt:visible?point!.receivedAt?.toISOString()??null:null,heartbeatAt:active?point!.heartbeatAt?.toISOString()??null:null,leaseUntil:active?point!.leaseUntil?.toISOString()??null:null,connectivity:!point?'UNKNOWN':connected?'CONNECTED':'LOST',trackingPermission:permission,locationAvailability:hasFix?'AVAILABLE':'NO_FIX',gpsQuality:quality,observationFreshness:freshness,tripLifecycle:'ACTIVE',revision:point?.revision??0,sessionId:active?point!.sessionId:null,sharing:active});
}
async function currentPoint(point:InstanceType<typeof TripLocation>|null){
 if(!point?.sharing)return point;
 if(!point.leaseUntil||point.leaseUntil.getTime()<=Date.now()){await expireTrackingForTrip(point.businessId,point.kind as Kind,point.tripId);return TripLocation.findById(point._id);}
 const [driver,session]=await Promise.all([User.findOne({_id:point.driverId,businessId:point.businessId,status:'ACTIVE'}).select('role abilities authVersion'),point.authSessionId?Session.findOne({_id:point.authSessionId,businessId:point.businessId,userId:point.driverId,revokedAt:null,expiresAt:{$gt:new Date()}}).select('authVersion'):null]);
 if(driver&&session&&driver.authVersion===session.authVersion&&(driver.role==='DRIVER'||driver.role==='OWNER'&&driver.abilities.includes('DRIVER_DUTY')))return point;
 await revokeTrackingForTrip(point.businessId,point.kind as Kind,point.tripId);
 return TripLocation.findById(point._id);
}
export async function locationForUser(kind:Kind,tripId:string,user:InstanceType<typeof User>,childId?:string){const record=await trip(kind,tripId,user.businessId);if(!record||!await authorized(kind,record,user,childId))return null;let point=await TripLocation.findOne({businessId:user.businessId,kind,tripId});if(point?.sharing&&(key(point.driverId)!==key(record.driverId)||key(point.vehicleId)!==key(record.vehicleId))){await revokeTrackingForTrip(user.businessId,kind,tripId);point=await TripLocation.findById(point._id);}return output(kind,record,await currentPoint(point));}
export async function revokeTrackingForTrip(businessId:unknown,kind:Kind,tripId:unknown){const now=new Date();const result=await TripLocation.updateOne({businessId,kind,tripId,sharing:true},{$set:{sharing:false,leaseUntil:now,stoppedAt:now,stoppedReason:'STOPPED'},$inc:{revision:1}});if(result.modifiedCount)trackingChanged(kind,key(tripId));}
async function expireTrackingForTrip(businessId:unknown,kind:Kind,tripId:unknown){const now=new Date();const result=await TripLocation.updateOne({businessId,kind,tripId,sharing:true,leaseUntil:{$lte:now}},{$set:{sharing:false,stoppedAt:now,stoppedReason:'EXPIRED'},$inc:{revision:1}});if(result.modifiedCount)trackingChanged(kind,key(tripId));}
export async function revokeTrackingForAuthSession(authSessionId:unknown){const rows=await TripLocation.find({authSessionId,sharing:true}).select('businessId kind tripId').lean();const now=new Date();await TripLocation.updateMany({authSessionId,sharing:true},{$set:{sharing:false,leaseUntil:now,stoppedAt:now,stoppedReason:'STOPPED'},$inc:{revision:1}});for(const row of rows)trackingChanged(row.kind as Kind,key(row.tripId));}
const distanceMeters=(a:{latitude:number;longitude:number},b:{latitude:number;longitude:number})=>{const rad=Math.PI/180,dLat=(b.latitude-a.latitude)*rad,dLon=(b.longitude-a.longitude)*rad,s=Math.sin(dLat/2)**2+Math.cos(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(dLon/2)**2;return 12742000*Math.asin(Math.min(1,Math.sqrt(s)));};
const observationHash=(data:{latitude:number;longitude:number;accuracy:number;heading?:number|null;speed?:number|null;observedAt:string})=>createHash('sha256').update(JSON.stringify([data.latitude,data.longitude,data.accuracy,data.heading??null,data.speed??null,new Date(data.observedAt).getTime()])).digest('hex');
export function createTrackingRouter(webOrigin:string){const router=Router();router.use(requireOrigin(webOrigin),requireAuth);
 router.post('/sharing',requireCsrf,requireAbility('DRIVER_DUTY'),async(req,res,next)=>{try{
   const start=TrackingStartSchema.safeParse(req.body),stop=TrackingStopSchema.safeParse(req.body),parsed=start.success?start:stop;
   if(!parsed.success)return error(res,400,'VALIDATION_ERROR','Choose an active assigned duty and valid session request.');
   const {kind,tripId}=parsed.data,user=req.auth!.user,record=await trip(kind,tripId,user.businessId);
   if(!record||key(record.driverId)!==key(user._id)||!await authorized(kind,record,user))return error(res,404,'NOT_FOUND','Active trip not found.');
   const scope={businessId:user.businessId,kind,tripId},now=new Date(),existing=await TripLocation.findOne(scope);
   if(start.success){
     const sessionKey=start.data.idempotencyKey;
     if(existing?.sharing&&existing.leaseUntil&&existing.leaseUntil>now){
       if(existing.startKey===sessionKey&&key(existing.authSessionId)===key(req.auth!.session._id))return res.json(output(kind,record,existing,true));
       return error(res,409,'PUBLISHER_ACTIVE','This duty already has an active tracking publisher.');
     }
     if(existing?.startKey===sessionKey)return error(res,409,'START_REPLAYED','This start request has expired. Confirm consent again.');
     const values={vehicleId:record.vehicleId,driverId:user._id,sessionId:randomUUID(),startKey:sessionKey,authSessionId:req.auth!.session._id,sharing:true,startedAt:now,stoppedAt:null,stoppedReason:null,heartbeatAt:now,leaseUntil:new Date(now.getTime()+trackingPolicy.leaseMs),latitude:null,longitude:null,accuracy:null,heading:null,speed:null,observedAt:null,receivedAt:null,lastRequestId:null,lastRequestHash:null,expiresAt:new Date(now.getTime()+await retention(user.businessId))};
     let point;
     if(existing)point=await TripLocation.findOneAndUpdate({...scope,$and:[{$or:[{revision:existing.revision},{revision:{$exists:false}}]},{$or:[{sharing:false},{leaseUntil:{$lte:now}},{leaseUntil:null}]}]},{$set:values,$inc:{revision:1}},{new:true});
     else try{point=await TripLocation.create({...scope,...values,revision:1});}catch(e){if((e as {code?:number}).code!==11000)throw e;}
     if(!point){const latest=await TripLocation.findOne(scope);if(latest?.sharing&&latest.leaseUntil&&latest.leaseUntil>now&&latest.startKey===sessionKey&&key(latest.authSessionId)===key(req.auth!.session._id))return res.json(output(kind,record,latest,true));return error(res,409,'PUBLISHER_ACTIVE','Tracking session changed. Refresh its status.');}
     if(!await dutyStillAssigned(kind,tripId,user,record.driverId,record.vehicleId)){await revokeTrackingForTrip(user.businessId,kind,tripId);return error(res,409,'SESSION_REVOKED','Duty changed while tracking was starting.');}
     if(!(await currentPoint(point))?.sharing)return error(res,409,'SESSION_REVOKED','Publisher permission changed while tracking was starting.');
     trackingChanged(kind,tripId);return res.json(output(kind,record,point,true));
   }
   const stopData=stop.data!;
   const point=await TripLocation.findOneAndUpdate({...scope,driverId:user._id,vehicleId:record.vehicleId,authSessionId:req.auth!.session._id,sessionId:stopData.sessionId,sharing:true},{$set:{sharing:false,stoppedAt:now,stoppedReason:'STOPPED',leaseUntil:now},$inc:{revision:1}},{new:true});
   if(point){trackingChanged(kind,tripId);return res.json(output(kind,record,point,true));}
   const latest=await TripLocation.findOne(scope);
   if(latest?.sessionId===stopData.sessionId&&!latest.sharing&&key(latest.authSessionId)===key(req.auth!.session._id))return res.json(output(kind,record,latest,true));
   return error(res,409,'SESSION_REVOKED','Tracking session is stopped or replaced.');
 }catch(e){return next(e);}});
 router.get('/status/:kind/:tripId',requireAbility('DRIVER_DUTY'),async(req,res,next)=>{try{const parsed=TrackingDutySchema.safeParse(req.params);if(!parsed.success)return error(res,400,'VALIDATION_ERROR','Invalid duty.');const {kind,tripId}=parsed.data,user=req.auth!.user,record=await trip(kind,tripId,user.businessId);if(!record||key(record.driverId)!==key(user._id)||!await authorized(kind,record,user))return error(res,404,'NOT_FOUND','Active trip not found.');const point=await currentPoint(await TripLocation.findOne({businessId:user.businessId,kind,tripId}));return res.json(output(kind,record,point,!!point&&key(point.authSessionId)===key(req.auth!.session._id)));}catch(e){return next(e);}});
 router.post('/heartbeat',requireCsrf,requireAbility('DRIVER_DUTY'),async(req,res,next)=>{const parsed=TrackingHeartbeatSchema.safeParse(req.body);if(!parsed.success)return error(res,400,'VALIDATION_ERROR','Invalid tracking session.');try{const {kind,tripId,sessionId}=parsed.data,user=req.auth!.user,record=await trip(kind,tripId,user.businessId);if(!record||key(record.driverId)!==key(user._id)||!await authorized(kind,record,user))return error(res,404,'NOT_FOUND','Active trip not found.');const now=new Date(),point=await TripLocation.findOneAndUpdate({businessId:user.businessId,kind,tripId,driverId:user._id,vehicleId:record.vehicleId,authSessionId:req.auth!.session._id,sessionId,sharing:true,leaseUntil:{$gt:now}},{$set:{heartbeatAt:now,leaseUntil:new Date(now.getTime()+trackingPolicy.leaseMs)},$inc:{revision:1}},{new:true});if(!point){await expireTrackingForTrip(user.businessId,kind,tripId);return error(res,409,'SESSION_REVOKED','Tracking session expired or stopped.');}if(!await dutyStillAssigned(kind,tripId,user,record.driverId,record.vehicleId)){await revokeTrackingForTrip(user.businessId,kind,tripId);return error(res,409,'SESSION_REVOKED','Duty changed while heartbeat was received.');}if(!(await currentPoint(point))?.sharing)return error(res,409,'SESSION_REVOKED','Publisher permission changed while heartbeat was received.');trackingChanged(kind,tripId);return res.json(output(kind,record,point,true));}catch(e){return next(e);}});
 router.post('/point',requireCsrf,requireAbility('DRIVER_DUTY'),async(req,res,next)=>{const parsed=LocationUploadSchema.safeParse(req.body);if(!parsed.success)return error(res,400,'VALIDATION_ERROR','Location values are invalid.');try{
   const data=parsed.data,{kind,tripId,latitude,longitude,accuracy,observedAt,sessionId,requestId}=data,user=req.auth!.user,record=await trip(kind,tripId,user.businessId),requestHash=observationHash(data);
   if(!record||key(record.driverId)!==key(user._id)||!await authorized(kind,record,user))return error(res,404,'NOT_FOUND','Active trip not found.');
   const time=new Date(observedAt),now=new Date();
   const scope={businessId:user.businessId,kind,tripId,driverId:user._id,vehicleId:record.vehicleId,authSessionId:req.auth!.session._id,sessionId,sharing:true,leaseUntil:{$gt:now}};
   const previous=await TripLocation.findOne(scope);
   if(!previous)return error(res,409,'SESSION_REVOKED','Tracking session expired, stopped or replaced.');
   if(previous.lastRequestId===requestId)return previous.lastRequestHash===requestHash?res.json(output(kind,record,previous,true)):error(res,409,'REQUEST_ID_CONFLICT','Request ID was already used for another observation.');
   if(time.getTime()>now.getTime()+1000||now.getTime()-time.getTime()>60_000)return error(res,400,'LOCATION_STALE','Location observation is too old.');
   if(previous.observedAt&&time<=previous.observedAt)return error(res,409,'LOCATION_OUT_OF_ORDER','Observation is not newer than the accepted point.');
   if(previous.receivedAt&&now.getTime()-previous.receivedAt.getTime()<trackingPolicy.uploadIntervalMs)return error(res,429,'LOCATION_THROTTLED','Wait for the next upload interval.');
   if(previous.observedAt&&previous.latitude!=null&&previous.longitude!=null&&previous.accuracy!=null){const elapsed=Math.max(0,(time.getTime()-previous.observedAt.getTime())/1000);const allowance=200+55*elapsed+previous.accuracy+accuracy;if(distanceMeters({latitude:previous.latitude,longitude:previous.longitude},{latitude,longitude})>allowance)return error(res,400,'LOCATION_JUMP','Observation movement is implausible. Retry with a new GPS fix.');}
   const point=await TripLocation.findOneAndUpdate({...scope,revision:previous.revision,$or:[{observedAt:null},{observedAt:{$lt:time}}],$and:[{$or:[{receivedAt:null},{receivedAt:{$lte:new Date(now.getTime()-trackingPolicy.uploadIntervalMs)}}]}]},{$set:{latitude,longitude,accuracy,heading:data.heading??null,speed:data.speed??null,observedAt:time,receivedAt:now,lastRequestId:requestId,lastRequestHash:requestHash,expiresAt:new Date(now.getTime()+await retention(user.businessId))},$inc:{revision:1}},{new:true});
   if(!point){const latest=await TripLocation.findOne(scope);if(latest?.lastRequestId===requestId)return latest.lastRequestHash===requestHash?res.json(output(kind,record,latest,true)):error(res,409,'REQUEST_ID_CONFLICT','Request ID was already used for another observation.');return error(res,409,'LOCATION_CONFLICT','Tracking session or observation changed. Refresh status.');}
   if(!await dutyStillAssigned(kind,tripId,user,record.driverId,record.vehicleId)){await revokeTrackingForTrip(user.businessId,kind,tripId);return error(res,409,'SESSION_REVOKED','Duty changed while observation was received.');}
   const acknowledged=await currentPoint(await TripLocation.findById(point._id));
   if(!acknowledged?.sharing||acknowledged.sessionId!==sessionId)return error(res,409,'SESSION_REVOKED','Publisher permission or consent changed while observation was received.');
   trackingChanged(kind,tripId);return res.json(output(kind,record,acknowledged,true));
 }catch(e){return next(e);}});
 router.get('/active',requireRole('OWNER'),async(req,res,next)=>{try{const user=req.auth!.user;const [runs,bookings]=await Promise.all([SchoolRun.find({businessId:user.businessId,status:'ACTIVE'}).select('_id vehicleId driverId routeId date session').lean(),CustomerBooking.find({businessId:user.businessId,status:'IN_PROGRESS',actualStartedAt:{$ne:null},actualEndedAt:null}).select('_id vehicleId driverId service status actualStartedAt actualEndedAt').lean()]);const assignedRuns=(await Promise.all(runs.map(async r=>await SchoolRoute.exists({_id:r.routeId,businessId:user.businessId,driverId:r.driverId,vehicleId:r.vehicleId,active:true})?r:null))).filter((r):r is typeof runs[number]=>!!r);const records=[...assignedRuns.map(r=>({kind:'run' as const,record:r})),...bookings.filter(activeBooking).map(r=>({kind:'booking' as const,record:r}))].filter(x=>x.record.vehicleId&&x.record.driverId);const points=await TripLocation.find({businessId:user.businessId,tripId:{$in:records.map(x=>x.record._id)}});const drivers=await User.find({businessId:user.businessId,_id:{$in:records.map(x=>x.record.driverId)},status:'ACTIVE'}).select('name mobile').lean();const driverById=new Map(drivers.map(d=>[key(d._id),d]));return res.json(await Promise.all(records.map(async({kind,record})=>{const driver=driverById.get(key(record.driverId));return {...output(kind,record,await currentPoint(points.find(p=>p.kind===kind&&key(p.tripId)===key(record._id))??null)),driverName:driver?.name??null,driverPhone:driver?.mobile&&/^\+[1-9]\d{7,14}$/.test(driver.mobile)?driver.mobile:null,label:kind==='run'?`School run · ${'session' in record?record.session:''}`:`Booking · ${'service' in record?record.service:''}`};})));}catch(e){return next(e);}});
 router.get('/:kind/:tripId',async(req,res,next)=>{try{const {kind,tripId}=req.params;if(kind!=='run'&&kind!=='booking')return error(res,404,'NOT_FOUND','Trip not found.');const user=req.auth!.user,record=await trip(kind,tripId,user.businessId);if(!record||!await authorized(kind,record,user,typeof req.query.childId==='string'?req.query.childId:undefined))return error(res,404,'NOT_FOUND','Active trip not found.');const point=await currentPoint(await TripLocation.findOne({businessId:user.businessId,kind,tripId}));return res.json(output(kind,record,point));}catch(e){return next(e);}});
 return router;
}
