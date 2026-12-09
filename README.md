# AISORIGIN V2

Separated multi-tenant AI Voice Calling Platform built with Next.js 15, Supabase, and Sarvam Voice Cloud.

## Structure

- **`client/`** (Port `3000`) — Tenant-isolated Client Dashboard (`Overview`, `Single Call`, `Campaigns`, `Call Logs` with seekable audio + live transcripts, `Voice Agents` two-way server sync, `Wallet & Billing` UPI QR + UTR submissions).
- **`admin/`** (Port `3001`) — Standalone Owner Admin Console (`Overview`, `Clients`, `Agents`, `Add Credits` for UTR approval, immutable `Payments History` + `Audit Log`, daily backup script).

## Setup

1. Apply `admin/supabase/admin_and_sync_migration.sql` in Supabase SQL Editor.
2. Add `.env.local` in `client/` and `admin/` (see `.env.local.example` in each folder).
3. Install & run:
   ```bash
   cd client && npm install && npm run dev
   cd admin && npm install && npm run dev
   ```
