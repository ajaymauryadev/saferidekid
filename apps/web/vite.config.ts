import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {execFileSync} from 'node:child_process';
let revision='unknown';
try { revision=execFileSync('git',['rev-parse','--short','HEAD'],{encoding:'utf8'}).trim(); } catch { /* Source archives may not contain Git metadata. */ }
const buildId=`0.1.0+${revision}.${new Date().toISOString()}`;
export default defineConfig({ plugins: [react()], envDir:'../..', define:{__APP_BUILD_ID__:JSON.stringify(buildId)}, server: { port: 5173, proxy: { '/api': process.env.API_ORIGIN || 'http://127.0.0.1:4000', '/socket.io': {target:process.env.API_ORIGIN || 'http://127.0.0.1:4000',ws:true} } } });
