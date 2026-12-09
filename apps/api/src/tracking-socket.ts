import type {Server as HttpServer} from 'node:http';
import mongoose from 'mongoose';
import {Server} from 'socket.io';
import {resolveSession,isAllowedWebOrigin} from './auth.js';
import {locationForUser} from './tracking.js';
import {onTrackingChange} from './tracking-events.js';

type Kind='run'|'booking';
type Selection={kind:Kind;tripId:string;childId?:string};
const room=(value:Selection)=>`trip:${value.kind}:${value.tripId}`;
async function signedIn(cookie:string|undefined){
  if(mongoose.connection.readyState!==1)return null;
  const token=cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith('sr_session='))?.slice('sr_session='.length);
  return (await resolveSession(token))?.user;
}
export function attachTrackingSocket(server:HttpServer,webOrigin:string){
  const io=new Server(server,{path:'/socket.io',cors:{origin:webOrigin,credentials:true},allowRequest:(req,done)=>{
    // Same-origin browser polling GETs can omit Origin. WebSocket upgrades still require it.
    const sameOriginPoll = req.headers.origin===undefined && req.method==='GET'
      && req.headers['sec-fetch-site']==='same-origin'
      && new URL(req.url??'/', 'http://localhost').searchParams.get('transport')==='polling';
    done(null,sameOriginPoll||isAllowedWebOrigin(req.headers.origin,webOrigin));
  }});
  io.use(async(socket,next)=>{try{if(!await signedIn(socket.handshake.headers.cookie))return next(new Error('Unauthenticated'));next();}catch{return next(new Error('Unauthenticated'));}});
  io.on('connection',socket=>{
    socket.on('tracking:join',async(raw:unknown,reply:unknown)=>{
      if(typeof reply!=='function')return;
      const value=raw as Partial<Selection>|null;
      const joinVersion=(socket.data.joinVersion??0)+1;
      socket.data.joinVersion=joinVersion;
      socket.data.trackingEventVersion=(socket.data.trackingEventVersion??0)+1;
      socket.data.selection=undefined;
      try{
        for(const joined of socket.rooms)if(joined.startsWith('trip:'))await socket.leave(joined);
        if(!value||(value.kind!=='run'&&value.kind!=='booking')||typeof value.tripId!=='string'||!mongoose.isValidObjectId(value.tripId)||
          value.childId!==undefined&&(typeof value.childId!=='string'||!mongoose.isValidObjectId(value.childId)))return reply({ok:false});
        const selection:Selection={kind:value.kind,tripId:value.tripId,childId:value.childId};
        const user=await signedIn(socket.handshake.headers.cookie);
        const point=user&&await locationForUser(selection.kind,selection.tripId,user,selection.childId);
        if(joinVersion!==socket.data.joinVersion)return;
        if(!point||!socket.connected)return reply({ok:false});
        socket.data.selection=selection;
        socket.data.lastTrackingRevision=point.revision;
        await socket.join(room(selection));
        if(joinVersion!==socket.data.joinVersion){await socket.leave(room(selection));return;}
        if(socket.connected){
          reply({ok:true,point});
          // Close the gap between the authorized snapshot and room membership.
          const eventVersion=++socket.data.trackingEventVersion;
          void (async()=>{
            const latestUser=await signedIn(socket.handshake.headers.cookie);
            const latest=latestUser&&await locationForUser(selection.kind,selection.tripId,latestUser,selection.childId);
            if(eventVersion!==socket.data.trackingEventVersion||socket.data.selection!==selection||!socket.rooms.has(room(selection)))return;
            if(!latest){socket.data.joinVersion++;socket.data.selection=undefined;await socket.leave(room(selection));socket.emit('tracking:revoked');return;}
            if(latest.revision>socket.data.lastTrackingRevision){socket.data.lastTrackingRevision=latest.revision;socket.emit('tracking:update',latest);}
          })().catch(()=>socket.disconnect(true));
        }
      }catch{if(joinVersion===socket.data.joinVersion)reply({ok:false});}
    });
  });
  const off=onTrackingChange((kind,tripId)=>{
    const target=room({kind,tripId});
    for(const id of io.sockets.adapter.rooms.get(target)??[]){
      const socket=io.sockets.sockets.get(id);
      const selection=socket?.data.selection as Selection|undefined;
      if(!socket||!selection||room(selection)!==target)continue;
      const eventVersion=(socket.data.trackingEventVersion??0)+1;
      socket.data.trackingEventVersion=eventVersion;
      void (async()=>{
        const user=await signedIn(socket.handshake.headers.cookie);
        const point=user&&await locationForUser(kind,tripId,user,selection.childId);
        if(eventVersion!==socket.data.trackingEventVersion||socket.data.selection!==selection||!socket.rooms.has(target))return;
        if(!point){socket.data.joinVersion=(socket.data.joinVersion??0)+1;socket.data.selection=undefined;await socket.leave(target);socket.emit('tracking:revoked');return;}
        if(point.revision<=(socket.data.lastTrackingRevision??-1))return;
        socket.data.lastTrackingRevision=point.revision;
        socket.emit('tracking:update',point);
      })().catch(()=>socket.disconnect(true));
    }
  });
  return async()=>{off();await new Promise<void>(resolve=>io.close(()=>resolve()));};
}
