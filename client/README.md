# AISORIGIN — Telugu & Indic AI Voice Agency Console

Built with **Next.js App Router + Tailwind CSS (Maroon & White Theme) + Supabase + Sarvam AI (Samvaad)**.

## 1. Quick Start (Prototype Demo Mode)
Runs out-of-the-box with realistic Telugu/Tenglish real-estate & clinic demo data:
```bash
npm install
npm run dev
```
Open `http://localhost:3000`.

## 2. Connect Real Supabase + Sarvam AI
1. **Supabase Setup:**
   - Create a Supabase project (Mumbai `ap-south-1` recommended for DPDP & low latency).
   - Open Supabase **SQL Editor** and run [`supabase/schema.sql`](./supabase/schema.sql).
2. **Environment Keys:**
   - Copy `.env.example` to `.env.local` and fill in your Supabase keys (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) and default Sarvam Samvaad workspace keys (`SARVAM_ORG_ID`, `SARVAM_WORKSPACE_ID`, `SARVAM_API_KEY`, `SARVAM_APP_ID`, `SARVAM_AGENT_PHONE_NUMBER`, `SARVAM_WEBHOOK_SECRET`).
3. **Sarvam Post-Call Webhook:**
   - In `indus.sarvam.ai` → **Settings → Webhooks**, add:
     `https://<your-domain>/api/webhooks/sarvam?clientId=<CLIENT_UUID>`
   - Every completed inbound/outbound call is verified via `Sarvam-Signature` (`HMAC-SHA256`), logged with transcript/recording, and billed in **60-second pulses**.

## 3. Onboarding New Clients
Go to **Agency Admin** inside the dashboard → **Onboard New Client** → enter client details + their dedicated Sarvam Workspace ID & App ID → click **Open Client Dashboard**.
