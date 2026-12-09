import { DurableObject, env as workerEnv } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import mongoose from 'mongoose';
import { createApp } from '../apps/api/src/app.js';
import {setReverseGeocoderConfig} from '../apps/api/src/public.js';

interface Env {
  ASSETS: Fetcher;
  API: DurableObjectNamespace<SafeRideApi>;
  MONGODB_URI: string;
  WEB_ORIGIN: string;
  REVERSE_GEOCODER_URL?: string;
  REVERSE_GEOCODER_FORMAT?: string;
  REVERSE_GEOCODER_API_KEY?: string;
}

const webOrigin = (workerEnv as Env).WEB_ORIGIN;
const app = createApp(webOrigin, webOrigin.startsWith('https:'), [new URL(webOrigin).host]);
mongoose.set('autoIndex', false);
app.listen(3000);
const handler = httpServerHandler({ port: 3000 });

export class SafeRideApi extends DurableObject<Env> {
  private connecting?: Promise<typeof mongoose>;

  async fetch(request: Request): Promise<Response> {
    setReverseGeocoderConfig({url:this.env.REVERSE_GEOCODER_URL,format:this.env.REVERSE_GEOCODER_FORMAT,apiKey:this.env.REVERSE_GEOCODER_API_KEY});
    if (mongoose.connection.readyState !== 1) {
      this.connecting ??= mongoose.connect(this.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 10,
        minPoolSize: 0,
      }).finally(() => { this.connecting = undefined; });
      try { await this.connecting; } catch {
        return Response.json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Database unavailable.' } }, { status: 503 });
      }
    }
    return handler.fetch(request, this.env, this.ctx);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) {
      const response = await env.API.getByName('primary-v3').fetch(request);
      const result = new Response(response.body, response);
      result.headers.set('Cache-Control', request.method === 'GET' && path === '/api/public/places'
        ? 'public, max-age=60'
        : 'private, no-store');
      return result;
    }
    if (path.startsWith('/socket.io/')) {
      return Response.json(
        { error: 'Live socket transport is unavailable on this deployment.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return env.ASSETS.fetch(request);
  },
};
