import { Router } from 'express';
import mongoose from 'mongoose';
import { EnquiryInputSchema, publicServices, NearbyVillagesResponseSchema, type NearbyVillage, type PublicBusiness, type PublicVehicle } from '@saferide/shared';
import { Business, Enquiry, Vehicle } from './models.js';
import { User } from './auth-models.js';
import { deliver } from './notifications.js';
import { sendEnquiryEmail } from './enquiry-email.js';
import {MapPlace} from './map-places.js';

export const publicRouter = Router();
let reverseOverride:{url?:string;format?:string;apiKey?:string}={};
export function setReverseGeocoderConfig(config:{url?:string;format?:string;apiKey?:string}){reverseOverride=config;}
const windows = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 15 * 60_000;
type AddressDetails={village?:string;locality?:string;district?:string;state?:string;distanceMeters?:number;source?:string};
const reverseCache = new Map<string, { address: string;details:AddressDetails; expiresAt: number }>();
let lastReverseRequestAt = 0;
type PlaceResult={latitude:number;longitude:number;label:string;attribution:string};
const placeCache=new Map<string,{results:PlaceResult[];expiresAt:number}>();
let lastPlaceRequestAt = 0;
const nearbyVillageCache=new Map<string,{villages:NearbyVillage[];dataDate:string|null;expiresAt:number}>();
let lastNearbyVillageRequestAt=0;
function villageDistance(a:{latitude:number;longitude:number},b:{latitude:number;longitude:number}){const radians=Math.PI/180,dl=(a.longitude-b.longitude)*radians,dp=(a.latitude-b.latitude)*radians;const h=Math.sin(dp/2)**2+Math.cos(a.latitude*radians)*Math.cos(b.latitude*radians)*Math.sin(dl/2)**2;return Math.round(12_742_000*Math.atan2(Math.sqrt(h),Math.sqrt(1-h)));}

