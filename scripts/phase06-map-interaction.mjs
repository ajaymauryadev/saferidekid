import {chromium} from 'playwright';
import {spawn} from 'node:child_process';
import {writeFile,unlink} from 'node:fs/promises';
const port=5188,server=spawn(process.execPath,['../../node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port)],{cwd:'apps/web',stdio:'ignore'});
let browser;
const html="<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"></head><body><div id=\"root\"></div><script type=\"module\" src=\"/tracking-map-harness.tsx\"></script></body></html>\r\n",tsx="import {useState} from 'react';\nimport {createRoot} from 'react-dom/client';\nimport SharedMap from './src/shared-map';\nimport './src/shared-map.css';\nfunction Harness(){\n const [point,setPoint]=useState({latitude:26.5,longitude:80.3});\n const [follow,setFollow]=useState(true);\n const [center,setCenter]=useState(point);\n (window as any).trackingHarness={setPoint,setFollow,point,follow,center};\n return <main style={{width:600,height:400}}><button id=\"toggle-follow\" onClick={()=>setFollow(value=>!value)}>Toggle follow</button><SharedMap point={point} accuracy={80} vehicle follow={follow} onExplore={()=>setFollow(false)} onRecenter={()=>setFollow(true)} onCenter={setCenter}/><output id=\"harness-state\">{JSON.stringify({point,follow,center})}</output></main>;\n}\ncreateRoot(document.getElementById('root')!).render(<Harness/>);\r\n";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitForServer(){for(let i=0;i<80;i++){try{if((await fetch(`http://127.0.0.1:${port}/tracking-map-harness.html`)).ok)return;}catch{}await sleep(200);}throw Error('Vite did not start');}
try{
 await Promise.all([writeFile('apps/web/tracking-map-harness.html',html),writeFile('apps/web/tracking-map-harness.tsx',tsx)]);
 await waitForServer();browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
 const page=await browser.newPage({viewport:{width:800,height:700}});
 await page.route('https://tiles.openfreemap.org/styles/liberty',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({version:8,sources:{},layers:[]})}));
 await page.route('**/api/public/places',route=>route.fulfill({status:200,contentType:'application/json',body:'[]'}));
 await page.goto(`http://127.0.0.1:${port}/tracking-map-harness.html`);
 await page.locator('.sr-map-marker-vehicle').waitFor();
 const state=()=>page.locator('#harness-state').textContent().then(JSON.parse);
 const close=(a,b)=>Math.abs(a-b)<0.0002;
 await page.evaluate(()=>window.trackingHarness.setPoint({latitude:26.6,longitude:80.4}));
 await page.waitForFunction(()=>Math.abs(JSON.parse(document.querySelector('#harness-state').textContent).center.latitude-26.6)<0.0002);
 let s=await state();if(!s.follow||!close(s.center.longitude,80.4))throw Error('Successive position did not follow');
 await page.locator('#toggle-follow').click();await page.evaluate(()=>window.trackingHarness.setPoint({latitude:26.61,longitude:80.41}));await sleep(200);s=await state();if(s.follow||!close(s.center.latitude,26.6))throw Error('Follow toggle did not retain center');
 await page.locator('#toggle-follow').click();await page.waitForFunction(()=>Math.abs(JSON.parse(document.querySelector('#harness-state').textContent).center.latitude-26.61)<0.0002);
 const map=page.locator('.sr-map');const box=await map.boundingBox();
 await page.mouse.move(box.x+250,box.y+160);await page.mouse.down();await page.mouse.move(box.x+360,box.y+210,{steps:10});await page.mouse.up();
 await page.waitForFunction(()=>Math.abs(JSON.parse(document.querySelector('#harness-state').textContent).center.longitude-80.41)>0.001);
 await sleep(300);
 s=await state();if(s.follow)throw Error('Manual pan did not pause follow');const pan=s.center;
 await page.evaluate(()=>window.trackingHarness.setPoint({latitude:26.7,longitude:80.5}));await sleep(500);s=await state();if(!close(s.center.latitude,pan.latitude)||!close(s.center.longitude,pan.longitude))throw Error(`Position update changed manually panned center: ${JSON.stringify({pan,current:s.center,follow:s.follow})}`);
 await page.getByRole('button',{name:'Vehicle',exact:true}).click();await sleep(200);s=await state();if(!s.follow||!close(s.center.latitude,26.7)||!close(s.center.longitude,80.5))throw Error('Recenter did not restore follow');
 await page.evaluate(()=>window.trackingHarness.setPoint({latitude:26.8,longitude:80.6}));await page.waitForFunction(()=>Math.abs(JSON.parse(document.querySelector('#harness-state').textContent).center.latitude-26.8)<0.0002);
 await page.mouse.move(box.x+200,box.y+130);await page.mouse.wheel(0,-350);await page.waitForFunction(()=>!JSON.parse(document.querySelector('#harness-state').textContent).follow);
 await page.getByRole('button',{name:'Vehicle',exact:true}).click();await page.waitForFunction(()=>JSON.parse(document.querySelector('#harness-state').textContent).follow);
 console.log('PASS: successive positions, follow toggle, manual pan and zoom, retained center, recenter, resumed follow');
 await page.close();
}finally{await browser?.close();server.kill();await Promise.all([unlink('apps/web/tracking-map-harness.html'),unlink('apps/web/tracking-map-harness.tsx')]);}
