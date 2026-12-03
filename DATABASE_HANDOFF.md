# SAMCOS self-hosted application foundation

## What is implemented

- Same-origin Node/Express API and PostgreSQL migration; the API serves the static site so browser sessions and CSRF protection share one origin.
- Passwords use Argon2id. Sessions use random bearer values stored only as SHA-256 hashes, short expiry, `HttpOnly`, `SameSite=Strict` cookies, and `Secure` cookies in production.
- Mutating requests require a same-origin check and a double-submit CSRF token. Login, general API traffic, and membership applications are rate limited.
- Staff roles are checked in the API. Staff must enroll a TOTP authenticator before using staff routes; MFA secrets and membership-application profile fields are encrypted with an application key.
- Admins are bootstrapped locally by a CLI. Staff/member account invitations are one-time, hashed, expire in 48 hours, and are displayed once for delivery through a separately approved channel.
- Membership applications remain pending until an officer records phone verification and approves. Approval creates a member and an activation invitation in one database transaction.
- Payment verification, savings withdrawal approval, solar allocation and tracking, and ledger posting are server-side. Verified payments create a receipt and balanced journal atomically. Duplicate normalized cleared bank references are prevented in PostgreSQL.
- Journal lines and audit records are immutable. PostgreSQL deferred triggers reject journals that do not balance. A different authorized staff account is required for payment verification, withdrawal approval, solar allocation review, and loan disbursement.
- Member portal reads are scoped to the signed-in member; staff data is filtered by their role. API responses are not cached by the service worker.
- The production bundle no longer loads or includes the in-memory demo workflow store.
- Docker configuration uses separate restricted runtime and migration database roles. The application is bound to localhost for a later reverse-proxy/TLS setup.

## Keep this local and unhosted

Nothing has been hosted, no PostgreSQL instance has been created, and no credentials or real member data have been supplied. This workspace has no Docker or PostgreSQL executable available, so database migrations and live API integration could not be run here.

## Public informational preview on Render

The Render configuration in `render.yaml` publishes only the static website, not the Node API or a database. The preview build offers member and admin dashboard demos with synthetic data; demo actions are held in browser memory only and do not send requests or change real records. Real sign-in, membership applications, and financial activity remain unavailable. Do not use this preview for onboarding or financial activity.

To publish it, first place this project in a private GitHub repository controlled by SAMCOS, then connect that repository in Render and create a Blueprint instance using `render.yaml`. The service uses Render's temporary `onrender.com` address and has automatic deploys disabled so changes are not published without an explicit deploy. Render account authorization and repository connection must be completed by an authorized SAMCOS owner; do not share access tokens in chat.

The public preview is not the complete platform. The API, PostgreSQL, secure uploads, and production workflows require separate setup and validation before member or staff use.

To start a local containerized instance later, install Docker Desktop and create a local `.env` from `.env.example`. Generate your own unique passwords and encryption key in a local terminal; do not send them in chat or commit `.env`:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Use separate URL-safe values for `POSTGRES_PASSWORD`, `DATABASE_OWNER_PASSWORD`, and `POSTGRES_APP_PASSWORD`; use the Base64 value for `APP_ENCRYPTION_KEY`. Preserve the encryption key securely: losing or changing it makes encrypted MFA/profile fields unreadable. Set the local `APP_ORIGIN` to `http://localhost:3000`.

Then, from the project directory:

```powershell
docker compose --profile migrate run --build --rm migrate
docker compose up --build -d db app
docker compose exec app node server/create-admin.js administrator@example.org
```

The CLI prompts for the initial admin password without echoing it. Sign in at `http://localhost:3000` and enroll an authenticator before using staff features. The database starts empty; there are no seeded member balances, solar prices, bank instructions, or credentials.

## Not ready for real member onboarding or financial use yet

Do not treat the current app as production-ready. Before inviting real users or posting real money, SAMCOS must complete and test the following:

1. Choose and formally approve membership, savings, share-value, withdrawal, solar pricing, and loan policies. No solar products are seeded. Loan approval/disbursement is deliberately disabled until approved loan terms, charges, and repayment schedule rules are implemented; no interest or repayment policy is assumed.
2. Provide an approved mail/SMS service and workflows for invitation delivery, member account recovery, email verification, and actual phone verification. Current invitation tokens require secure manual delivery.
3. Configure private document storage, malware scanning, retention/deletion rules, and access logging. The public application does not accept or store identity files.
4. Implement authorized journal reversals/adjustments, reconciliation, refunds, and full loan repayments; the current ledger refuses edits but has no reversal workflow.
5. Configure HTTPS termination, backups and restore drills, monitoring/alerts, secret rotation, data retention and privacy controls under the Nigeria Data Protection Act 2023; carry out an independent security review and role/authorization testing.
6. Conduct database-backed integration and end-to-end testing against the intended deployment environment, including concurrent bank-reference checks, account recovery, staff offboarding, session revocation, and failure recovery.

## Main implementation files

- `server/index.js`: API, authentication, sessions, MFA, authorization and workflow routes.
- `server/migrations/001_initial.sql`: PostgreSQL users, roles, membership, sessions, accounts, journals, workflows and constraints.
- `server/create-admin.js`: one-time local bootstrap for the first admin.
- `server-client.js` and `server-portal.js`: browser API client and authenticated portal views.
- `docker-compose.yml`, `Dockerfile`, `db/`: local container and least-privilege database setup. These files prepare for deployment but do not deploy.
