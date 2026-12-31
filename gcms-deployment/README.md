# Connect GCMS 2000 – managed PostgreSQL staging

This isolated staging application uses Node.js 24 and a Render PostgreSQL database, rather than the previous ephemeral SQLite database.

## Architecture
- Web service: `connect-gcms-2000-v1-staging` in Frankfurt.
- GitHub branch: `gcms-integrated-v1-staging`; application root: `gcms-deployment/`.
- Database: `gcms2000-staging-postgres` (Render PostgreSQL 17 in Frankfurt).
- Database connection: `DATABASE_URL` injected by the Render Blueprint. Keep the connection string in Render only, **never** in GitHub or browser code.
- Bootstrap administrator: `ADMIN_EMAIL` and `ADMIN_PASSWORD` in Render environment variables. Change the temporary password after first sign-in via My account. Password hashes use scrypt, sessions are stored as hashes.
- Health endpoint `/api/health` tests database connectivity.

## Important limits
The free Render database created on 31 December 2026 **expires on 30 January 2027**. It is for staging only and must be upgraded or replaced well before expiration. The free instance does not provide production-grade backups or retention assurances. Existing SQLite and MongoDB user/content data have **not** been migrated. No patient information should ever be added.

## Before launch
Upgrade to a managed database tier with suitable backups and tested restore; confirm costs with the owner before upgrading. Verify membership registration and approval, admin login, moderation, project publishing and replies. Complete Ireland/EU GDPR privacy notices, data minimisation and deletion requests, email verification/password recovery, third-party media policies, advertising moderation and accessibility/security reviews. Do not assign the production domain until reviewed. Avoid keeping live credentials in README or issues.
