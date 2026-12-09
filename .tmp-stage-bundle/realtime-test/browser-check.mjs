import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import mongoose from '../../apps/api/node_modules/mongoose/index.js';
import {chromium} from 'playwright';

const fixture=JSON.parse(readFileSync(new URL('./fixture.json',import.meta.url),'utf8'));
const uri=readFileSync(new URL('./.dev.vars',import.meta.url),'utf8').match(/^MONGODB_URI=(.*)$/m)[1];
const origin='http://127.0.0.1:8788';
const connection=await mongoose.createConnection(uri).asPromise();
const parentHash=createHash('sha256').update(fixture.tokens.parent.cookie).digest('hex');
await connection.db.collection('sessions').updateOne({tokenHash:parentHash},{$set:{revokedAt:null}});
await connection.close();
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
  const context=await browser.newContext();
  await context.addCookies([{name:'sr_session',value:fixture.tokens.parent.cookie,domain:'127.0.0.1',path:'/',httpOnly:true,sameSite:'Lax'}]);
  const page=await context.newPage(),frames=[],errors=[],api=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('response',response=>{if(response.url().includes('/api/'))api.push([new URL(response.url()).pathname,response.status()]);});
  page.on('websocket',socket=>{if(socket.url().includes('/api/tracking/live')){socket.on('framesent',frame=>frames.push(['sent',String(frame.payload).slice(0,80)]));socket.on('framereceived',frame=>frames.push(['received',String(frame.payload).slice(0,120)]));}});
  await page.goto(`${origin}/app/school/track?child=${fixture.childId}`,{waitUntil:'domcontentloaded'});
  const until=Date.now()+20_000;
  while(Date.now()<until&&!frames.some(([direction,payload])=>direction==='received'&&payload.includes('snapshot')))await page.waitForTimeout(100);
  assert(frames.some(([direction,payload])=>direction==='sent'&&payload.includes('join')),'Browser did not join tracking');
  assert(frames.some(([direction,payload])=>direction==='received'&&payload.includes('snapshot')),'Browser did not receive snapshot');
  const headers={Origin:origin,Cookie:`sr_session=${fixture.tokens.driver.cookie}`,'x-csrf-token':fixture.tokens.driver.csrf,'Content-Type':'application/json'};
  const started=await fetch(origin+'/api/tracking/sharing',{method:'POST',headers,body:JSON.stringify({kind:'run',tripId:fixture.tripId,enabled:true,idempotencyKey:randomUUID()}),signal:AbortSignal.timeout(15000)});
  assert.equal(started.status,200,await started.clone().text());
  const sessionId=(await started.json()).sessionId;
  const response=await fetch(origin+'/api/tracking/point',{method:'POST',headers,body:JSON.stringify({kind:'run',tripId:fixture.tripId,sessionId,requestId:randomUUID(),latitude:28.38074,longitude:80.76499,accuracy:16,observedAt:new Date().toISOString()}),signal:AbortSignal.timeout(15000)});
  assert.equal(response.status,200,await response.text());
  const updateUntil=Date.now()+10_000;
  while(Date.now()<updateUntil&&!frames.some(([direction,payload])=>direction==='received'&&payload.includes('update')))await page.waitForTimeout(100);
  assert(frames.some(([direction,payload])=>direction==='received'&&payload.includes('update')),'Browser did not receive live update');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({frontendWebSocketJoined:true,frontendReceivedSnapshot:true,frontendReceivedDriverUpdate:true,api:api.slice(0,8),pageErrors:errors}));
}finally{await browser.close();}
