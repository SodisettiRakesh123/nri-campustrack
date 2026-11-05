# NRI Institute of Technology — CampusTrack

Starter implementation for a college bus tracking PWA (designed for up to 100 buses and 1,000+ students).

## Included
- React + TypeScript + Vite installable PWA
- OpenStreetMap tiles with Leaflet
- Node.js + Express API
- PostgreSQL schema and seed data
- JWT role-based authentication (`ADMIN`, `DRIVER`, `STUDENT`)
- Socket.IO live bus location broadcast
- Driver duty check-in and backup-driver acceptance workflow
- Docker Compose for local PostgreSQL + API + web development

> This is a runnable starter, not a production-certified transport system. Before live deployment, add HTTPS, managed secrets, rate limiting, audit retention, backups, monitoring, consent/privacy notices, and test GPS behavior on real Android devices. Background GPS on mobile browsers is restricted; for reliable driver tracking while the screen is locked, a native driver app or managed GPS hardware may eventually be needed.

## Requirements
- Node.js 20+
- Docker Desktop (recommended) or PostgreSQL 15+

## Start locally
1. Copy `.env.example` to `.env` and change `JWT_SECRET`.
2. Start database: `docker compose up -d db`
3. Install and start API:
   ```bash
   cd server
   npm install
   npm run db:init
   npm run db:migrate
   npm run db:seed
   npm run dev
   ```
4. In another terminal start web:
   ```bash
   cd web
   npm install
   npm run dev
   ```
5. Open http://localhost:5173

API runs at http://localhost:4000. Vite proxies `/api` and `/socket.io` to it.

## Demo accounts
The seed script creates:
- Admin: `admin@nri.edu.in` / `ChangeMe123!`
- Driver: `driver1@nri.edu.in` / `ChangeMe123!`
- Student: `student1@nri.edu.in` / `ChangeMe123!`

Change all demo passwords before sharing the app. Seed data creates 100 buses, one sample route, one backup driver and demo users.

## Main API
- `POST /api/auth/login`
- `GET /api/me`
- `GET /api/buses` (admin/driver/student)
- `POST /api/driver/check-in` (driver)
- `POST /api/driver/location` (driver; broadcasts `bus:location`)
- `POST /api/driver/report-absence` (driver)
- `POST /api/admin/assignments` (admin; assign or replace a driver)
- `GET /api/admin/replacement-requests` (admin)
- `POST /api/driver/replacement-requests/:id/accept` (driver)

## Backup-driver flow
1. Admin schedules a primary and backup driver for a bus.
2. Driver checks in before duty. If absent, admin records the absence (or the future scheduled-duty monitor can do this automatically).
3. The server creates a replacement request for the eligible backup driver.
4. Backup driver accepts; the server changes the active assignment while retaining the same bus ID and route.
5. Student map continues to display the same bus. The UI receives the updated driver assignment.

For safety, this starter requires an admin to trigger absence/replacement. Do not automatically declare a driver absent solely because of one missed GPS ping. Add a configurable grace period and human confirmation for production.

## GPS and map notes
OpenStreetMap tiles are configured using the community tile endpoint for development. For production at college scale, review the tile usage policy and use a suitable OSM tile provider or self-host tiles. Do not bulk-download tiles.

The demo map uses sample coordinates near the college region. Set real route stops and bus coordinates in the database before operational use. A driver's device must grant location permission and keep the driver page active; mobile browsers may throttle background location.

## Production checklist
- Replace demo credentials and `JWT_SECRET`.
- Serve over HTTPS.
- Configure CORS and rate limits.
- Add password reset, account provisioning/import, and MFA for administrators.
- Add route/stop editor, geofencing, ETA engine, notifications, student-to-bus assignment import, and audit UI.
- Add explicit GPS consent, retention/deletion policy, and role-based access reviews.
- Load-test 100 buses with 5–10 second location updates.


## CampusTrack 2.0 implementation notes

### Apply the additive database migration

