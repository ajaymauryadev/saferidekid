import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import mongoose from 'mongoose';
import cookieParser from 'cookie-parser';
import { publicRouter } from './public.js';
import { createAuthRouter, isAllowedWebOrigin } from './auth.js';
import { createOwnerAuthRouter } from './owner-auth.js';
import { createOwnerControlRouter } from './owner-control.js';
import { createCustomerRouter } from './customer.js';
import { createCustomerSchoolRouter, createOwnerSchoolRouter } from './school.js';
import { createCustomerStudentsRouter, createOwnerStudentsRouter } from './students.js';
import { createDriverScheduleRouter, createOwnerFleetRouter } from './fleet.js';
import { createRunRouter } from './runs.js';
import { createLeaveRouter } from './leaves.js';
import { createTrackingRouter } from './tracking.js';
import {createCustomerPaymentRouter,createOwnerPaymentRouter} from './payments.js';
import {createFeeRouter,createFeeJobRouter} from './fees.js';
import {createDriverRouter} from './driver.js';
import {createStudentAccessRouter} from './student-access.js';
import {createStudentHomeRouter} from './student-home.js';
import { createNotificationRouter, createOwnerCommunicationRouter } from './notifications.js';
import { createOwnerOverviewRouter } from './owner-overview.js';
import {createFinanceRouter,createCustomerFinanceRouter} from './finance.js';
import {publicMapRouter,createOwnerMapRouter} from './map-places.js';

const databaseState = () => ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState] as 'connected' | 'disconnected' | 'connecting' | 'disconnecting';
export function createApp(webOrigin: string, secureCookies = process.env.NODE_ENV === 'production', allowedHosts?: readonly string[], requestLogger?: RequestHandler) {
  const app = express();
  const mapOrigins=(process.env.MAP_RESOURCE_ORIGINS||process.env.MAP_STYLE_ORIGIN||'').split(',').map(value=>value.trim()).flatMap(value=>{try{const url=new URL(value);return url.protocol==='https:'&&url.origin===url.href.replace(/\/$/,'')?[url.origin]:[];}catch{return [];}});
  app.disable('x-powered-by');
  if (allowedHosts?.length) app.use((req, res, next) => {
    const host = req.get('host')?.toLowerCase();
    if (!host || !allowedHosts.includes(host)) return res.status(421).json({ error: { code: 'HOST_DENIED', message: 'Host is not configured for this service.' } });
    return next();
  });
  app.use(helmet({
    contentSecurityPolicy:{directives:{imgSrc:["'self'","data:","blob:","https://tiles.openfreemap.org",...mapOrigins],connectSrc:["'self'","https://tiles.openfreemap.org",...mapOrigins,"wss:"],workerSrc:["'self'","blob:"]}},
    referrerPolicy:{policy:'strict-origin-when-cross-origin'}
  }));
  app.use(cors({ origin: (origin, callback) => callback(null, !origin || isAllowedWebOrigin(origin, webOrigin)), credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] }));
  if (requestLogger) app.use(requestLogger);
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    const path = req.path;
    const unavailable = path.startsWith('/api/customer/bookings') || path.startsWith('/api/owner/bookings') || path.startsWith('/api/public/urgent') || path.startsWith('/api/owner/urgent') || path.startsWith('/api/driver/trips') || path.startsWith('/api/owner/ops/bookings') || path.startsWith('/api/owner/finance/advances') || /^\/api\/owner\/finance\/documents\/(?:booking|quotation|confirmation|invoice|challan)(?:\/|$)/.test(path) || /^\/api\/owner\/finance\/reports\/(?!school(?:\/|$)|attendance(?:\/|$)|pickup(?:\/|$))/.test(path) || /^\/api\/tracking\/(?:status\/)?booking(?:\/|$)/.test(path);
    const bookingTrackingWrite = path.startsWith('/api/tracking/') && ['POST', 'PUT', 'PATCH'].includes(req.method) && req.body?.kind === 'booking';
    const fleetWrite = (req.method === 'POST' && path === '/api/owner/ops/vehicles') || (req.method === 'PATCH' && /^\/api\/owner\/ops\/vehicles\/[^/]+$/.test(path));
    const nonSchoolVehicle = fleetWrite && (req.body?.type === 'GOODS_PICKUP' || !Array.isArray(req.body?.services) || req.body.services.length !== 1 || req.body.services[0] !== 'school');
    const paymentWrite = req.method === 'POST' && (path === '/api/customer/payments' || path === '/api/owner/payments/record');
    const nonSchoolPayment = paymentWrite && Array.isArray(req.body?.allocations) && req.body.allocations.some((item: { kind?: string }) => item.kind !== 'SCHOOL_FEE');
    if (unavailable || bookingTrackingWrite || nonSchoolPayment || nonSchoolVehicle) return res.status(404).json({ error: { code: 'SCHOOL_ONLY', message: 'Only school transport services are available.' } });
    return next();
  });
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'saferide-api' }));
  app.get('/api/ready', (_req, res) => { const database = databaseState(); res.status(database === 'connected' ? 200 : 503).json({ ready: database === 'connected', database }); });
  app.use('/api/public', publicRouter);
  app.use('/api/public',publicMapRouter);
  app.use('/api/auth', createAuthRouter(webOrigin, secureCookies));
  app.use('/api/owner', createOwnerAuthRouter(webOrigin));
  app.use('/api/owner/control', createOwnerControlRouter(webOrigin));
  app.use('/api/owner/maps',createOwnerMapRouter(webOrigin));
  app.use('/api/owner/school', createOwnerSchoolRouter(webOrigin));
  app.use('/api/owner/ops', createOwnerFleetRouter(webOrigin));
  app.use('/api/owner/students', createOwnerStudentsRouter(webOrigin));
  app.use('/api/student-access',createStudentAccessRouter(webOrigin));
  app.use('/api/student',createStudentHomeRouter(webOrigin));
  app.use('/api/customer', createCustomerRouter(webOrigin));
  app.use('/api/customer/school', createCustomerSchoolRouter(webOrigin));
  app.use('/api/customer/students', createCustomerStudentsRouter(webOrigin));
  app.use('/api/driver/schedule', createDriverScheduleRouter(webOrigin));
  app.use('/api/driver',createDriverRouter(webOrigin));
  app.use('/api/runs', createRunRouter(webOrigin));
  app.use('/api/leaves', createLeaveRouter(webOrigin));
  app.use('/api/tracking', createTrackingRouter(webOrigin));
  app.use('/api/notifications',createNotificationRouter(webOrigin));
  app.use('/api/owner/communications',createOwnerCommunicationRouter(webOrigin));
  app.use('/api/owner/overview',createOwnerOverviewRouter(webOrigin));
  app.use('/api/owner/finance',createFinanceRouter(webOrigin));
  app.use('/api/customer/finance',createCustomerFinanceRouter(webOrigin));
  app.use('/api/customer/payments',createCustomerPaymentRouter(webOrigin));
  app.use('/api/owner/payments',createOwnerPaymentRouter(webOrigin));
  app.use('/api/fees',createFeeRouter(webOrigin));
  app.use('/api/jobs/fees',createFeeJobRouter());
  app.use('/api', (_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'This API route is not available.' } }));
  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    void _next;
    const status = error instanceof SyntaxError && 'body' in error ? 400 : error?.type === 'entity.too.large' ? 413 : 500;
    res.status(status).json({ error: { code: status === 400 ? 'BAD_JSON' : status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL_ERROR', message: status === 500 ? 'Something went wrong.' : status === 413 ? 'Request body is too large.' : 'Invalid JSON.' } });
  };
  app.use(errorHandler);
  return app;
}
