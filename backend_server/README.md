# Status App backend

## Setup

Use Node.js 18.11 or newer, then run these commands from this directory:

```bash
npm install
cp .env.example .env
```

Set `MONGO_URI`, a random `JWT_SECRET` of at least 32 characters, and SMTP
credentials in `.env`. Do not commit `.env`; it is ignored by git.

## Run

```bash
npm run dev
npm start
npm test
```

The server listens on port `3000` by default. `GET /health` returns the server
health status.

## Base URL

- Local development on the same machine: `http://localhost:3000`
- Android emulator: `http://10.0.2.2:3000`
- Physical phone: `http://<your-computer-LAN-IP>:3000` (same Wi-Fi)

The authentication endpoints are relative to `/api/auth`.

## Authentication API

All request and response bodies are JSON. Example requests use `curl`; replace
the base URL with the one appropriate for the device running the app.

### 1. Send an email OTP

`POST /api/auth/send-otp`

```json
{ "email": "user@example.com" }
```

OTP expires after 10 minutes, can be resent once every 30 seconds, and allows five
verification attempts. Response: `{ "message": "OTP sent to your email" }`.

### 2. Verify OTP and log in/create account

`POST /api/auth/verify-otp`

```json
{ "email": "user@example.com", "otp": "123456" }
```

After a valid OTP, the server creates an account in MongoDB if this email is
new; otherwise, it logs in the existing user. New users get a display name
based on the part of their email before `@`. The response is
`{ "message", "isNewUser", "token", "user" }`.

Store the token securely in the app and send it to protected endpoints as
`Authorization: Bearer <token>`.

### 3. Get current user profile

`GET /api/auth/me`

Requires `Authorization: Bearer <token>`. Response: `{ "user": { ... } }`.

### 4. Update current user profile

`PATCH /api/auth/me`

Requires `Authorization: Bearer <token>`. Updatable fields: `displayName` (up to
80 chars), `purpose`, `religion`, and `language` (up to 60 chars each).

```json
{ "displayName": "Alice", "purpose": "Business", "language": "English" }
```

Response: `{ "message": "Profile updated", "user": { ... } }`.

### Protected routes

Use the exported `requireAuth` middleware from `middleware/authMiddleware.js`
on any route that should require a logged-in user. Write routes
(`POST /api/templates`, `POST /api/templates/like`, `DELETE /api/templates/:id`,
and `POST /api/competitions`) require `requireAuth`, while `GET` endpoints
remain open (`GET /api/templates` also reads an optional Bearer token to compute
`isLiked`).

## Templates Feed API

Templates uploaded by any authenticated user are stored in MongoDB and appear in
everyone's feed (`GET /api/templates`), ordered newest first.

- `GET /api/templates?category=&language=&mine=true&page=1&limit=20` — Shared
  feed for all users.
- `POST /api/templates` — Requires `Authorization: Bearer <token>`. Accepts
  either JSON (`{ "title", "quote", "category", "language", "fontFamily", "imageUrl" }`)
  or `multipart/form-data` with an `image` (or `file`) field up to 5 MB
  (JPEG/PNG/WebP/GIF), served at `/uploads/templates/<filename>`.
- `POST /api/templates/like` (or `POST /api/templates/:id/like`) — Requires
  `Authorization: Bearer <token>` and `{ "templateId": "..." }`; toggles like
  per user.
- `DELETE /api/templates/:id` — Requires `Authorization: Bearer <token>`; only
  the uploader can delete their template.

## Admin App API

Separate email/password authentication (`ADMIN_EMAIL` + `ADMIN_PASSWORD_HASH`
or `ADMIN_PASSWORD` in `.env`) protects `/api/admin/*` routes.

- `POST /api/admin/login` — `{ "email", "password" }` → returns admin JWT token.
- `GET /api/admin/me` — Verify admin session (`Authorization: Bearer <admin_token>`).
- `GET /api/admin/stats` — Dashboard totals (`totalUsers`, `verifiedUsers`, `premiumUsers`, `blockedUsers`, `totalTemplates`, `totalLikes`, `totalCompetitions`) + recent activity.
- `GET /api/admin/users?search=&isPremium=&isBlocked=&page=1&limit=20`
- `PATCH /api/admin/users/:id` — Toggle `isPremium`, `isBlocked`, or profile fields.
- `GET /api/admin/templates`, `POST /api/admin/templates` (JSON or multipart image), `PATCH /api/admin/templates/:id`, `DELETE /api/admin/templates/:id` (moderation).
- `GET /api/admin/competitions`, `POST /api/admin/competitions`, `PATCH /api/admin/competitions/:id`, `DELETE /api/admin/competitions/:id` (and public `GET /api/competitions`).

Invalid input returns HTTP 400, invalid/expired OTP returns HTTP 400, and
too many incorrect OTP attempts return HTTP 429. SMTP configuration is required
for sending OTP emails; for local development without working SMTP, set
`NODE_ENV=development` and `DEV_RETURN_OTP=true` in `.env` to log the OTP in the
server console and return `devOtp` in the `/api/auth/send-otp` response.

## Production Deployment (VPS + PM2 + Nginx)

1. Install Node.js 20+, PM2 (`npm i -g pm2`), Nginx, and Certbot on your Ubuntu VPS.
2. Clone the repository and install production dependencies inside `backend_server/`:
   ```bash
   cd backend_server
   npm ci --omit=dev
   cp .env.example .env
   ```
3. Configure `.env` with `NODE_ENV=production`, `MONGO_URI`, a fresh 64+ char `JWT_SECRET`, `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM`, and optionally `CORS_ORIGIN` (comma-separated allowed origins). Never enable `DEV_RETURN_OTP` in production.
4. In MongoDB Atlas **Network Access**, whitelist your VPS public IP.
5. Start the server with PM2:
   ```bash
   pm2 start ecosystem.config.cjs --env production
   pm2 save
   pm2 startup
   ```
6. Copy `deploy/nginx.conf.example` to `/etc/nginx/sites-available/statusapp`, set your `server_name`, enable it in `sites-enabled`, reload Nginx, and enable HTTPS with `sudo certbot --nginx -d api.yourdomain.com`.
