import mongoose from 'mongoose';
import {Business} from './models.js';
import {MapPlace} from './map-places.js';
import './load-env.js';

// OSM place nodes checked against the named Nighasan/Palia/Lakhimpur localities.
// Lalpur is absent: search did not identify a unique mapped village point.
const places=[
  {name:'Nighasan',latitude:28.235056,longitude:80.8597376,category:'TOWN',postalCode:'262903',source:'OpenStreetMap node 245764684 (place=town), Photon lookup, checked 2026-12-09'},
  {name:'Singahi',latitude:28.3113,longitude:80.9058,category:'VILLAGE',postalCode:'262905',source:'OpenStreetMap node 245764944 (place=village), Photon lookup, checked 2026-12-09'},
  {name:'Tikunia',latitude:28.3754237,longitude:80.9839412,category:'VILLAGE',postalCode:'262906',source:'OpenStreetMap node 245765211 (place=village), Photon lookup, checked 2026-12-09'},
  {name:'Palia Kalan',latitude:28.4312733,longitude:80.5810023,category:'TOWN',postalCode:'262902',source:'OpenStreetMap node 245765361 (place=town), Photon lookup, checked 2026-12-09'},
  {name:'Lakhimpur',latitude:27.946309,longitude:80.7815166,category:'TOWN',postalCode:'262701',source:'OpenStreetMap node 1193155059 (place=city), Photon lookup, checked 2026-12-09'}
] as const;
const uri=process.env.MONGODB_URI;
if(!uri)throw new Error('MONGODB_URI is required');
await mongoose.connect(uri);
try{const business=await Business.findOne({key:'primary'}).select('_id').lean();if(!business)throw new Error('Primary business must be configured first');for(const place of places){const result=await MapPlace.updateOne({businessId:business._id,name:place.name,district:'Lakhimpur Kheri'},{$setOnInsert:{...place,businessId:business._id,district:'Lakhimpur Kheri',state:'Uttar Pradesh',alternativeNames:[],verificationStatus:'VERIFIED',verifiedAt:new Date('2026-12-09T00:00:00Z')}},{upsert:true});console.log(`${place.name}: ${result.upsertedCount?'inserted':'already exists'}`);}}finally{await mongoose.disconnect();}
