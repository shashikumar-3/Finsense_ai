# FinSense AI – Deployment Roadmap

## Deployment Strategy

**Hosting Architecture:**
- Frontend: Cloudflare Pages
- Node.js Backend: Render
- Python Backend: Render
- Database: Supabase PostgreSQL
- Vector Database: ChromaDB (with persistent storage)
- Market Data: Yahoo Finance
- AI Integration: Gemini API

**Approach:** Start with free hosting, validate the application, and upgrade infrastructure when required.

---

## Phase 1 – Manual Testing (Current Phase)

- [ ] Complete manual testing of all modules.
- [ ] Verify authentication and authorization.
- [ ] Test portfolio BUY/SELL transactions and P&L calculations.
- [ ] Verify holdings, goals and financial calculations.
- [ ] Test AI analysis and RAG functionality.
- [ ] Verify database operations and RLS policies.
- [ ] Fix confirmed bugs and run regression tests.
- [ ] Ensure existing functionality is not broken by fixes.

**Exit Criteria:** All critical features work correctly and regression tests pass.

## Phase 2 – Deployment Preparation

- [ ] Review project structure and deployment requirements.
- [ ] Verify production build commands for frontend and backend.
- [ ] Configure environment variables.
- [ ] Remove hardcoded localhost URLs.
- [ ] Verify API configurations and CORS.
- [ ] Verify production database connectivity.
- [ ] Review ChromaDB persistence and backup strategy.
- [ ] Ensure secrets are not exposed in GitHub.

**Exit Criteria:** All services are ready for cloud deployment.

## Phase 3 – Staging Deployment

- [ ] Deploy React + Vite frontend to Cloudflare Pages.
- [ ] Deploy Node.js backend to Render.
- [ ] Deploy Python backend to Render.
- [ ] Connect Supabase PostgreSQL.
- [ ] Configure ChromaDB persistence.
- [ ] Configure Gemini and Yahoo Finance integrations.
- [ ] Connect frontend and backend services.
- [ ] Verify health-check endpoints.

**Exit Criteria:** All services communicate successfully in the cloud.

## Phase 4 – Production Environment Testing

- [ ] Test all features on the deployed application.
- [ ] Verify multiple-user access and data isolation.
- [ ] Test portfolio and transaction calculations.
- [ ] Test AI analysis and RAG retrieval.
- [ ] Verify market-data timestamps and caching.
- [ ] Test server restarts and recovery.
- [ ] Check API response times and resource usage.
- [ ] Verify authentication, RLS and security.
- [ ] Fix deployment-specific issues and repeat regression testing.

**Exit Criteria:** Application is stable in the actual hosting environment.

## Phase 5 – Public Beta Launch

- [ ] Configure custom domain (optional).
- [ ] Enable HTTPS.
- [ ] Set up production environment variables.
- [ ] Configure production database and backups.
- [ ] Deploy the verified release.
- [ ] Share the application with a limited group of users.
- [ ] Collect feedback and monitor errors.
- [ ] Track hosting usage and API limits.

**Exit Criteria:** Public beta is accessible and functioning reliably.

## Phase 6 – Maintenance and Continuous Improvement

- [ ] Monitor application logs and server performance.
- [ ] Fix reported bugs.
- [ ] Test fixes locally before deployment.
- [ ] Verify changes in staging before production release.
- [ ] Maintain deployment rollback capability.
- [ ] Keep database backups and recovery procedures.
- [ ] Optimize performance as user traffic increases.
- [ ] Upgrade hosting when free-tier limitations become restrictive.
- [ ] Evaluate better market-data providers when real-time updates become necessary.

---

## Deployment Rules

1. Never modify working business logic unnecessarily during deployment.
2. Never deploy untested changes directly to production.
3. Always run regression tests after bug fixes.
4. Keep staging and production environments separate.
5. Never expose API keys, service-role keys or database credentials.
6. Maintain backups before database migrations.
7. If a deployment breaks production, roll back to the last stable release.
8. Upgrade infrastructure based on actual usage and performance, not assumptions.

**Final Goal:** Deploy a stable, secure and scalable FinSense AI application that can be accessed publicly and improved continuously without compromising existing functionality.