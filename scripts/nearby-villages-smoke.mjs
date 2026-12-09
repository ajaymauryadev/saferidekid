import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const browser=await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']});
try{
  const cases=[
    {area:'Nighasan',latitude:28.235056,longitude:80.8597376,expected:'Lodhauri'},
    {area:'Dhakherwa Khalsa area',latitude:28.25,longitude:80.92,expected:'Dhakerwakhalsa'},
    {area:'Dhakherwa Nankar area',latitude:28.2403664,longitude:81.0300869,expected:'Paduwa'},
  ];
  const seen=[];
  for(const area of cases){
    const context=await browser.newContext({viewport:{width:390,height:844},permissions:['geolocation'],geolocation:{latitude:area.latitude,longitude:area.longitude,accuracy:25}});
    const page=await context.newPage();
    const pageErrors=[];page.on('pageerror',error=>pageErrors.push(String(error)));
    await page.route('**/api/public/reverse-location',route=>route.fulfill({status:503,contentType:'application/json',body:'{"error":{"code":"LOOKUP_UNAVAILABLE"}}'}));
    await page.goto(`${process.argv[2]||process.env.SMOKE_BASE_URL||'http://127.0.0.1:5173'}/urgent`,{waitUntil:'domcontentloaded'});
    try{await page.locator('.urgent-form').waitFor({timeout:30000});}catch(error){console.error(JSON.stringify({area:area.area,url:page.url(),pageErrors,body:(await page.locator('body').innerText()).slice(0,1000)}));throw error;}
    await page.locator('.urgent-location').click();
    try{await page.locator('[data-map-ready="true"]').waitFor({timeout:40000});}
    catch(error){console.error(JSON.stringify({area:area.area,mapError:await page.locator('.sr-map-error').allTextContents(),mapCount:await page.locator('.sr-map').count(),body:(await page.locator('body').innerText()).slice(-500)}));throw error;}
    await page.locator('.sr-village-list button').first().waitFor({timeout:30000});
    if(process.argv[3]==='1'||process.env.SMOKE_EXPECT_LGD==='1')await page.locator('[data-village-source="LGD"]').waitFor({timeout:30000});
    const villages=await page.locator('.sr-village-list button').allTextContents();
    console.log(JSON.stringify({area:area.area,villages}));
    assert(villages.length>0,`No mapped places near ${area.area}`);
    if(process.argv[3]==='1'||process.env.SMOKE_EXPECT_LGD==='1')assert(villages.some(name=>name.includes(area.expected)),`${area.expected} missing near ${area.area}`);
    seen.push({area:area.area,villages});
    await context.close();
  }
  assert.notDeepEqual(seen[0].villages,seen[2].villages,'GPS movement did not change nearby villages');
  console.log(JSON.stringify(seen));
}finally{await browser.close();}