function dbReady() { return mongoose.connection.readyState === 1; }
function unavailable(res: { status: (code: number) => { json: (body: unknown) => unknown } }) {
  return res.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'This service is temporarily unavailable. Please try again later.' } });
}
function safeImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (/^\/assets\/[a-z0-9/_-]+\.(webp|png|jpe?g)$/i.test(value)) return value;
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; } catch { return null; }
}
function safePhone(value: unknown): string | null { return typeof value === 'string' && /^\+[1-9]\d{7,14}$/.test(value) ? value : null; }
function allowedServices(type: string, services: string[]): string[] {
  const allowed = type === 'GOODS_PICKUP' ? [] : ['school'];
  return services.filter(id => allowed.includes(id));
}
publicRouter.get('/services', (_req, res) => res.json(publicServices.filter(service => service.id === 'school')));
publicRouter.post('/nearby-villages',async(req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  const {latitude,longitude}=req.body??{};
  if(typeof latitude!=='number'||typeof longitude!=='number'||!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)return res.status(400).json({error:{code:'INVALID_LOCATION',message:'A valid GPS point is required.'}});
  const cacheKey=`${latitude.toFixed(3)},${longitude.toFixed(3)}`;
  const cached=nearbyVillageCache.get(cacheKey);
  if(cached&&cached.expiresAt>Date.now()){
    const villages=cached.villages.map(village=>({...village,distanceMeters:villageDistance({latitude,longitude},village)})).filter(village=>village.distanceMeters<=12_000).sort((a,b)=>a.distanceMeters-b.distanceMeters).slice(0,12);
    return res.json(NearbyVillagesResponseSchema.parse({source:'LGD',dataDate:cached.dataDate,villages}));
  }
  if(Date.now()-lastNearbyVillageRequestAt<1200)return res.status(429).json({error:{code:'LOOKUP_BUSY',message:'Nearby village lookup is busy. Try again shortly.'}});
  lastNearbyVillageRequestAt=Date.now();
  try{
    const url=new URL('https://bharatlas.com/api/v1/nearby');
    url.searchParams.set('lat',latitude.toFixed(3));url.searchParams.set('lng',longitude.toFixed(3));url.searchParams.set('layer','lgd_villages');url.searchParams.set('radius_km','12');url.searchParams.set('limit','40');
    const response=await fetch(url,{headers:{Accept:'application/json','User-Agent':'SafeRide/0.1 (consented nearby village lookup)'},signal:AbortSignal.timeout(7000)});
    if(!response.ok)throw new Error('Village source unavailable');
    const body:unknown=await response.json();
    const features=typeof body==='object'&&body&&'features' in body&&Array.isArray(body.features)?body.features:[];
    const unique=new Map<string,NearbyVillage>();let dataDate:string|null=null;
    for(const feature of features.slice(0,40)){
      const p=feature?.properties??{},lat=feature?._lat,lon=feature?._lng;
      const name=typeof p.lgd_name==='string'?p.lgd_name.trim().slice(0,120):'';
      if(!name||p.lgd_status&&p.lgd_status!=='current'||typeof lat!=='number'||typeof lon!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)continue;
      const distanceMeters=villageDistance({latitude,longitude},{latitude:lat,longitude:lon});
      if(distanceMeters>12_000)continue;
      const id=String(p.vil_lgd??`${name}:${lat.toFixed(5)}:${lon.toFixed(5)}`);
      const detail=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim().slice(0,100):null;
      if(!unique.has(id))unique.set(id,{id,name,latitude:lat,longitude:lon,distanceMeters,district:detail(p.dtname_now)||detail(p.dtname),subdistrict:detail(p.sdtname),block:detail(p.block_name),gramPanchayat:detail(p.gp_name),state:detail(p.stname)});
      if(!dataDate&&typeof p.lgd_date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(p.lgd_date))dataDate=p.lgd_date;
    }
    const villages=[...unique.values()].sort((a,b)=>a.distanceMeters-b.distanceMeters||a.name.localeCompare(b.name));
    if(nearbyVillageCache.size>=500)nearbyVillageCache.delete(nearbyVillageCache.keys().next().value!);
    nearbyVillageCache.set(cacheKey,{villages,dataDate,expiresAt:Date.now()+60*60_000});
    return res.json(NearbyVillagesResponseSchema.parse({source:'LGD',dataDate,villages:villages.slice(0,12)}));
  }catch{return res.status(503).json({error:{code:'LOOKUP_UNAVAILABLE',message:'Nearby village source is unavailable. Map labels may still appear.'}});}
});
publicRouter.get('/place-search', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const query = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';
  if (query.length < 3 || query.length > 120) return res.status(400).json({ error: { code: 'INVALID_PLACE', message: 'Enter a village, road, or PIN code.' } });
  const normalized=query.toLocaleLowerCase('en');
  const cacheKey=JSON.stringify([normalized,req.query.scope==='wide']);
  const local:PlaceResult[]=[];
  if(dbReady()){
    const business=await Business.findOne({key:'primary'}).select('_id').lean();
    const tokens=query.split(/[\s,]+/).filter(Boolean);
    if(business && tokens.length){
      const filters=tokens.map(token=>{
        const pattern=new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
        return {$or:['name','hindiName','alternativeNames','district','state','postalCode'].map(field=>({[field]:pattern}))};
      });
      const places=await MapPlace.find({businessId:business._id,verificationStatus:'VERIFIED',$and:filters}).sort({name:1,district:1}).limit(100).lean();
      const exact=(place:typeof places[number])=>Number([place.name,place.hindiName,...place.alternativeNames].some(name=>name?.toLowerCase()===normalized));
      for(const place of places.sort((a,b)=>exact(b)-exact(a)).slice(0,10)){
        local.push({latitude:place.latitude,longitude:place.longitude,label:[place.name,place.hindiName,place.district,place.state,place.postalCode].filter(Boolean).join(', '),attribution:place.source});
      }
    }
  }
  const combine=(external:PlaceResult[])=>req.query.scope==='wide'?[...external,...local]:[...local,...external];
  const cached=placeCache.get(cacheKey);
  if(cached && cached.expiresAt>Date.now())return res.json(combine(cached.results));
  if(!process.env.PLACE_SEARCH_URL && (process.env.NODE_ENV==='production'||local.length))return res.json(local);
  if(Date.now()-lastPlaceRequestAt<1200)return local.length?res.json(local):res.sendStatus(429);
  lastPlaceRequestAt = Date.now();
  try {
    const url = new URL(process.env.PLACE_SEARCH_URL || 'https://photon.komoot.io/api/');
    if (url.protocol !== 'https:') throw new Error('HTTPS required');
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '10');
    const lat=process.env.SERVICE_AREA_LATITUDE,lon=process.env.SERVICE_AREA_LONGITUDE;
    if(req.query.scope!=='wide' && lat?.trim() && lon?.trim() && Math.abs(Number(lat))<=90 && Math.abs(Number(lon))<=180){
      url.searchParams.set('lat',lat);url.searchParams.set('lon',lon);
    }
    const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'SafeRide/0.1 (manual booking map search)' }, signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('Provider unavailable');
    const data: unknown = await response.json();
    const features = typeof data === 'object' && data !== null && 'features' in data && Array.isArray(data.features) ? data.features : [];
    const results:PlaceResult[]=[];
    for(const feature of features.slice(0,10)){
      const coords=feature?.geometry?.coordinates;
      if(!Array.isArray(coords))continue;
      const [longitude,latitude]=coords;
      if(!Number.isFinite(latitude)||!Number.isFinite(longitude)||Math.abs(latitude)>90||Math.abs(longitude)>180)continue;
      const props=feature.properties??{};
      const label=[props.name,props.street,props.district,props.city,props.county,props.state,props.postcode,props.country].filter(value=>typeof value==='string'&&value.trim()).join(', ').slice(0,250);
      if(label)results.push({latitude,longitude,label,attribution:'© OpenStreetMap contributors'});
    }
    if(placeCache.size>=500)placeCache.delete(placeCache.keys().next().value!);
    placeCache.set(cacheKey,{results,expiresAt:Date.now()+86400000});
    return res.json(combine(results));
  } catch { if(local.length)return res.json(local); return res.status(503).json({ error: { code: 'LOOKUP_UNAVAILABLE', message: 'Map search is unavailable. Use the typed address or zoom manually.' } }); }
});
publicRouter.post('/reverse-location', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const latitude = req.body?.latitude, longitude = req.body?.longitude;
  if (typeof latitude !== 'number' || typeof longitude !== 'number' || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: { code: 'INVALID_LOCATION', message: 'Choose a valid point on the map.' } });
  }
  // A configured, contractually suitable provider is required for public traffic.
  const providerUrl=reverseOverride.url||process.env.REVERSE_GEOCODER_URL;
  if (!providerUrl) return res.status(503).json({ error: { code: 'LOOKUP_NOT_CONFIGURED', message: 'Address lookup is not configured. Enter a village or landmark.' } });
  let url: URL;
  try { url = new URL(providerUrl); if (url.protocol !== 'https:') throw new Error('HTTPS required'); }
  catch { return res.status(503).json({ error: { code: 'LOOKUP_UNAVAILABLE', message: 'Address lookup is unavailable. Enter a landmark.' } }); }
  const key = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  const cached = reverseCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return res.json({ address: cached.address,...cached.details });
  if (Date.now() - lastReverseRequestAt < 1100) return res.status(429).json({ error: { code: 'LOOKUP_BUSY', message: 'Address lookup is busy. Enter a landmark or try the pin again.' } });
  lastReverseRequestAt = Date.now();
  try {
    // The configured provider receives only the coordinate explicitly selected by the user.
    url.searchParams.set('lat',latitude.toFixed(5));url.searchParams.set('lon',longitude.toFixed(5));
    const photon=(reverseOverride.format||process.env.REVERSE_GEOCODER_FORMAT)==='photon'||(url.pathname.endsWith('/reverse') && url.hostname.includes('photon'));
    if(photon){url.searchParams.set('limit','1');url.searchParams.set('radius','3');url.searchParams.append('layer','city');url.searchParams.append('layer','locality');}
    else {url.searchParams.set('format','jsonv2');url.searchParams.set('addressdetails','1');url.searchParams.set('zoom','18');}
    const apiKey=reverseOverride.apiKey||process.env.REVERSE_GEOCODER_API_KEY;
    const response = await fetch(url, { headers: { 'User-Agent': 'SafeRide/0.1 (pickup address lookup)', Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) }, signal: AbortSignal.timeout(6000) });
    if (!response.ok) return res.status(503).json({ error: { code: 'LOOKUP_UNAVAILABLE', message: 'Address lookup is unavailable. Enter a landmark.' } });
    const result: unknown = await response.json();
    if(photon){
      const features=typeof result==='object'&&result&&'features' in result&&Array.isArray(result.features)?result.features:[];
      const feature=features[0],props=feature?.properties as Record<string,unknown>|undefined,coords=feature?.geometry?.coordinates;
      const name=typeof props?.name==='string'?props.name.trim().slice(0,120):'';
      if(!name||!Array.isArray(coords)||!Number.isFinite(coords[0])||!Number.isFinite(coords[1]))return res.status(404).json({error:{code:'ADDRESS_NOT_FOUND',message:'No mapped place was found nearby.'}});
      const radians=Math.PI/180,dl=(coords[0]-longitude)*radians,dp=(coords[1]-latitude)*radians;
      const a=Math.sin(dp/2)**2+Math.cos(latitude*radians)*Math.cos(coords[1]*radians)*Math.sin(dl/2)**2;
      const distanceMeters=Math.round(12_742_000*Math.atan2(Math.sqrt(a),Math.sqrt(1-a)));
      if(distanceMeters>3000)return res.status(404).json({error:{code:'ADDRESS_NOT_FOUND',message:'No mapped place was found nearby.'}});
      const part=(key:string)=>typeof props?.[key]==='string'?(props[key] as string).trim().slice(0,120):undefined;
      const village=['village','hamlet'].includes(String(props?.osm_value))?name:undefined;
      const details:AddressDetails={...(village?{village}:{locality:name}),district:part('county'),state:part('state'),distanceMeters,source:'© OpenStreetMap contributors'};
      const address=[name,details.district,details.state].filter(Boolean).join(', ').slice(0,250);
      if(reverseCache.size>=1000)reverseCache.delete(reverseCache.keys().next().value!);
      reverseCache.set(key,{address,details,expiresAt:Date.now()+24*60*60_000});
      return res.json({address,...details});
    }
    const fields=typeof result==='object'&&result && 'address' in result && typeof result.address==='object'&&result.address?result.address as Record<string,unknown>:{};
    const part=(...keys:string[])=>keys.map(key=>fields[key]).find((value):value is string=>typeof value==='string'&&!!value.trim());
    const details={village:part('village','hamlet'),locality:part('neighbourhood','suburb','town','city'),district:part('state_district','county'),state:part('state')};
    const display = typeof result === 'object' && result !== null && 'display_name' in result && typeof result.display_name === 'string' ? result.display_name.trim().slice(0, 250) : '';
    const address=display||Object.values(details).filter(Boolean).join(', ').slice(0,250);
    if (!address) return res.status(404).json({ error: { code: 'ADDRESS_NOT_FOUND', message: 'No mapped address was found. Enter a landmark.' } });
    if (reverseCache.size >= 1000) reverseCache.delete(reverseCache.keys().next().value!);
    reverseCache.set(key, { address,details, expiresAt: Date.now() + 24 * 60 * 60_000 });
    return res.json({ address,...details });
  } catch {
    return res.status(503).json({ error: { code: 'LOOKUP_UNAVAILABLE', message: 'Address lookup is unavailable. Enter a landmark.' } });
  }
});
publicRouter.get('/business', async (_req, res, next) => {
  if (!dbReady()) return unavailable(res);
  try {
    const business = await Business.findOne({ key: 'primary' }).select('name contactName tagline phone email whatsapp serviceArea businessHours logoUrl serviceAreas homepageHeadline homepageDescription').lean();
    if (!business) return res.status(404).json({ error: { code: 'NOT_CONFIGURED', message: 'Business details have not been configured.' } });
    const safe: PublicBusiness = { name: business.name, contactName: business.contactName || null, tagline: business.tagline || null, phone: safePhone(business.phone), email: business.email || null, whatsapp: safePhone(business.whatsapp), serviceArea: business.serviceArea || null, businessHours: business.businessHours || null,logoUrl:safeImageUrl(business.logoUrl),serviceAreas:business.serviceAreas||[],homepageHeadline:business.homepageHeadline||'',homepageDescription:business.homepageDescription||'' };
    return res.json(safe);
  } catch (error) { return next(error); }
});
publicRouter.get('/vehicles', async (_req, res, next) => {
  if (!dbReady()) return unavailable(res);
  try {
    const business = await Business.findOne({ key: 'primary' }).select('_id').lean();
    if (!business) return res.json([]);
    const vehicles = await Vehicle.find({ businessId: business._id, publicVisible: true, active: true, services: 'school', type: { $ne: 'GOODS_PICKUP' } }).select('name type seats imageUrl services legalSuitabilityConfirmed documentExpiry').limit(30).lean();
    const today = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
    const safe: PublicVehicle[] = vehicles.filter(v => v.type !== 'GOODS_PICKUP' || (v.legalSuitabilityConfirmed && (!v.documentExpiry || v.documentExpiry >= today))).map(v => ({ id: String(v._id), name: v.name, type: v.type as PublicVehicle['type'], seats: v.type === 'GOODS_PICKUP' ? null : v.seats ?? null, imageUrl: safeImageUrl(v.imageUrl), services: allowedServices(v.type, v.services) }));
    const rank: Record<PublicVehicle['type'], number> = { PASSENGER_VAN: 0, CAR: 1, GOODS_PICKUP: 2 };
    safe.sort((a,b) => rank[a.type] - rank[b.type] || a.name.localeCompare(b.name));
    return res.json(safe);
  } catch (error) { return next(error); }
});
publicRouter.post('/enquiries', async (req, res, next) => {
  if (!dbReady()) return unavailable(res);
  const now = Date.now();
  const ip = req.ip || 'unknown';
  const bucket = windows.get(ip);
  if (bucket && bucket.resetAt > now && bucket.count >= 10) {
    res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000));
    return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many enquiries. Please try again later.' } });
  }
  windows.set(ip, bucket && bucket.resetAt > now ? { ...bucket, count: bucket.count + 1 } : { count: 1, resetAt: now + WINDOW_MS });
  const parsed = EnquiryInputSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Please check the enquiry fields.', fields: parsed.error.flatten().fieldErrors } });
  if (parsed.data.service !== 'school') return res.status(400).json({ error: { code: 'SCHOOL_ONLY', message: 'Only school transport enquiries are available.' } });
  try {
    const business = await Business.findOne({ key: 'primary' }).select('_id').lean();
    if (!business) return res.status(503).json({ error: { code: 'NOT_CONFIGURED', message: 'Enquiries are not configured yet.' } });
    const phone = parsed.data.phone.replace(/[\s-]/g, '');
    const recent = await Enquiry.countDocuments({ businessId: business._id, phone, createdAt: { $gte: new Date(now - WINDOW_MS) } });
    if (recent >= 3) return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many enquiries from this number. Please try again later.' } });
    const enquiry = await Enquiry.create({ businessId: business._id, name: parsed.data.name, phone, service: parsed.data.service, message: parsed.data.message });
    const owners=await User.find({businessId:business._id,role:'OWNER',status:'ACTIVE'}).select('_id').lean();
    await deliver(business._id,owners.map(o=>o._id),'CONTACT_ENQUIRY','New contact enquiry','Open Notices & Enquiries to review the message.',`enquiry:${enquiry._id}`);
    try {
      await sendEnquiryEmail({ id: String(enquiry._id), name: enquiry.name, phone: enquiry.phone, service: enquiry.service, message: enquiry.message });
    } catch {
      console.error('Enquiry email delivery failed; the enquiry remains saved for owner review.');
    }
    return res.status(201).json({ id: String(enquiry._id), status: 'RECEIVED', message: 'Your enquiry has been received. The operator will review it when available.' });
  } catch (error) { return next(error); }
});

