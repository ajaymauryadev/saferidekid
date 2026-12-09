import { DurableObject, env as workerEnv } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import mongoose from 'mongoose';
import { createApp } from '../apps/api/src/app.js';
import { resolveSession, resolveSessionById } from '../apps/api/src/auth.js';
import { locationForUser } from '../apps/api/src/tracking.js';
import { onTrackingChange } from '../apps/api/src/tracking-events.js';
import {setReverseGeocoderConfig} from '../apps/api/src/public.js';

interface Env {
  ASSETS: Fetcher;
  API: DurableObjectNamespace<SafeRideApi>;
  MONGODB_URI: string;
  WEB_ORIGIN: string;
  REVERSE_GEOCODER_URL?: string;
  REVERSE_GEOCODER_FORMAT?: string;
  REVERSE_GEOCODER_API_KEY?: string;
}

const webOrigin = (workerEnv as Env).WEB_ORIGIN;
const app = createApp(webOrigin, webOrigin.startsWith('https:'), [new URL(webOrigin).host]);
mongoose.set('autoIndex', false);
app.listen(3000);
const handler = httpServerHandler({ port: 3000 });
type Selection = {kind:'run'|'booking';tripId:string;childId?:string};
type Attachment = {sessionId:string;joinVersion:number;selection?:Selection;lastRevision:number};
const livePath='/api/tracking/live';
const cookieToken=(header:string|null)=>header?.split(';').map(part=>part.trim()).find(part=>part.startsWith('sr_session='))?.slice('sr_session='.length);
function selectionFrom(value:unknown):Selection|null {
  if(!value||typeof value!=='object')return null;
  const raw=value as Partial<Selection>;
  if((raw.kind!=='run'&&raw.kind!=='booking')||typeof raw.tripId!=='string'||!mongoose.isValidObjectId(raw.tripId)||
    raw.childId!==undefined&&(typeof raw.childId!=='string'||!mongoose.isValidObjectId(raw.childId)))return null;
  return {kind:raw.kind,tripId:raw.tripId,childId:raw.childId};
}

export class SafeRideApi extends DurableObject<Env> {
  private connecting?: Promise<typeof mongoose>;

  private async ensureDatabase():Promise<boolean> {
    if (mongoose.connection.readyState !== 1) {
      this.connecting ??= mongoose.connect(this.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 10,
        minPoolSize: 0,
      }).finally(() => { this.connecting = undefined; });
      try { await this.connecting; } catch { return false; }
    }
    return true;
  }

  private async openTracking(request:Request):Promise<Response> {
    if(request.method!=='GET'||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')return new Response('WebSocket required.',{status:426});
    if(request.headers.get('Origin')!==this.env.WEB_ORIGIN)return new Response('Origin denied.',{status:403});
    const auth=await resolveSession(cookieToken(request.headers.get('Cookie')));
    if(!auth)return new Response('Unauthenticated.',{status:401});
    const pair=new WebSocketPair();
    const [client,server]=Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({sessionId:String(auth.session._id),joinVersion:0,lastRevision:-1} satisfies Attachment);
    return new Response(null,{status:101,webSocket:client});
  }

  private revoke(socket:WebSocket) {
    socket.serializeAttachment({...socket.deserializeAttachment() as Attachment,selection:undefined,lastRevision:-1});
    socket.send(JSON.stringify({type:'revoked'}));
    socket.close(1008,'Tracking access ended');
  }

  private async refresh(socket:WebSocket) {
    const saved=socket.deserializeAttachment() as Attachment|undefined;
    if(!saved?.selection)return;
    const auth=await resolveSessionById(saved.sessionId);
    const point=auth&&await locationForUser(saved.selection.kind,saved.selection.tripId,auth.user,saved.selection.childId);
    const current=socket.deserializeAttachment() as Attachment|undefined;
    if(current?.joinVersion!==saved.joinVersion||!current.selection)return;
    if(!point){this.revoke(socket);return;}
    if(point.revision>current.lastRevision){
      socket.serializeAttachment({...current,lastRevision:point.revision});
      socket.send(JSON.stringify({type:'update',point}));
    }
  }

  private async broadcast(kind:'run'|'booking',tripId:string) {
    for(const socket of this.ctx.getWebSockets()){
      const saved=socket.deserializeAttachment() as Attachment|undefined;
      if(saved?.selection?.kind===kind&&saved.selection.tripId===tripId){
        try{await this.refresh(socket);}catch{socket.close(1011,'Tracking update failed');}
      }
    }
  }

  async webSocketMessage(socket:WebSocket,message:string|ArrayBuffer) {
    if(typeof message!=='string'||message.length>2048){socket.close(1009,'Invalid message');return;}
    try{
      if(!await this.ensureDatabase()){socket.close(1013,'Database unavailable');return;}
      const raw=JSON.parse(message) as {type?:string;selection?:unknown};
      if(raw.type==='check'){await this.refresh(socket);return;}
      if(raw.type!=='join'){socket.close(1008,'Invalid message');return;}
      const saved=socket.deserializeAttachment() as Attachment|undefined;
      if(!saved){socket.close(1008,'Session missing');return;}
      const joinVersion=saved.joinVersion+1;
      socket.serializeAttachment({...saved,joinVersion,selection:undefined,lastRevision:-1});
      const selection=selectionFrom(raw.selection);
      const auth=await resolveSessionById(saved.sessionId);
      const point=selection&&auth&&await locationForUser(selection.kind,selection.tripId,auth.user,selection.childId);
      const current=socket.deserializeAttachment() as Attachment|undefined;
      if(current?.joinVersion!==joinVersion)return;
      if(!selection||!point){socket.send(JSON.stringify({type:'rejected'}));return;}
      socket.serializeAttachment({...current,selection,lastRevision:point.revision});
      socket.send(JSON.stringify({type:'snapshot',point}));
      await this.refresh(socket);
    }catch{socket.close(1011,'Tracking request failed');}
  }

  async fetch(request: Request): Promise<Response> {
    setReverseGeocoderConfig({url:this.env.REVERSE_GEOCODER_URL,format:this.env.REVERSE_GEOCODER_FORMAT,apiKey:this.env.REVERSE_GEOCODER_API_KEY});
    if(!await this.ensureDatabase())return Response.json({error:{code:'SERVICE_UNAVAILABLE',message:'Database unavailable.'}},{status:503});
    if(new URL(request.url).pathname===livePath)return this.openTracking(request);
    const changes=new Set<string>();
    const off=onTrackingChange((kind,tripId)=>changes.add(`${kind}:${tripId}`));
    let response:Response;
    try{response=await handler.fetch(request,this.env,this.ctx);}finally{off();}
    for(const change of changes){const [kind,tripId]=change.split(':') as ['run'|'booking',string];await this.broadcast(kind,tripId);}
    return response;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) {
      const response = await env.API.getByName('primary-v3').fetch(request);
      if(path===livePath&&request.headers.get('Upgrade')?.toLowerCase()==='websocket')return response;
      const result = new Response(response.body, response);
      result.headers.set('Cache-Control', request.method === 'GET' && path === '/api/public/places'
        ? 'public, max-age=60'
        : 'private, no-store');
      return result;
    }
    if (path.startsWith('/socket.io/')) {
      return Response.json(
        { error: 'This deployment uses the authenticated /api/tracking/live WebSocket for live tracking.' },
        { status: 410, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return env.ASSETS.fetch(request);
  },
};
