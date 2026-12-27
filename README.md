# PulseDeck — Multi-Account Creator Command Center

[Open Center](https://the-center.pages.dev/) · [Linux cloud browser setup](linux/README.md)

PulseDeck is a private, self-hosted operations dashboard for managing multiple TikTok creator accounts from one interface.

## Included Features
- **8-Slot Command Center (Expandable)**: Manage independent creator profile metadata, Google account email labels, session expiration dates, workflow modes, live countdown timers, and master start/pause/stop controls synced in real time over WebSockets.
- **Schedules & Server Runtime**: Recurring workflow schedules, session expiration alerts, emergency stop control, and live host CPU, memory, SQLite size, and connection stats.
- **Comment Workspace**: Draft queue, manual approval flow, custom templates, clipboard copy for manual posting in TikTok Studio, and server-side AI reply suggestions powered by `@google/genai`.
- **Analytics**: Interactive charts, KPI totals, per-account breakdown table, manual snapshot logging, and CSV export.
- **Security & Audit Log**: Optional administrator passcode lock (`scrypt` hashed), AES-256-GCM encrypted private account notes, and filterable/exportable audit logs.

## Local Development (Real Desktop Browser Windows)
```bash
npm install
npx playwright install chromium
BROWSER_HEADLESS=false npm run dev
```
Then open `http://localhost:3000`. On Windows PowerShell use:
```powershell
$env:BROWSER_HEADLESS="false"; npm run dev
```

## Self-Hosted Docker & Cloudflare Tunnel Deployment
1. Push this repository to a **private** GitHub repository and clone it on your Linux server.
2. Copy `.env.example` to `.env` and configure:
   - `GEMINI_API_KEY` (optional, for AI reply suggestions)
   - `ADMIN_PASSCODE` (recommended for protecting remote access)
   - `VAULT_ENCRYPTION_KEY` (recommended 32-byte hex string so encrypted private notes persist across restarts)
3. Start the container:
   ```bash
   docker compose up -d --build
   ```
4. To expose privately through **Cloudflare Tunnel**, uncomment the `cloudflared` service in `docker-compose.yml` and provide `CLOUDFLARE_TUNNEL_TOKEN` in `.env`.
