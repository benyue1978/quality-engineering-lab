# Iteration 1 Local and CI Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Run expected failures before behavior changes and verify each layer with its normal entry point.

**Goal:** Implement the health-only stack, validate development and full Compose locally, and pass GitHub Actions on the review branch.

**Architecture:** Vite and Nginx forward same-origin health requests to Fastify. Drizzle reads a marker initialized in PostgreSQL before the API starts. GitHub Actions uses the same repository commands as local verification.

**Tech stack:** Node.js, pnpm, TypeScript, React, Vite, Fastify, PostgreSQL, Drizzle, Vitest, Playwright, and Docker Compose.

## Chunk 1: Workspace and health contract

- [x] Create the root workspace configuration and the four package manifests. Pin the toolchain and check in the shared lockfile.
- [x] In `frontend/`, write failing component checks for loading, success, and unavailable states. Implement the page, Vite proxy, and Nginx build. Run the frontend component tests and production build.
- [x] In `backend/`, write failing Fastify tests for the HTTP 200 and 503 contract. Implement the exposed route and inject a bounded database probe. Run the backend tests and build.
- [x] In `database/`, write integration tests for fresh initialization and repeated migration/seed. Add the Drizzle schema, migration, and initialization commands. Execute on disposable PostgreSQL.

## Chunk 2: Compose, test runner, and CI

- [x] Implement `compose.yaml` with healthy PostgreSQL, successful db-init, ready API, and healthy Nginx. Add a separate disposable fault-test environment.
- [x] Implement Playwright API and browser tests in `testing/` for the public contract and the real same-origin proxy. Add safe cloud-targetable smoke selection and configure HTML, JUnit, and Allure reporting.
- [x] Document startup and test entry points in `README.md`. Verify the Vite development server and Compose independently, including failure and recovery checks.
- [x] Add GitHub Actions branch and PR validation. Reuse root commands and upload test reports and diagnostics on failures.

## Review boundary

Stop after local validation and GitHub Actions pass. Vercel and Railway deployment, their cloud gates, and branch rules activation require the user's review.
