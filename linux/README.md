# Linux browser host

Center runs in a browser at [the-center.pages.dev](https://the-center.pages.dev/). Web browsing opens ordinary windows with shared sign-ins. Cloud slots use Cloudflare Browser Run. Linux server uses a separate computer you control, with Chromium running there. No Windows server or Cloudflare Browser Run time is needed for Linux mode.

## Deploy with Oracle Resource Manager

1. Check your free account in its home region for remaining Always Free A1 capacity, storage and traffic allowance. The stack requests 1 A1 OCPU, 6 GB memory, a 50 GB boot volume, one public IPv4 address and a new network. Capacity varies. Avoid applying on a paid account or when the plan exceeds your remaining free resources. No paid fallback is configured.
2. Open **Linux server** in Center. Enter your existing private browser key and click **Get setup code**. Keep that tab open. Only the setup code goes into the stack. The Linux host receives a separate credential derived in your browser.
3. Choose **Open Oracle Cloud setup**. Select the home region and compartment, and the directory containing main.tf if prompted. Use Terraform 1.2 or newer. Paste the setup code into access_hash. Review the linked certificate terms. Acceptance is required for the automatic HTTPS certificate. Review the plan before applying. If capacity is unavailable, another availability domain in the same region may have room.
4. Once the apply completes, copy server_address from Outputs. Allow several minutes for Chromium, Node and the certificate to install. The HTTPS /health path should say Center online. Use the public IP under **Linux server** and press **Connect server**. Only connect to a host you trust with all sites and input. No site passwords belong in the setup form.
5. Launch a slot and open its preview. Up to three slots per dashboard use separate Chromium contexts. The same slot can reconnect in this tab after a refresh or brief network loss. Closing a slot, locking, a service restart or losing the VM clears its sign-in. A disconnected dashboard gets 30 minutes to rejoin. Connected dashboards have no app timer.

The VM uses an IP certificate renewed by Certbot, a loopback-only server behind nginx, and a dedicated user with restricted network destinations. Its public address must remain assigned. If you need to replace the VM, remove its old address from Center. Destroying the stack also removes its browser storage. Updates to the dashboard alone do not update an existing VM.

## Existing Linux server

Use Node 22 or newer, Chromium with its sandbox enabled and a non-root service user. Run npm ci --prefix linux --ignore-scripts. Set CENTER_ACCESS_HASH to the setup code, CHROMIUM_EXECUTABLE_PATH to the Chromium binary and CENTER_ORIGIN to the exact dashboard origin. Run node linux/start.mjs and reverse proxy /ws/browser over HTTPS to 127.0.0.1 port 3012 with WebSocket upgrade enabled. Apply the network restrictions in boot.sh.tftpl to the service account, including blocking access to private networks and instance metadata. Use a dedicated host without unrelated sensitive services.

## Test

Install root and linux dependencies, run node cloudflare/build.mjs and install Playwright Chromium. Run TEST_LINUX=1 node tests/cloud-browser.mjs to exercise the Linux backend. Omit TEST_LINUX to test the Cloudflare adapter with a simulated binding. Both tests use a loopback site and synthetic sign-in data. TEST_IDLE=155 adds a longer idle check. The test runner needs no cloud credentials.

## Small managed container

[Create the Center browser service on Render](https://render.com/deploy?repo=https://github.com/drripachu-pixel/The-Center) using a free Hobby workspace without a linked payment method. Paste the setup code from Center into CENTER_ACCESS_HASH. Add the resulting onrender.com hostname under Linux server in Center. The blueprint selects one free instance and no paid storage, with automatic deploys off. For a different managed host use linux/Dockerfile with the repository root as its build context and HTTPS ingress.

This configuration limits memory use to one active slot and reduces frame rate to conserve bandwidth. Host restarts clear sign-ins. Free hosting has bandwidth and memory constraints, and large websites may exceed them. The host must support sandboxed Chromium. If the host cannot start it, use a Linux VM with sandbox support. Do not disable Chromium's sandbox for browsing.