The local setup applies the migration with `npm run db:migrate` after `npm run db:init` and before `npm run db:seed`. To apply it manually in an existing deployment, run:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f server/migrations/001_campustrack_2.sql
```

This adds in-app notifications, breakdown reports, driver verification/availability, and database safeguards for active trips and replacement requests. The seed command creates driver profile rows for the demo drivers. Existing drivers are intentionally unverified until an administrator verifies them in Driver Management. Only verified and available drivers can accept backup duty.

### Android client

See [mobile/README.md](mobile/README.md). Set `EXPO_PUBLIC_API_URL` to the API host (HTTPS in production), install the Expo dependencies, and build an Android development client. Background GPS requires explicit Android location permissions and a foreground-service notification. It can still be interrupted by force-stop, battery management or network loss.

### Remaining production setup

Configure the production PostgreSQL database, HTTPS API origin, push-notification provider credentials, Google Maps key, Android signing/EAS credentials, backups, privacy policy and Play Console listing. Run database migrations and integration tests in staging before using live student or driver accounts. Never commit secrets.


## Administration features

The admin dashboard includes CSV student import (up to 1,000 rows per upload), student-to-bus assignment, route and stop creation, daily bus/driver assignment, driver verification and availability controls, and breakdown report review. CSV columns are `name,email,password`; optional columns are `phone,busCode`. Excel workbooks should be exported to CSV before import. Route stops are entered as a JSON array with `name`, `latitude`, and `longitude`.

## Production deployment (Railway)

The repository includes a single-container production Dockerfile and `railway.toml`. The container serves the web dashboard and API from one origin, including authenticated Socket.IO. No production credentials are stored in Git.

1. Create a Railway project and add a PostgreSQL service.
2. Deploy this GitHub repository as a service. Use the repository root and the committed `Dockerfile`.
3. Set the service's `DATABASE_URL` to the PostgreSQL service's connection URL.
4. Set `JWT_SECRET` to a long, randomly generated secret. Do not reuse the example value.
5. Generate a public domain. The API uses Railway's `RAILWAY_PUBLIC_DOMAIN` for the same-origin web/socket configuration when `WEB_ORIGIN` is not set.
6. The container runs the base schema and additive migration on startup. Check `/api/health` after deployment.
7. Create the first administrator from the Railway service shell using a one-time password (at least 12 characters):

```bash
BOOTSTRAP_ADMIN_NAME="Transport Administrator" \
BOOTSTRAP_ADMIN_EMAIL="your-admin-email" \
BOOTSTRAP_ADMIN_PASSWORD="use-a-unique-long-password" \
npm run db:bootstrap-admin
```

The bootstrap command never overwrites an existing account. Do not run the demo seed script on the production database.

## Android push notifications and EAS

The Android client registers Expo push tokens with the API. The backend sends replacement-duty alerts through Expo Push Service; device tokens are stored in the `push_tokens` table added by the migration.

Before building Android:

1. Create/link the app to your Expo account with `eas init` from `mobile/`.
2. Set `EXPO_PUBLIC_API_URL` to the deployed HTTPS URL.
3. Set `EXPO_PUBLIC_EAS_PROJECT_ID` to the EAS project ID in the EAS build environment.
4. Configure Android FCM credentials for the EAS project with `eas credentials`. Push notifications require a development/production build and Android notification permission; Expo Go is not sufficient.
5. Build a preview APK with `eas build --platform android --profile preview`; use the production profile for Play Store AAB.

The project ID, FCM credentials, signing keys and Expo account access are intentionally not committed to Git.

## Map tiles

The web dashboard uses Leaflet with OpenStreetMap tiles by default. For college-wide production use, choose a tile provider whose usage terms and quota suit the expected traffic. Set `VITE_TILE_URL` and `VITE_TILE_ATTRIBUTION` as Docker build arguments when building the production image. The mobile screen currently shows the assigned bus coordinates and last-update time; a native map view is a separate remaining UI task.

## Launch safety checks

- Run the GitHub Actions workflow and require all jobs to pass before release.
- Use a staging database and real Android devices to verify background GPS, trip transitions, replacement locking and push delivery.
- Verify all drivers in Driver Management before allowing them to accept replacement duties.
- Import real student, route and stop data only after the college confirms the data format and approves the privacy/retention policy.
- Replace demo passwords and sample coordinates; never expose student or driver accounts to public access until HTTPS, access controls, backups and monitoring are configured.
