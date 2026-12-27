import { createHost } from './host.mjs';
const { server } = createHost({
  small: process.env.CENTER_SMALL_HOST === '1',
  digest: process.env.CENTER_ACCESS_HASH,
  origin: process.env.CENTER_ORIGIN || 'https://the-center.pages.dev',
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || '/snap/bin/chromium',
});
// A managed container has an external HTTPS ingress. On a standalone
// server, nginx handles TLS and the service must stay on loopback.
if (process.env.CENTER_CONTAINER === '1') server.listen(Number(process.env.PORT || 10000),'0.0.0.0');
else server.listen(3012, '127.0.0.1');
