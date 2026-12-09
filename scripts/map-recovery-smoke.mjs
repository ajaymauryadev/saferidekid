/* global console */
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  let failedOnce=false,tiles=0;
  await page.route('https://tiles.openfreemap.org/planet',route=>{
    if(!failedOnce){failedOnce=true;return route.fulfill({status:503,body:'Source temporarily unavailable'});}
    return route.continue();
  });
  page.on('response',response=>{if(response.url().endsWith('.pbf')&&response.status()===200)tiles++;});
  await page.goto('http://127.0.0.1:5173/urgent');
  await page.locator('.urgent-form').waitFor();
  await page.locator('.urgent-form button').filter({hasText:/map|नक्शे/}).first().click();
  await page.locator('.sr-map-error').waitFor({timeout:15000});
  await page.locator('.sr-map-error button').click();
  await page.locator('[data-map-ready="true"]').waitFor({timeout:40000});
  assert(failedOnce,'source failure was not injected');
  assert(tiles>0,'vector tiles did not recover');
  assert.equal(await page.locator('.sr-map-error').count(),0);
  console.log(JSON.stringify({initialSourceFailure:true,successfulVectorTiles:tiles,recovered:true}));
}finally{await browser.close();}
