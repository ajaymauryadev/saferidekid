import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from './app.js';
import { Business, Enquiry, Vehicle, findOwnerEnquiries } from './models.js';
import {MapPlace} from './map-places.js';

const app = createApp('http://localhost:5173');
let mongo: MongoMemoryServer;
let businessId: mongoose.Types.ObjectId;
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const business = await Business.create({ key: 'primary', name: 'SafeRide', phone: '+919876543210', serviceArea: 'Test district', privateBankAccount: 'never public' });
  businessId = business._id;
});
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

describe('public data and enquiries', () => {
  it('fetches nearby LGD villages for the requested GPS point without seeded place records',async()=>{
    const oldFetch=globalThis.fetch;
    const provider=vi.fn().mockResolvedValue({ok:true,json:async()=>({features:[
      {properties:{vil_lgd:135024,lgd_name:'Nighasan',lgd_status:'current',lgd_date:'2026-12-06',dtname_now:'Kheri',sdtname:'Nighasan',block_name:'NIGHASAN',gp_name:'NIGHASAN',stname:'UTTAR PRADESH'},_lat:28.23506,_lng:80.85974},
      {properties:{vil_lgd:135037,lgd_name:'Lodhauri',lgd_status:'current'},_lat:28.24187,_lng:80.855},
      {properties:{vil_lgd:135099,lgd_name:'',lgd_status:'current'},_lat:28.24,_lng:80.86},
      {properties:{vil_lgd:135100,lgd_name:'Retired village',lgd_status:'retired'},_lat:28.24,_lng:80.86},
      {properties:{vil_lgd:135101,lgd_name:'Far village',lgd_status:'current'},_lat:29,_lng:81}
    ]})});
    globalThis.fetch=provider as typeof fetch;
    try{
      expect((await request(app).post('/api/public/nearby-villages').send({latitude:99,longitude:80})).status).toBe(400);
      const first=await request(app).post('/api/public/nearby-villages').send({latitude:28.235056,longitude:80.8597376});
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({source:'LGD',dataDate:'2026-12-06',villages:[{id:'135024',name:'Nighasan'},{id:'135037',name:'Lodhauri'}]});
      expect(first.body.villages[0]).toMatchObject({district:'Kheri',subdistrict:'Nighasan',block:'NIGHASAN',gramPanchayat:'NIGHASAN',state:'UTTAR PRADESH'});
      expect(first.body.villages).toHaveLength(2);
      const url=new URL(provider.mock.calls[0][0]);
      expect(url.searchParams.get('layer')).toBe('lgd_villages');
      expect(url.searchParams.get('lat')).toBe('28.235');
      expect(url.searchParams.get('lng')).toBe('80.860');
      const cached=await request(app).post('/api/public/nearby-villages').send({latitude:28.235056,longitude:80.8597376});
      expect(cached.status).toBe(200);expect(provider).toHaveBeenCalledTimes(1);
    }finally{globalThis.fetch=oldFetch;}
  });
  it('shows only verified business places and uses them in search', async()=>{
    const verified=await MapPlace.create({businessId,name:'Test Village',district:'Lakhimpur Kheri',state:'Uttar Pradesh',latitude:28.25,longitude:80.85,category:'VILLAGE',source:'Field survey record',verificationStatus:'VERIFIED',verifiedAt:new Date()});
    const duplicate=await MapPlace.create({...verified.toObject(),_id:new mongoose.Types.ObjectId(),district:"Sitapur",latitude:27.5});
    const pending=await MapPlace.create({businessId,name:'Pending Village',district:'Lakhimpur Kheri',state:'Uttar Pradesh',latitude:28.26,longitude:80.86,category:'VILLAGE',source:'Unreviewed note',verificationStatus:'PENDING'});
    try{const list=await request(app).get('/api/public/places');expect(list.status).toBe(200);expect(list.body.map((x:{name:string})=>x.name)).toContain('Test Village');expect(list.body.map((x:{name:string})=>x.name)).not.toContain('Pending Village');const search=await request(app).get('/api/public/place-search?q=Test%20Village');expect(search.body).toHaveLength(2);expect(search.body[1].label).toContain('Sitapur');expect(search.body[0].latitude).toBe(28.25);expect(search.body[0].longitude).toBe(80.85);const protectedList=await request(app).get('/api/owner/maps/places');expect(protectedList.status).toBe(401);}finally{await MapPlace.deleteMany({_id:{$in:[verified._id,pending._id,duplicate._id]}});}
  });
  it('finds a browsing center without confirming a pickup point', async () => {
    const oldFetch=globalThis.fetch;
    const provider=vi.fn().mockResolvedValue({ok:true,json:async()=>({features:[{geometry:{coordinates:[80.9462,26.8467]},properties:{name:'Lucknow',state:'Uttar Pradesh',country:'India'}}]})});
    globalThis.fetch=provider as typeof fetch;
    try {
      expect((await request(app).get('/api/public/place-search?q=ab')).status).toBe(400);
      const found=await request(app).get('/api/public/place-search?q=Lucknow');
      expect(found.status).toBe(200);
      expect(found.body).toEqual([{latitude:26.8467,longitude:80.9462,label:'Lucknow, Uttar Pradesh, India',attribution:'© OpenStreetMap contributors'}]);
      expect(found.body).not.toHaveProperty('confirmed');
      const url=new URL(provider.mock.calls[0][0]);
      expect(url.searchParams.get('q')).toBe('Lucknow');
      expect((await request(app).get('/api/public/place-search?q=Lucknow')).body).toEqual(found.body);
      expect(provider).toHaveBeenCalledTimes(1);
    } finally {globalThis.fetch=oldFetch;}
  });
  it('never guesses an address when reverse geocoding is unconfigured', async () => {
    const previous = process.env.REVERSE_GEOCODER_URL;
    delete process.env.REVERSE_GEOCODER_URL;
    try {
      const invalid = await request(app).post('/api/public/reverse-location').send({ latitude: 99, longitude: 80 });
      expect(invalid.status).toBe(400);
      const unavailable = await request(app).post('/api/public/reverse-location').send({ latitude: 28.5, longitude: 80.7 });
      expect(unavailable.status).toBe(503);
      expect(unavailable.body.error.code).toBe('LOOKUP_NOT_CONFIGURED');
      expect(unavailable.body).not.toHaveProperty('address');
    } finally { if (previous) process.env.REVERSE_GEOCODER_URL = previous; }
  });
  it('uses configured reverse coordinates, parses only an address suggestion, caches it, and falls back on provider failure', async () => {
    const oldUrl=process.env.REVERSE_GEOCODER_URL,oldFetch=globalThis.fetch;
    process.env.REVERSE_GEOCODER_URL='https://example.test/reverse?tenant=test';
    const provider=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({display_name:'Village road, district'})}).mockRejectedValueOnce(new Error('timeout'));
    globalThis.fetch=provider as typeof fetch;
    try {
      const first=await request(app).post('/api/public/reverse-location').send({latitude:27.123456,longitude:80.654321});
      expect(first.body).toEqual({address:'Village road, district'});
      const called=new URL(provider.mock.calls[0][0]);
      expect(called.searchParams.get('lat')).toBe('27.12346');expect(called.searchParams.get('lon')).toBe('80.65432');
      expect(called.searchParams.get('tenant')).toBe('test');
      expect(provider.mock.calls[0][1].signal).toBeDefined();
      const cached=await request(app).post('/api/public/reverse-location').send({latitude:27.123456,longitude:80.654321});
      expect(cached.body).toEqual(first.body);expect(provider).toHaveBeenCalledTimes(1);
      await new Promise(resolve=>setTimeout(resolve,1150));
      const failed=await request(app).post('/api/public/reverse-location').send({latitude:27.223456,longitude:80.754321});
      expect(failed.status).toBe(503);expect(failed.body).not.toHaveProperty('address');
    } finally {globalThis.fetch=oldFetch;if(oldUrl)process.env.REVERSE_GEOCODER_URL=oldUrl;else delete process.env.REVERSE_GEOCODER_URL;}
  });
  it('uses the live reverse result for a nearby mapped village and rejects distant names', async()=>{
    const oldUrl=process.env.REVERSE_GEOCODER_URL,oldFetch=globalThis.fetch;
    process.env.REVERSE_GEOCODER_URL='https://photon.komoot.io/reverse';
    const provider=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({features:[{properties:{name:'Actual Village',osm_value:'village',county:'Test district',state:'Uttar Pradesh'},geometry:{coordinates:[80.8501,28.2501]}}]})}).mockResolvedValueOnce({ok:true,json:async()=>({features:[{properties:{name:'Faraway Village',osm_value:'village'},geometry:{coordinates:[81.5,28.5]}}]})});
    globalThis.fetch=provider as typeof fetch;
    try{
      await new Promise(resolve=>setTimeout(resolve,1150));
      const nearby=await request(app).post('/api/public/reverse-location').send({latitude:28.25,longitude:80.85});
      expect(nearby.status).toBe(200);
      expect(nearby.body).toMatchObject({village:'Actual Village',source:'© OpenStreetMap contributors'});
      expect(nearby.body.distanceMeters).toBeLessThan(30);
      const url=new URL(provider.mock.calls[0][0]);
      expect(url.searchParams.get('lat')).toBe('28.25000');
      expect(url.searchParams.get('radius')).toBe('3');
      expect(url.searchParams.getAll('layer')).toEqual(['city','locality']);
      await new Promise(resolve=>setTimeout(resolve,1150));
      const distant=await request(app).post('/api/public/reverse-location').send({latitude:28.4,longitude:80.85});
      expect(distant.status).toBe(404);
      expect(distant.body).not.toHaveProperty('address');
    }finally{globalThis.fetch=oldFetch;if(oldUrl)process.env.REVERSE_GEOCODER_URL=oldUrl;else delete process.env.REVERSE_GEOCODER_URL;}
  });
  it('returns only configured public business fields', async () => {
    const response = await request(app).get('/api/public/business');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ name: 'SafeRide', contactName: null, tagline: null, phone: '+919876543210', email: null, whatsapp: null, serviceArea: 'Test district', businessHours: null, logoUrl: null, serviceAreas: [], homepageHeadline: '', homepageDescription: '' });
  });
  it('publishes only school vehicles and safe public fields', async () => {
    await Vehicle.create([
      { businessId, name: 'Passenger van', type: 'PASSENGER_VAN', seats: 7, services: ['school', 'local', 'goods'], publicVisible: true, registration: 'PRIVATE-REG', driverId: new mongoose.Types.ObjectId(), privateNotes: 'PRIVATE_NOTE', imageUrl: 'javascript:alert(1)' },
      { businessId, name: 'Goods pickup', type: 'GOODS_PICKUP', services: ['goods', 'school'], publicVisible: true, legalSuitabilityConfirmed: true },
      { businessId, name: 'Unverified goods pickup', type: 'GOODS_PICKUP', services: ['goods'], publicVisible: true },
      { businessId, name: 'Hidden van', type: 'PASSENGER_VAN', publicVisible: false },
      { businessId: new mongoose.Types.ObjectId(), name: 'Other business', type: 'CAR', publicVisible: true }
    ]);
    const response = await request(app).get('/api/public/vehicles');
    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(1);
    const passenger = response.body.find((v: {name:string}) => v.name === 'Passenger van');
    expect(passenger.services).toEqual(['school']);
    expect(passenger.imageUrl).toBeNull();
    expect(response.body.some((v: {name:string}) => v.name === 'Goods pickup')).toBe(false);
    expect(JSON.stringify(response.body)).not.toMatch(/registration|driverId|routeIds|privateNotes|PRIVATE/);
  });
  it('validates, persists and scopes enquiries without a public owner read route', async () => {
    const bad = await request(app).post('/api/public/enquiries').send({ name: 'A', phone: 'bad', service: 'school', message: 'short' });
    expect(bad.status).toBe(400);
    const otherTrip = await request(app).post('/api/public/enquiries').send({ name: 'A Customer', phone: '+91 98765 43210', service: 'local', message: 'Please arrange a private trip.' });
    expect(otherTrip.status).toBe(400);
    expect(otherTrip.body.error.code).toBe('SCHOOL_ONLY');
    const created = await request(app).post('/api/public/enquiries').send({ name: 'A Customer', phone: '+91 98765 43210', service: 'school', message: 'Please tell me about a school route.' });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('RECEIVED');
    expect(created.body).not.toHaveProperty('phone');
    const stored = await Enquiry.findById(created.body.id).lean();
    expect(stored?.businessId.toString()).toBe(businessId.toString());
    expect(stored?.phone).toBe('+919876543210');
    expect(stored?.status).toBe('NEW');
    const ownerRecords = await findOwnerEnquiries(businessId);
    expect(ownerRecords.some(record => String(record._id) === created.body.id)).toBe(true);
    expect(await findOwnerEnquiries(new mongoose.Types.ObjectId())).toHaveLength(0);
    const publicRead = await request(app).get(`/api/public/enquiries/${created.body.id}`);
    const prematureOwnerRead = await request(app).get('/api/owner/enquiries');
    expect(publicRead.status).toBe(404);
    expect(prematureOwnerRead.status).toBe(401);
  });
  it('limits repeat enquiries from the same phone', async () => {
    const payload = { name: 'Repeat Customer', phone: '+12025550199', service: 'school', message: 'I would like to ask about the school route.' };
    for (let i=0;i<3;i++) expect((await request(app).post('/api/public/enquiries').send(payload)).status).toBe(201);
    const limited = await request(app).post('/api/public/enquiries').send(payload);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});
