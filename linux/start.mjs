import { createHost } from './host.mjs';
const { server } = createHost({
  digest: process.env.CENTER_ACCESS_HASH,
  origin: process.env.CENTER_ORIGIN || 'https://the-center.pages.dev',
  executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || '/snap/bin/chromium',
});
// Only the TLS reverse proxy is public.
server.listen(3012, '127.0.0.1');
