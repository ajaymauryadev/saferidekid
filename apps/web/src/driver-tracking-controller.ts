import type {LocationState} from '@saferide/shared';

export type Duty={kind:'run'|'booking';tripId:string};
export type Reading=Duty&{sessionId:string;requestId:string;latitude:number;longitude:number;accuracy:number;heading:number|null;speed:number|null;observedAt:string};
export type TrackingTransport={status:(duty:Duty)=>Promise<LocationState>;start:(duty:Duty&{enabled:true;idempotencyKey:string})=>Promise<LocationState>;stop:(duty:Duty&{enabled:false;sessionId:string})=>Promise<LocationState>;heartbeat:(duty:Duty&{sessionId:string})=>Promise<LocationState>;point:(reading:Reading)=>Promise<LocationState>&{cancel?:()=>void}};
export type TrackingView={sharing:boolean;busy:boolean;message:string;lastSent:{at:string;accuracy:number;freshnessMs:number}|null};
const maxAgeMs=60_000;
const code=(error:unknown)=>{const e=error as {status?:unknown;data?:{error?:{code?:string}}};return {status:e?.status,code:e?.data?.error?.code};};
const fresh=(reading:Reading)=>{const age=Date.now()-Date.parse(reading.observedAt);return Number.isFinite(age)&&age>=-1000&&age<maxAgeMs;};

