import {createHash,randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import mongoose from '../../apps/api/node_modules/mongoose/index.js';
import {MongoMemoryReplSet} from 'mongodb-memory-server';
import {Business,Vehicle,SchoolRoute} from '../../apps/api/dist/models.js';
import {User,Session} from '../../apps/api/dist/auth-models.js';
import {SchoolSubscription,SchoolChild} from '../../apps/api/dist/customer-models.js';
import {SchoolRun} from '../../apps/api/dist/run-models.js';

const directory=fileURLToPath(new URL('.',import.meta.url));
const database=await MongoMemoryReplSet.create({replSet:{count:1}});
await mongoose.connect(database.getUri('saferide_realtime_test'));
const business=await Business.create({key:'primary',name:'Isolated realtime test'});
const users={};
for(const [name,role,mobile] of [['driver','DRIVER','+919100009101'],['parent','CUSTOMER','+919100009102'],['stranger','CUSTOMER','+919100009103']]){
  users[name]=await User.create({businessId:business._id,name,role,mobile,status:'ACTIVE'});
}
const tokens={};
for(const [name,user] of Object.entries(users)){
  const cookie=randomBytes(32).toString('base64url'),csrf=randomBytes(32).toString('base64url');
  await Session.create({businessId:business._id,userId:user._id,tokenHash:createHash('sha256').update(cookie).digest('hex'),csrfToken:csrf,authVersion:user.authVersion,expiresAt:new Date(Date.now()+3600_000)});
  tokens[name]={cookie,csrf};
}
const vehicle=await Vehicle.create({businessId:business._id,name:'Isolated van',type:'PASSENGER_VAN',seats:6});
const subscription=await SchoolSubscription.create({businessId:business._id,customerId:users.parent._id,school:'Test school',area:'Test area',pickup:'Gate',drop:'Gate',requestedChildren:1,preferredStartDate:'2026-01-01',contactPhone:users.parent.mobile,status:'ACTIVE'});
const child=await SchoolChild.create({businessId:business._id,customerId:users.parent._id,subscriptionId:subscription._id,name:'Test child',school:'Test school',status:'ACTIVE'});
const route=await SchoolRoute.create({businessId:business._id,name:'Test route',school:'Test school',schoolAddress:'Gate',vehicleId:vehicle._id,driverId:users.driver._id,capacity:6,startDate:'2026-01-01',endDate:'2027-01-01',weekdays:[0,1,2,3,4,5,6],morning:{start:'07:00',end:'08:00'},return:{start:'14:00',end:'15:00'},active:true});
const run=await SchoolRun.create({businessId:business._id,routeId:route._id,date:'2026-12-09',session:'morning',driverId:users.driver._id,vehicleId:vehicle._id,rosterChildIds:[child._id],status:'ACTIVE',startedAt:new Date(),startedBy:users.driver._id});
const config={name:'saferidekids-realtime-test',compatibility_date:'2026-12-05',main:'../../cloudflare/preview-worker.ts',alias:{mongoose:'../../node_modules/mongoose-worker/index.js'},vars:{WEB_ORIGIN:'http://127.0.0.1:8788',NODE_ENV:'production'},durable_objects:{bindings:[{name:'API',class_name:'SafeRideApi'}]},migrations:[{tag:'v1',new_sqlite_classes:['SafeRideApi']}],assets:{directory:'../../apps/web/dist',binding:'ASSETS',not_found_handling:'single-page-application',run_worker_first:['/api/*','/socket.io/*']}};
writeFileSync(join(directory,'wrangler.jsonc'),JSON.stringify(config));
writeFileSync(join(directory,'.dev.vars'),`MONGODB_URI=${database.getUri('saferide_realtime_test')}\n`);
writeFileSync(join(directory,'fixture.json'),JSON.stringify({tripId:String(run._id),childId:String(child._id),tokens}));
console.log('Isolated realtime fixture ready');
process.stdin.resume();
process.on('SIGINT',()=>{void(async()=>{await mongoose.disconnect();await database.stop();process.exit(0);})();});
