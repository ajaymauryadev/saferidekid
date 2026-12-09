import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {createApp} from './app.js';
import {Business} from './models.js';
import {User} from './auth-models.js';
import {hashPassword} from './auth.js';

const origin='http://localhost:5173',app=createApp(origin,false),agent=request.agent(app);
let mongo:MongoMemoryServer,csrf='';
const place={name:'Field Checked Village',district:'Lakhimpur Kheri',state:'Uttar Pradesh',latitude:28.3,longitude:80.9,category:'VILLAGE',source:'Operator field survey, 2026-12-09',verificationStatus:'VERIFIED',alternativeNames:[],reason:'Checked survey record'};
beforeAll(async()=>{mongo=await MongoMemoryServer.create();await mongoose.connect(mongo.getUri());const business=await Business.create({key:'primary',name:'SafeRide'});const owner=await User.create({businessId:business._id,name:'Owner',mobile:'+919100009111',role:'OWNER',passwordHash:await hashPassword('LongOwnerPassword1!'),status:'ACTIVE'});csrf=(await agent.post('/api/auth/login').set('Origin',origin).send({identifier:owner.mobile,password:'LongOwnerPassword1!'})).body.csrfToken;});
afterAll(async()=>{await mongoose.disconnect();await mongo.stop();});
describe('verified map registry',()=>{
  it('enforces owner session and CSRF, and keeps coordinate edits hidden until reverified',async()=>{
    expect((await request(app).post('/api/owner/maps/places').set('Origin',origin).send(place)).status).toBe(401);
    expect((await agent.post('/api/owner/maps/places').set('Origin',origin).send(place)).status).toBe(403);
    const created=await agent.post('/api/owner/maps/places').set('Origin',origin).set('x-csrf-token',csrf).send(place);
    expect(created.status).toBe(201);const id=created.body.id;
    expect((await request(app).get('/api/public/places')).body.map((x:{id:string})=>x.id)).toContain(id);
    const changed=await agent.put(`/api/owner/maps/places/${id}`).set('Origin',origin).set('x-csrf-token',csrf).send({...place,latitude:28.31});
    expect(changed.body.verificationStatus).toBe('PENDING');
    expect((await request(app).get('/api/public/places')).body).toEqual([]);
    const reverified=await agent.put(`/api/owner/maps/places/${id}`).set('Origin',origin).set('x-csrf-token',csrf).send({...place,latitude:28.31});
    expect(reverified.body.verificationStatus).toBe('VERIFIED');
    expect((await request(app).get('/api/public/places')).body).toHaveLength(1);
    expect((await agent.delete(`/api/owner/maps/places/${id}`).set('Origin',origin).set('x-csrf-token',csrf).send({reason:'Place no longer served'})).status).toBe(204);
    expect((await request(app).get('/api/public/places')).body).toEqual([]);
  });
});