export class DriverTrackingController{
  private sessionId:string|null=null;
  private watchId:number|null=null;
  private watchToken=0;
  private heartbeatTimer:number|null=null;
  private uploadTimer:number|null=null;
  private inFlight=false;
  private cancelPoint:(()=>void)|null=null;
  private pending:Reading|null=null;
  private lastAttempt=0;
  private lastAccepted=0;
  private lastObserved=0;
  private failures=0;
  private generation=0;
  private disposed=false;
  private checking=false;
  private heartbeatBusy=false;
  private stopRequested=false;
  private stopAttempts=0;
  private stopBusy=false;
  private view:TrackingView={sharing:false,busy:false,message:'GPS is off. Share only while this assigned trip is active.',lastSent:null};
  constructor(private duty:Duty,private transport:TrackingTransport,private publish:(view:TrackingView)=>void,private movingMs=7_500,private stationaryMs=30_000){this.movingMs=Math.min(10_000,Math.max(5_000,movingMs));this.stationaryMs=Math.min(60_000,Math.max(15_000,stationaryMs));}
  mount(){window.addEventListener('online',this.online);window.addEventListener('offline',this.offline);document.addEventListener('visibilitychange',this.visibility);this.emit();void this.recover();}
  private emit(patch:Partial<TrackingView>={}){this.view={...this.view,...patch};if(!this.disposed)this.publish({...this.view});}
  private clearUploadTimer(){if(this.uploadTimer!==null)window.clearTimeout(this.uploadTimer);this.uploadTimer=null;}
  private clearCollection(){++this.watchToken;if(this.watchId!==null)navigator.geolocation.clearWatch(this.watchId);this.watchId=null;if(this.heartbeatTimer!==null)window.clearInterval(this.heartbeatTimer);this.heartbeatTimer=null;this.clearUploadTimer();this.pending=null;this.cancelPoint?.();this.cancelPoint=null;}
  private startHeartbeat(){if(this.heartbeatTimer===null&&this.sessionId&&!document.hidden)this.heartbeatTimer=window.setInterval(()=>void this.heartbeat(),15_000);}
  private watch(){if(this.disposed||!this.sessionId||document.hidden||this.watchId!==null)return;
    if(!navigator.geolocation){this.emit({message:'GPS unavailable in this browser.'});return;}
    const token=++this.watchToken;
    this.watchId=navigator.geolocation.watchPosition(position=>{if(token===this.watchToken)this.observe(position);},error=>{
      if(this.disposed||token!==this.watchToken)return;
      if(error.code===1){this.emit({message:'GPS permission denied. Enable it in browser settings to share.'});void this.stop();}
      else this.emit({message:error.code===3?'GPS timed out. Check device location settings.':'GPS unavailable. Check signal and try again.'});
    },{enableHighAccuracy:true,maximumAge:0,timeout:20_000});
  }
  private observe(position:GeolocationPosition){
    const {latitude,longitude,accuracy,heading,speed}=position.coords,timestamp=position.timestamp;
    if(!this.sessionId||this.disposed||document.hidden||!Number.isFinite(timestamp)||timestamp<=this.lastObserved||Date.now()-timestamp>=maxAgeMs||timestamp>Date.now()+1000)return;
    if(![latitude,longitude,accuracy].every(Number.isFinite)||Math.abs(latitude)>90||Math.abs(longitude)>180||accuracy<0||accuracy>5000){this.emit({message:'GPS accuracy exceeds 5 km. Waiting for a better reading.'});return;}
    this.lastObserved=timestamp;
    const reading:Reading={...this.duty,sessionId:this.sessionId,requestId:crypto.randomUUID(),latitude,longitude,accuracy,heading:Number.isFinite(heading)&&heading!==null&&heading>=0&&heading<=360?heading:null,speed:Number.isFinite(speed)&&speed!==null&&speed>=0&&speed<=80?speed:null,observedAt:new Date(timestamp).toISOString()};
    this.queue(reading);
  }
  queue(reading:Reading){if(!this.sessionId||this.stopRequested||reading.sessionId!==this.sessionId||!fresh(reading))return;
    if(!this.pending||Date.parse(reading.observedAt)>Date.parse(this.pending.observedAt))this.pending=reading;
    this.schedule();
  }
  private schedule(delay=0){this.clearUploadTimer();if(!this.sessionId||this.stopRequested||this.checking||!this.pending||this.inFlight||document.hidden||!navigator.onLine)return;
    if(!fresh(this.pending)){this.pending=null;return;}
    const interval=(this.pending.speed??0)>0.5?this.movingMs:this.stationaryMs;
    const wait=Math.max(delay,this.lastAccepted+interval-Date.now(),0);
    this.uploadTimer=window.setTimeout(()=>{this.uploadTimer=null;void this.upload();},wait);
  }
  private async upload(){if(this.inFlight||!this.sessionId||this.stopRequested||this.checking||!this.pending||document.hidden||!navigator.onLine)return;
    const reading=this.pending;this.pending=null;if(!fresh(reading))return;
    this.inFlight=true;this.lastAttempt=Date.now();const version=this.generation;
    try{const request=this.transport.point(reading);this.cancelPoint=request.cancel??null;const accepted=await request;
      if(version!==this.generation||this.disposed||reading.sessionId!==this.sessionId)return;
      if(!accepted.sharing||accepted.sessionId!==this.sessionId){this.suspend('Tracking session expired or changed. Refreshing server status.');void this.recover();return;}
      this.failures=0;this.lastAccepted=Date.now();
      this.emit({lastSent:{at:reading.observedAt,accuracy:reading.accuracy,freshnessMs:accepted.freshnessMs},message:'Location sent. Keep this page open in the foreground.'});
    }catch(error){if(version!==this.generation||this.disposed)return;
      const failure=code(error);
      if(failure.status===401||failure.status===403){this.suspend('Session authorization failed. Sign in again.');return;}
      if(failure.status===404||failure.code==='SESSION_REVOKED'||failure.code==='PUBLISHER_ACTIVE'||failure.code==='LOCATION_CONFLICT'){
        this.suspend('Tracking session expired or changed. Refreshing server status.');void this.recover();return;
      }
      if(failure.code==='LOCATION_STALE'||failure.code==='LOCATION_JUMP'||failure.code==='LOCATION_OUT_OF_ORDER'||failure.status===400){this.emit({message:'GPS reading rejected. Waiting for a new reading.'});return;}
      if(failure.status===429||failure.code==='LOCATION_THROTTLED'){this.pending=this.newer(this.pending,reading);this.failures=Math.min(this.failures+1,3);this.emit({message:'Server upload interval reached. Waiting to retry.'});this.lastAccepted=Math.max(this.lastAccepted,this.lastAttempt);return;}
      this.failures=Math.min(this.failures+1,4);
      if(this.failures<=3)this.pending=this.newer(this.pending,reading);
      this.emit({message:navigator.onLine?'Upload failed. Retrying a fresh reading.':'Offline. GPS uploads paused until connection returns.'});
    }finally{this.cancelPoint=null;this.inFlight=false;if(version===this.generation&&this.sessionId&&this.pending)this.schedule(this.failures?Math.min(2000*2**(this.failures-1),15_000):0);}
  }
  private newer(a:Reading|null,b:Reading){return a&&Date.parse(a.observedAt)>Date.parse(b.observedAt)?a:b;}
  private async heartbeat(){if(this.heartbeatBusy||!this.sessionId||this.stopRequested||this.checking||document.hidden||!navigator.onLine)return;
    this.heartbeatBusy=true;const version=this.generation,id=this.sessionId;
    try{const result=await this.transport.heartbeat({...this.duty,sessionId:id});if(version===this.generation&&(!result.sharing||result.sessionId!==id))void this.recover();}
    catch(error){if(version!==this.generation)return;const failure=code(error);if(failure.status===401||failure.status===403)this.suspend('Session authorization failed. Sign in again.');else if(failure.status===404||failure.status===409)void this.recover();}
    finally{this.heartbeatBusy=false;}
  }
  async recover(){if(this.disposed||this.checking||!navigator.onLine)return;
    this.checking=true;const version=this.generation;
    try{const status=await this.transport.status(this.duty);if(this.disposed||version!==this.generation)return;
      const confirmed=status.sharing?status.sessionId??null:null,previous=this.sessionId;
      if(confirmed!==previous){this.clearCollection();this.lastObserved=0;this.lastAccepted=0;this.failures=0;}
      this.sessionId=confirmed;
      if(this.stopRequested){if(!confirmed){this.stopRequested=false;this.stopAttempts=0;this.emit({sharing:false,message:'GPS sharing stopped.'});}else if(confirmed!==previous){this.sessionId=null;this.stopRequested=false;this.emit({sharing:false,message:'Tracking session changed. GPS updates remain paused.'});}else{this.emit({sharing:true,message:'Stop is pending server confirmation. GPS updates are paused.'});void this.stopRequest(confirmed);}return;}
      this.emit({sharing:!!this.sessionId,message:this.sessionId?document.hidden?'Page hidden. Foreground GPS updates paused.':'Connected. Waiting for the next GPS reading.':'GPS is off. Share only while this assigned trip is active.'});
      if(this.sessionId){this.startHeartbeat();this.watch();}else this.clearCollection();
    }catch(error){if(version!==this.generation||this.disposed)return;const failure=code(error);if(failure.status===401||failure.status===403||failure.status===404)this.suspend(failure.status===404?'Duty unavailable. GPS sharing stopped.':'Session authorization failed. Sign in again.');else{this.emit({message:'Could not confirm server sharing status. Reconnect and retry.'});if(this.stopRequested){this.clearUploadTimer();this.uploadTimer=window.setTimeout(()=>{this.uploadTimer=null;void this.recover();},15_000);}}}
    finally{this.checking=false;if(!this.stopRequested&&this.sessionId)this.schedule();}
  }
  async start(){if(this.disposed||this.view.busy||this.sessionId)return;
    if(this.checking){this.emit({message:'Checking server sharing status…'});return;}
    if(!window.isSecureContext){this.emit({message:'GPS needs HTTPS.'});return;}
    if(!navigator.geolocation){this.emit({message:'GPS unavailable in this browser.'});return;}
    const version=++this.generation;this.emit({busy:true,message:'Requesting server permission to share GPS…'});
    try{const result=await this.transport.start({...this.duty,enabled:true,idempotencyKey:crypto.randomUUID()});
      if(this.disposed||version!==this.generation){if(result.sessionId)void this.transport.stop({...this.duty,enabled:false,sessionId:result.sessionId}).catch(()=>{});return;}
      if(!result.sharing||!result.sessionId)throw Error('Start was not acknowledged');
      this.sessionId=result.sessionId;this.lastObserved=0;this.lastAccepted=0;this.failures=0;this.stopRequested=false;
      this.emit({sharing:true,message:'Requesting browser GPS permission…'});this.startHeartbeat();this.watch();
    }catch{if(version===this.generation){this.emit({message:'Could not confirm GPS sharing with server. Checking server status…'});void this.recover();}}
    finally{if(version===this.generation)this.emit({busy:false});}
  }
  async stop(){if(this.disposed||this.view.busy||this.stopBusy)return;
    const id=this.sessionId;if(!id){await this.recover();return;}
    if(!this.stopRequested){++this.generation;this.stopRequested=true;this.stopAttempts=0;this.clearCollection();}
    this.emit({busy:true,message:'Confirming GPS stop with server…'});
    await this.stopRequest(id);
  }
  private async stopRequest(id:string){if(this.disposed||this.stopBusy||!this.stopRequested||this.sessionId!==id)return;
    this.stopBusy=true;
    const version=this.generation;
    try{const result=await this.transport.stop({...this.duty,enabled:false,sessionId:id});
      if(this.disposed||version!==this.generation)return;
      if(result.sharing)throw Error('Stop was not acknowledged');
      this.sessionId=null;this.stopRequested=false;this.stopAttempts=0;this.emit({sharing:false,message:'GPS sharing stopped.'});
    }catch(error){if(this.disposed||version!==this.generation)return;
      const failure=code(error);
      if(failure.status===401||failure.status===403||failure.status===404||failure.status===409){this.sessionId=null;this.stopRequested=false;this.emit({sharing:false,message:'Tracking session is no longer authorized.'});}
      else{this.stopAttempts=Math.min(this.stopAttempts+1,4);this.emit({message:'Could not confirm stop with server. GPS updates are paused; retrying.'});if(navigator.onLine){this.clearUploadTimer();this.uploadTimer=window.setTimeout(()=>{this.uploadTimer=null;void this.recover();},Math.min(2_000*2**(this.stopAttempts-1),15_000));}}
    }finally{this.stopBusy=false;if(!this.disposed&&version===this.generation)this.emit({busy:false});}
  }
  private suspend(message:string){this.clearCollection();this.sessionId=null;this.stopRequested=false;this.emit({sharing:false,message});}
  private online=()=>{this.emit({message:'Connected. Checking server sharing status…'});void this.recover();};
  private offline=()=>{this.clearUploadTimer();this.emit({message:'Offline. GPS uploads paused until connection returns.'});};
  private visibility=()=>{if(document.hidden){this.clearCollection();this.emit({message:'Page hidden. Foreground GPS updates paused.'});}else void this.recover();};
  dispose(){if(this.disposed)return;this.disposed=true;++this.generation;this.clearCollection();window.removeEventListener('online',this.online);window.removeEventListener('offline',this.offline);document.removeEventListener('visibilitychange',this.visibility);if(this.sessionId)void this.transport.stop({...this.duty,enabled:false,sessionId:this.sessionId}).catch(()=>{});this.sessionId=null;}
}
