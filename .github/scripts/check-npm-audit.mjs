#!/usr/bin/env node
/**
 * AtlasBasket CI Dependency Vulnerability Policy Checker
 *
 * Scans production dependencies (`--omit=dev --audit-level=high`) across all
 * backend, Next.js frontend, and Expo mobile packages using lockfiles.
 *
 * Policy:
 *  - Fail immediately on ANY `critical` vulnerability in any workspace.
 *  - Fail immediately on ANY `high` vulnerability in any workspace EXCEPT the
 *    explicitly reviewed build-time Prisma 6 CLI chain (`prisma` -> `@prisma/config`
 *    -> `deepmerge-ts` / `effect`), which requires a breaking Prisma 7 upgrade.
 *  - Fail if npm registry / audit endpoint is unreachable (do not report false pass).
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const WORKSPACES = [
  'backend',
  'customer-app',
  'sellers-app',
  'admin',
  'delivery-app',
  'customer-mobile-app',
  'seller-mobile-app',
  'delivery-mobile-app',
];

// Only allow build/CLI-only advisories that have no non-breaking fix without Prisma 7 major bump
const APPROVED_BUILD_ONLY_EXCEPTIONS = {
  backend: new Set(['prisma', '@prisma/config', 'deepmerge-ts', 'effect']),
};

let hasBlockingFailure = false;

for (const dir of WORKSPACES) {
  const pkgPath = path.resolve(dir, 'package.json');
  const lockPath = path.resolve(dir, 'package-lock.json');
  if (!fs.existsSync(pkgPath)) {
    console.error(`[AUDIT ERROR] Missing package.json in ${dir}`);
    hasBlockingFailure = true;
    continue;
  }
  if (!fs.existsSync(lockPath)) {
    console.error(`[AUDIT ERROR] Missing package-lock.json in ${dir} (lockfile required for reproducible security scanning)`);
    hasBlockingFailure = true;
    continue;
  }

  console.log(`\n=== Production Dependency Audit: ${dir} ===`);
  let rawJson = '';
  try {
    rawJson = execSync('npm audit --omit=dev --audit-level=high --json', {
      cwd: path.resolve(dir),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    rawJson = err.stdout || '';
    if (!rawJson) {
      console.error(`[AUDIT ERROR] Registry or npm audit failed for ${dir}: ${err.stderr || err.message}`);
      hasBlockingFailure = true;
      continue;
    }
  }

  let report;
  try {
    report = JSON.parse(rawJson);
  } catch {
    console.error(`[AUDIT ERROR] Could not parse npm audit JSON output for ${dir}`);
    hasBlockingFailure = true;
    continue;
  }

  if (report.error) {
    console.error(`[AUDIT ERROR] npm audit error in ${dir}: ${report.error.summary || report.error.code}`);
    hasBlockingFailure = true;
    continue;
  }

  const vulns = report.vulnerabilities || {};
  const allowedSet = APPROVED_BUILD_ONLY_EXCEPTIONS[dir] || new Set();
  const blocking = [];
  const excepted = [];

  for (const [pkg, info] of Object.entries(vulns)) {
    const sev = String(info?.severity || '').toLowerCase();
    if (sev !== 'critical' && sev !== 'high') continue;

    if (sev === 'high' && allowedSet.has(pkg)) {
      excepted.push(`${pkg} (${sev})`);
    } else {
      blocking.push(`${pkg} (${sev})`);
    }
  }

  if (excepted.length > 0) {
    console.log(`[EXCEPTED CLI-ONLY ADVISORIES in ${dir}]: ${excepted.join(', ')}`);
  }

  if (blocking.length > 0) {
    console.error(`[FAIL] Blocking critical/high vulnerabilities in ${dir}: ${blocking.join(', ')}`);
    hasBlockingFailure = true;
  } else {
    console.log(`[PASS] ${dir}: 0 blocking critical/high production vulnerabilities.`);
  }
}

if (hasBlockingFailure) {
  console.error('\nDependency vulnerability policy check FAILED.');
  process.exit(1);
}

console.log('\nAll workspaces passed AtlasBasket dependency vulnerability policy.');
