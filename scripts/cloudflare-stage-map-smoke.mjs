/* global fetch, console, process */
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const deployment=process.argv[2]==='preview'?'preview':'cloudflare-stage';
const origin=`https://saferidekids-${deployment}.ajaykmaurya-dev.workers.dev`;
const screenshotPrefix=deployment==='preview'?'cloudflare-preview':'cloudflare-stage';
const expected=['Lakhimpur','Nighasan','Palia Kalan','Singahi','Tikunia'];
const placesResponse=await fetch(`${origin}/api/public/places`);
assert.equal(placesResponse.status,200);
const places=await placesResponse.json();
assert.deepEqual(places.map(place=>place.name),expected);
for(const name of expected){
  const response=await fetch(`${origin}/api/public/place-search?q=${encodeURIComponent(name)}`);
  assert.equal(response.status,200,`Search failed for ${name}`);
  const results=await response.json();
  assert(results.some(result=>result.label.startsWith(name)),`Verified place missing from search: ${name}`);
}

const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
  const errors=[],warnings=[],failures=[],tiles=[],resources=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(['warning','error'].includes(message.type()))warnings.push(message.text());});
  page.on('requestfailed',request=>failures.push({url:request.url(),reason:request.failure()?.errorText}));
  page.on('response',response=>{if(response.url().includes('openfreemap')||response.url().includes('shared-map'))resources.push({url:response.url(),status:response.status(),at:Date.now()});if(response.url().endsWith('.pbf')&&response.status()===200)tiles.push(response.url());});
  const navigationAt=Date.now();
  const documentResponse=await page.goto(`${origin}/urgent`,{waitUntil:'domcontentloaded'});
  await page.locator('.urgent-form').waitFor();
  const formReadyMs=Date.now()-navigationAt;
  assert.equal(documentResponse.status(),200);
  const mapRequestedAt=Date.now();
  const firstTile=page.waitForResponse(response=>response.url().endsWith('.pbf')&&response.status()===200,{timeout:25000});
  const placesReady=page.locator('.sr-map-places button').first().waitFor({timeout:25000});
  await page.locator('.urgent-form button').filter({hasText:/map|नक्शे/}).first().click();
  await page.locator('.sr-map canvas').waitFor({timeout:20000});
  await placesReady;
  const placesVisibleMs=Date.now()-mapRequestedAt;
  await firstTile;
  await page.locator('[data-map-ready="true"]').waitFor({timeout:40000});
  const mapReadyMs=Date.now()-mapRequestedAt;
  const firstTileMs=resources.find(resource=>resource.url.endsWith('.pbf'))?.at-mapRequestedAt;
  assert(tiles.length>0,'No vector tile returned 200');
  assert.equal(await page.locator('.sr-map-error').count(),0,'Map reports a rendering error');
  assert.deepEqual(await page.locator('.sr-map-places button').allTextContents(),expected);
  await page.locator('.sr-map').screenshot({path:`docs/${screenshotPrefix}-map-zoom9.png`});
  await page.locator('.sr-map-places button').filter({hasText:'Singahi'}).click();
  await page.waitForTimeout(2000);
  await page.locator('.sr-map').screenshot({path:`docs/${screenshotPrefix}-map-zoom12.png`});
  const box=await page.locator('.sr-map').boundingBox();
  assert(box);
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
  await page.getByText('नक्शे का पिन चुना गया').waitFor({timeout:5000});
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({origin,verifiedPlaces:expected,formReadyMs,placesVisibleMs,firstTileMs,mapReadyMs,successfulVectorTiles:tiles.length,manualPinSelected:true,pageErrors:errors,warnings,failures,resources:resources.map(item=>({...item,at:item.at-mapRequestedAt}))}));
}finally{await browser.close();}
