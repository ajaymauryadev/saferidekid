import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'vite';

const server=await createServer({root:'apps/web',configFile:'apps/web/vite.config.ts',server:{host:'127.0.0.1',port:0}});
await server.listen();
const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']});
try {
  const origin=server.resolvedUrls.local[0];
  const context=await browser.newContext({permissions:['geolocation'],viewport:{width:390,height:844}});
  const page=await context.newPage();
  await page.route('**/api/**',route=>route.fulfill({json:[]}));
  await page.goto(origin);
  // Exercise the browser/OS provider without injected coordinates. Log status only.
  const native=await page.evaluate(()=>new Promise(resolve=>{
    const id=navigator.geolocation.watchPosition(p=>{navigator.geolocation.clearWatch(id);resolve({fix:Number.isFinite(p.coords.accuracy),fresh:Date.now()-p.timestamp<15000});},
      e=>{navigator.geolocation.clearWatch(id);resolve({providerError:e.code});},{enableHighAccuracy:true,maximumAge:0,timeout:8000});
  }));
  console.log('Unmocked browser geolocation',native);
  assert(native.fix&&native.fresh||[1,2,3].includes(native.providerError));

  await context.setGeolocation({latitude:27,longitude:81,accuracy:70});
  let release,started;
  const gate=new Promise(r=>{release=r;});
  const pending=new Promise(r=>{started=r;});
  await page.route('**/place-search?**',async route=>{started();await gate;await route.fulfill({json:[{latitude:20,longitude:70,label:'Delayed village',attribution:'test'}]}).catch(()=>{});});
  await page.route('**/reverse-location',route=>route.fulfill({status:503}));
  let blocked=true,styleAttempts=0;
  await page.route('**/styles/liberty',route=>(styleAttempts++,blocked)?route.abort():route.fulfill({json:{version:8,sources:{},layers:[{id:'background',type:'background',paint:{'background-color':'#eee'}}]}}));
  const picker=page.locator('.booking-location').first();
  await picker.locator('input').fill('Village school');
  await picker.getByRole('button',{name:/Find typed place|लिखी जगह खोजें/}).click();
  await pending;
  await picker.getByRole('button',{name:/Use my location|मेरी लोकेशन लें/}).click();
  release();
  await picker.getByText(/village name was unavailable|गाँव का नाम नहीं मिला/).waitFor();
  assert.equal(await picker.getByText(/Delayed village/).count(),0);
  await picker.getByRole('button',{name:/Retry map/}).waitFor();
  blocked=false;
  await picker.getByRole('button',{name:/Retry map/}).click();
  await page.waitForFunction(()=>document.querySelector('.maplibregl-canvas')&&!document.querySelector('.sr-map-error'));
  await picker.locator('.maplibregl-canvas').click({position:{x:50,y:90}});
  await picker.getByRole('button',{name:/^Confirm pickup$|यह पिकअप पक्का करें/}).click();
  await picker.getByText(/^(Confirmed|पुष्टि हो गई)$/).waitFor();
  assert(styleAttempts>=2);
  console.log('Verified delayed search, reverse failure, map retry and manual confirmation.');
} finally {
  await browser.close();
  await server.close();
}
