import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import WebSocket from 'ws';
import mongoose from '../../apps/api/node_modules/mongoose/index.js';

const fixture=JSON.parse(readFileSync(new URL('./fixture.json',import.meta.url),'utf8'));
const uri=readFileSync(new URL('./.dev.vars',import.meta.url),'utf8').match(/^MONGODB_URI=(.*)$/m)[1];
const origin='http://127.0.0.1:8788';
function open(cookie){return new Promise((resolve,reject)=>{const ws=new WebSocket(origin.replace('http:','ws:')+'/api/tracking/live',{headers:{Origin:origin,Cookie:`sr_session=${cookie}`},handshakeTimeout:15000});ws.once('open',()=>resolve(ws));ws.once('error',reject);ws.once('unexpected-response',(_request,response)=>reject(new Error(`WebSocket rejected: ${response.statusCode}`)));});}
function inbox(ws){const messages=[];ws.on('message',value=>{try{messages.push(JSON.parse(String(value)));}catch{}});return {messages,async wait(type,predicate=()=>true){const until=Date.now()+12000;while(Date.now()<until){const found=messages.find(value=>value.type===type&&predicate(value));if(found)return found;await new Promise(resolve=>setTimeout(resolve,40));}throw new Error(`Timed out waiting for ${type}; saw ${messages.map(value=>value.type).join(',')}`);}};}
async function post(path,cookie,csrf,body){const response=await fetch(origin+path,{method:'POST',headers:{Origin:origin,Cookie:`sr_session=${cookie}`,'x-csrf-token':csrf,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});const data=await response.json();assert.equal(response.status,200,JSON.stringify(data));return data;}
const parent=await open(fixture.tokens.parent.cookie),stranger=await open(fixture.tokens.stranger.cookie);
const parentInbox=inbox(parent),strangerInbox=inbox(stranger);
const selection={kind:'run',tripId:fixture.tripId,childId:fixture.childId};
try{
 stranger.send(JSON.stringify({type:'join',selection}));
 assert.equal((await strangerInbox.wait('rejected')).type,'rejected');
 parent.send(JSON.stringify({type:'join',selection}));
 const snapshot=await parentInbox.wait('snapshot');
 assert.equal(snapshot.point.state,'NO_LOCATION');
 const sharing=await post('/api/tracking/sharing',fixture.tokens.driver.cookie,fixture.tokens.driver.csrf,{kind:'run',tripId:fixture.tripId,enabled:true,idempotencyKey:randomUUID()});
 const point=await post('/api/tracking/point',fixture.tokens.driver.cookie,fixture.tokens.driver.csrf,{kind:'run',tripId:fixture.tripId,sessionId:sharing.sessionId,requestId:randomUUID(),latitude:28.38073,longitude:80.76498,accuracy:18,observedAt:new Date().toISOString()});
 const update=await parentInbox.wait('update',value=>value.point?.latitude===28.38073);
 assert.equal(update.point.revision,point.revision);
 assert.equal(strangerInbox.messages.some(value=>value.type==='update'),false);
 const connection=await mongoose.createConnection(uri).asPromise();
 try{await connection.db.collection('sessions').updateOne({tokenHash:createHash('sha256').update(fixture.tokens.parent.cookie).digest('hex')},{$set:{revokedAt:new Date()}});}finally{await connection.close();}
 parent.send(JSON.stringify({type:'check'}));
 await parentInbox.wait('revoked');
 console.log(JSON.stringify({authorizedSnapshot:true,driverToParentUpdate:true,unrelatedViewerDenied:true,revocationEnforced:true,revision:update.point.revision}));
}finally{parent.close();stranger.close();}
