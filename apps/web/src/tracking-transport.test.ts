import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {trackingTransport} from './tracking-cache';

describe('Vercel long polling configuration',()=>{
  it('uses only HTTP polling through the Vercel rewrite',()=>{
    expect(trackingTransport('vercel')).toEqual({path:'/api/live',addTrailingSlash:false,transports:['polling']});
    const vercel=JSON.parse(readFileSync(new URL('../../../vercel.json',import.meta.url),'utf8')) as {rewrites:{source:string;destination:string}[]};
    expect(vercel.rewrites.find(row=>row.source==='/api/live')?.destination).toMatch(/^https:\/\/[^/]+\/socket\.io\/$/);
  });
});
describe('single-origin WebSocket configuration',()=>{
  it('uses the direct Socket.IO path through the Vite proxy',()=>{
    expect(trackingTransport('production')).toEqual({path:'/socket.io',addTrailingSlash:true,transports:['websocket']});
    const vite=readFileSync(new URL('../vite.config.ts',import.meta.url),'utf8');
    const server=readFileSync(new URL('../../api/src/tracking-socket.ts',import.meta.url),'utf8');
    expect(vite).toMatch(/'\/socket\.io':\s*\{target:[^}]+ws:true/);
    expect(server).toContain("path:'/socket.io'");
    expect(server).toContain('isAllowedWebOrigin(req.headers.origin,webOrigin)');
  });
});
