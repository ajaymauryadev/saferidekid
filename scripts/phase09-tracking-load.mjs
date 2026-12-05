// Isolated, synthetic, single-process tracking measurement. Never point this at a real database.
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { io } from 'socket.io-client';
import { createApp } from '../apps/api/dist/app.js';
import { attachTrackingSocket } from '../apps/api/dist/tracking-socket.js';
import { hashPassword } from '../apps/api/dist/auth.js';
import { User } from '../apps/api/dist/auth-models.js';
import { Business, Vehicle, SchoolRoute } from '../apps/api/dist/models.js';
import { SchoolChild, SchoolSubscription, GuardianStudentLink } from '../apps/api/dist/customer-models.js';
import { SchoolRun } from '../apps/api/dist/run-models.js';

const origin = 'http://localhost:5173';
const app = createApp(origin, false);
const server = createServer(app);
const sockets = [];
let replica;
let stopSocket;
const percentile = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const stats = values => ({ count: values.length, p50Ms: Math.round(percentile(values, .5)), p95Ms: Math.round(percentile(values, .95)), maxMs: Math.round(Math.max(...values)) });

try {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri());
  const business = await Business.create({ key: 'primary', name: 'Synthetic SafeRide' });
  const hash = await hashPassword('SyntheticPassword1!');
  const createUser = (name, role, n) => User.create({ businessId: business._id, name, role, mobile: `+9191000090${String(n).padStart(2, '0')}`, passwordHash: hash, status: 'ACTIVE' });
  const driver = await createUser('Synthetic driver', 'DRIVER', 0);
  const parents = [];
  for (let n = 1; n <= 5; n++) parents.push(await createUser(`Synthetic parent ${n}`, 'CUSTOMER', n));
  const vehicle = await Vehicle.create({ businessId: business._id, name: 'Synthetic van', type: 'PASSENGER_VAN', seats: 6 });
  const sub = await SchoolSubscription.create({ businessId: business._id, customerId: parents[0]._id, school: 'Synthetic school', area: 'Synthetic area', pickup: 'Synthetic gate', drop: 'Synthetic gate', requestedChildren: 1, preferredStartDate: '2026-11-09', contactPhone: parents[0].mobile, status: 'ACTIVE' });
  const child = await SchoolChild.create({ businessId: business._id, customerId: parents[0]._id, subscriptionId: sub._id, name: 'Synthetic child', school: 'Synthetic school', status: 'ACTIVE' });
  for (const parent of parents.slice(1)) await GuardianStudentLink.create({ businessId: business._id, childId: child._id, customerId: parent._id, status: 'APPROVED', proofNote: 'Synthetic approval' });
  const route = await SchoolRoute.create({ businessId: business._id, name: 'Synthetic route', school: 'Synthetic school', schoolAddress: 'Synthetic gate', vehicleId: vehicle._id, driverId: driver._id, capacity: 6, startDate: '2026-01-01', endDate: '2027-01-01', weekdays: [0, 1, 2, 3, 4, 5, 6], morning: { start: '07:00', end: '08:00' }, return: { start: '14:00', end: '15:00' }, active: true });
  const run = await SchoolRun.create({ businessId: business._id, routeId: route._id, date: '2026-11-09', session: 'morning', driverId: driver._id, vehicleId: vehicle._id, rosterChildIds: [child._id], status: 'ACTIVE', startedAt: new Date(), startedBy: driver._id });
  const tripId = String(run._id), childId = String(child._id);
  const driverAgent = request.agent(app);
  const driverLogin = await driverAgent.post('/api/auth/login').set('Origin', origin).send({ identifier: driver.mobile, password: 'SyntheticPassword1!' });
  if (driverLogin.status !== 200) throw Error(`Driver login: ${driverLogin.status}`);
  const csrf = driverLogin.body.csrfToken;
  const start = await driverAgent.post('/api/tracking/sharing').set('Origin', origin).set('x-csrf-token', csrf).send({ kind: 'run', tripId, enabled: true, idempotencyKey: randomUUID() });
  if (start.status !== 200) throw Error(`Tracking start: ${start.status}`);
  stopSocket = attachTrackingSocket(server, origin);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  let firstParentCookie;
  for (const parent of parents) {
    const login = await request(app).post('/api/auth/login').set('Origin', origin).send({ identifier: parent.mobile, password: 'SyntheticPassword1!' });
    if (login.status !== 200) throw Error(`Parent login: ${login.status}`);
    const cookie = login.get('Set-Cookie')[0].split(';')[0];
    firstParentCookie ??= cookie;
    const socket = io(`http://127.0.0.1:${port}`, { autoConnect: false, transports: ['websocket'], extraHeaders: { Origin: origin, Cookie: cookie } });
    sockets.push(socket);
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); socket.connect(); });
    const joined = await socket.timeout(5000).emitWithAck('tracking:join', { kind: 'run', tripId, childId });
    if (!joined.ok) throw Error('Authorized parent join failed');
  }
  const uploadMs = [], deliveryMs = [], readMs = [];
  const cpuStart = process.cpuUsage();
  const wallStart = performance.now();
  for (let n = 0; n < 3; n++) {
    if (n) await new Promise(resolve => setTimeout(resolve, 15_100));
    const delivered = sockets.map(socket => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Parent update timeout')), 5000);
      socket.once('tracking:update', point => { clearTimeout(timer); resolve({ at: performance.now(), point }); });
    }));
    const sentAt = performance.now();
    const response = await driverAgent.post('/api/tracking/point').set('Origin', origin).set('x-csrf-token', csrf).send({ kind: 'run', tripId, sessionId: start.body.sessionId, requestId: randomUUID(), latitude: 26.91 + n * .0001, longitude: 80.91, accuracy: 15, observedAt: new Date().toISOString() });
    const acceptedAt = performance.now();
    if (response.status !== 200) throw Error(`Point upload: ${response.status} ${JSON.stringify(response.body)}`);
    uploadMs.push(acceptedAt - sentAt);
    for (const event of await Promise.all(delivered)) {
      if (event.point.revision !== response.body.revision) throw Error('Parent revision mismatch');
      deliveryMs.push(event.at - sentAt);
    }
    const readStart = performance.now();
    const read = await request(app).get(`/api/tracking/run/${tripId}?childId=${childId}`).set('Cookie', firstParentCookie);
    if (read.status !== 200 || read.body.revision !== response.body.revision) throw Error('Parent read failed');
    readMs.push(performance.now() - readStart);
  }
  const cpu = process.cpuUsage(cpuStart);
  console.log(JSON.stringify({ fixture: { activeRuns: 1, parentSockets: 5, acceptedPoints: 3, intervalMs: 15100, topology: 'one local API process and isolated in-memory MongoDB replica set' }, upload: stats(uploadMs), parentSocketDeliveryFromRequest: stats(deliveryMs), parentAuthenticatedRead: stats(readMs), process: { wallMs: Math.round(performance.now() - wallStart), cpuUserMs: Math.round(cpu.user / 1000), cpuSystemMs: Math.round(cpu.system / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576) } }, null, 2));
} finally {
  for (const socket of sockets) socket.disconnect();
  if (stopSocket) await stopSocket();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (replica) await replica.stop();
}
