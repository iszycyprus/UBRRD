import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  evaluateLaunchReadiness,
  requiredQaDrillTypes,
  sanitizeLaunchAcceptanceInput
} from "../functions/lib/launchReadiness.js";

const root = path.resolve(import.meta.dirname, "..");

test("evaluateLaunchReadiness reports readyForProductionSignoff only when all checks pass", () => {
  const incomplete = evaluateLaunchReadiness({
    activeStaffCount: 1,
    superAdminCount: 1,
    persistedCatalogCount: 2,
    verifiedCatalogCount: 1,
    verifiedAgentCount: 0,
    cloudinaryConfigured: true,
    paystackConfigured: false,
    emailConfigured: true,
    whatsappConfigured: false,
    smsConfigured: false,
    passedDrillTypes: ["firestore_restore_drill"]
  });
  assert.equal(incomplete.readyForProductionSignoff, false);
  assert.ok(incomplete.passedCount < incomplete.totalCount);

  const complete = evaluateLaunchReadiness({
    activeStaffCount: 2,
    superAdminCount: 1,
    persistedCatalogCount: 18,
    verifiedCatalogCount: 18,
    verifiedAgentCount: 2,
    cloudinaryConfigured: true,
    paystackConfigured: true,
    emailConfigured: true,
    whatsappConfigured: true,
    smsConfigured: true,
    passedDrillTypes: [...requiredQaDrillTypes]
  });
  assert.equal(complete.readyForProductionSignoff, true);
  assert.equal(complete.passedCount, complete.totalCount);
});

test("sanitizeLaunchAcceptanceInput normalizes environment and trims fields", () => {
  const normalized = sanitizeLaunchAcceptanceInput({
    targetEnvironment: "production",
    signoffOwner: "  Jane Doe  ",
    releaseVersion: " 1.2.0 ",
    domainUrl: " https://portal.oneume.com ",
    notes: "  All checks passed  "
  });
  assert.deepEqual(normalized, {
    targetEnvironment: "production",
    signoffOwner: "Jane Doe",
    releaseVersion: "1.2.0",
    domainUrl: "https://portal.oneume.com",
    notes: "All checks passed"
  });

  const fallback = sanitizeLaunchAcceptanceInput({
    targetEnvironment: "unknown",
    signoffOwner: "Admin",
    notes: "Staging sign-off"
  });
  assert.equal(fallback.targetEnvironment, "staging");
  assert.equal(fallback.releaseVersion, "phase-25");
});

test("netlify.toml includes security headers and vite.config.ts configures manualChunks", () => {
  const netlify = fs.readFileSync(path.join(root, "netlify.toml"), "utf8");
  assert.match(netlify, /X-Frame-Options = "DENY"/);
  assert.match(netlify, /X-Content-Type-Options = "nosniff"/);
  assert.match(netlify, /Referrer-Policy = "strict-origin-when-cross-origin"/);

  const vite = fs.readFileSync(path.join(root, "vite.config.ts"), "utf8");
  assert.match(vite, /manualChunks/);
  assert.match(vite, /firebase/);
});
