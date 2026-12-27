import puppeteer from '@cloudflare/puppeteer';
const digest = '095787a1996b148df6daa970c33e564fe3d6c4dd012efadef8d0f25d42a71bf5';
import {serve} from './engine.js';
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/cloud/status')
      return Response.json({ browser: !!env.BROWSER }, { headers: { 'Cache-Control': 'no-store' } });
    if (url.pathname !== '/ws/browser') return env.ASSETS.fetch(req);
    if (
      req.headers.get('Origin') !== url.origin ||
      req.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
    )
      return new Response('Forbidden', { status: 403 });
    const [client, socket] = Object.values(new WebSocketPair());
    socket.accept();
    serve(socket, env.BROWSER, puppeteer, digest);
    return new Response(null, { status: 101, webSocket: client });
  },
};
