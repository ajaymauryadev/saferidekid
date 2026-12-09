import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
try{
  const context=await browser.newContext({viewport:{width:390,height:844},permissions:['geolocation'],geolocation:{latitude:28.235056,longitude:80.8597376,accuracy:25}});
  const page=await context.newPage();
  if(!process.env.SMOKE_LIVE_REVERSE)await page.route('**/api/public/reverse-location',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({address:'Nighasan, Uttar Pradesh',locality:'Nighasan',distanceMeters:0,source:'© OpenStreetMap contributors'})}));
  await page.goto(`${process.env.SMOKE_BASE_URL||'http://127.0.0.1:5173'}/urgent`,{waitUntil:'domcontentloaded'});
  await page.locator('.urgent-form').waitFor();
  await page.locator('.urgent-location').click();
  try{await page.getByText(/Nearby mapped place: Nighasan|GPS के पास नक्शे पर दर्ज जगह: Nighasan/).waitFor({timeout:30000});}
  catch(error){console.error((await page.locator('body').innerText()).slice(-1600));throw error;}
  await page.locator('[data-map-ready="true"]').waitFor({timeout:40000});
  assert.equal(await page.locator('.sr-map-places').count(),0,'database place buttons appeared on the live map');
  assert.equal(await page.locator('.sr-map-error').count(),0,'map reported an error');
  console.log(JSON.stringify({gpsSuggestionVisible:true,databasePlaceButtons:0,mapReady:true,tileNearbyLabel:await page.locator('.sr-map-nearby').allTextContents()}));
}finally{await browser.close();}
