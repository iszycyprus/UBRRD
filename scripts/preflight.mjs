import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const deployMode = process.argv.includes('--deploy');
const stagingMode = process.argv.includes('--staging');
const failures = [];
const warnings = [];
const pass = (message) => console.log(`PASS  ${message}`);
const warn = (message) => { warnings.push(message); console.warn(`WARN  ${message}`); };
const fail = (message) => { failures.push(message); console.error(`FAIL  ${message}`); };

function readJson(relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) { fail(`Missing ${relative}`); return null; }
  try { const parsed = JSON.parse(fs.readFileSync(file, 'utf8')); pass(`${relative} parses as JSON`); return parsed; }
  catch (error) { fail(`${relative} is invalid JSON: ${error.message}`); return null; }
}
function parseEnv(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return [];
    const index = trimmed.indexOf('=');
    return index < 1 ? [] : [[trimmed.slice(0, index).trim(), trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, '')]];
  }));
}

const pkg = readJson('package.json');
const firebase = readJson('firebase.json');
const indexes = readJson('firestore.indexes.json');
const functionsPkg = readJson('functions/package.json');
if (pkg?.engines?.node && Number(process.versions.node.split('.')[0]) < Number(pkg.engines.node)) fail(`Node ${pkg.engines.node}+ required; found ${process.versions.node}`);
else pass(`Node runtime ${process.versions.node}`);
if (firebase?.functions?.source !== 'functions') fail('firebase.json must point Functions to ./functions');
if (firebase?.firestore?.rules !== 'firestore.rules') fail('firebase.json Firestore rules path is unexpected');
if (!Array.isArray(indexes?.indexes)) fail('Firestore indexes must contain an indexes array');
if (functionsPkg?.engines?.node !== '20') warn('Cloud Functions runtime is not set to Node 20; confirm supported runtime before deploy.');

const env = parseEnv(path.join(root, '.env'));
const required = ['VITE_FIREBASE_API_KEY','VITE_FIREBASE_AUTH_DOMAIN','VITE_FIREBASE_PROJECT_ID','VITE_FIREBASE_APP_ID','VITE_FIREBASE_APPCHECK_SITE_KEY'];
if (!fs.existsSync(path.join(root, '.env'))) warn('Root .env is missing; copy .env.example and configure Firebase web values.');
for (const key of required) {
  if (!env[key]) (deployMode || stagingMode ? fail : warn)(`${key} is not configured in root .env`);
  else pass(`${key} configured`);
}
for (const key of Object.keys(env)) {
  if (/CLOUDINARY_API_SECRET|PAYSTACK_SECRET_KEY|SENDGRID_API_KEY|META_WHATSAPP_TOKEN|SMS_API_KEY/i.test(key)) fail(`Secret ${key} must never be stored in a VITE_/frontend environment file.`);
}
if (env.VITE_CLOUDINARY_API_SECRET) fail('VITE_CLOUDINARY_API_SECRET is forbidden.');

const rulesPath = path.join(root, 'firestore.rules');
if (fs.existsSync(rulesPath)) {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  for (const collection of ['operationsTasks','operationsTaskReminders','systemJobs','crmClients','crmLeads','regulatoryFilings','ipMatters','ipSearches','ipAgents','executionInstruments','signingEvidence','clientProfiles','businessProfiles','applicationMessages','quotations','agentRegistry','workflowRules','endpointRateLimits','privacyRequests','securityQaChecks','launchAcceptances','systemSecrets']) {
    const block = new RegExp(`match\\s+/${collection}/\\{[^}]+\\}\\s*\\{([^}]*)\\}`, 'm').exec(rules);
    if (!block) warn(`Could not statically locate a direct-access rule for ${collection}; inspect rules manually.`);
    else if (/allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;/m.test(block[1])) pass(`${collection} direct access is denied by rule`);
    else warn(`${collection} rule needs manual privilege review`);
  }
}

if (stagingMode) {
  const aliasFile = path.join(root, '.firebaserc');
  if (!fs.existsSync(aliasFile)) fail('Missing .firebaserc; copy .firebaserc.example and configure the staging alias.');
  else {
    try {
      const aliases = JSON.parse(fs.readFileSync(aliasFile, 'utf8'));
      const stagingProject = aliases?.projects?.staging;
      if (typeof stagingProject !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(stagingProject) || /your-|placeholder|example/i.test(stagingProject)) fail('The staging alias must contain a real Firebase staging project ID, not a placeholder.');
      else pass(`Staging Firebase alias configured: ${stagingProject}`);
      if (env.VITE_FIREBASE_PROJECT_ID && stagingProject && env.VITE_FIREBASE_PROJECT_ID !== stagingProject) fail('VITE_FIREBASE_PROJECT_ID does not match the .firebaserc staging alias.');
      else if (env.VITE_FIREBASE_PROJECT_ID && stagingProject) pass('Frontend Firebase project matches staging alias');
      const functionsEnvPath = path.join(root, 'functions', `.env.${stagingProject}`);
      if (!fs.existsSync(functionsEnvPath)) fail(`Missing Functions parameter file functions/.env.${stagingProject}`);
      else {
        const functionsEnv = parseEnv(functionsEnvPath);
        for (const key of ['CLOUDINARY_CLOUD_NAME','CLOUDINARY_API_KEY','SENDGRID_FROM_EMAIL','META_WHATSAPP_PHONE_NUMBER_ID','PAYSTACK_CALLBACK_URL']) {
          if (!functionsEnv[key]) fail(`${key} is not configured in functions/.env.${stagingProject}`);
          else pass(`${key} configured for staging Functions`);
        }
        for (const key of Object.keys(functionsEnv)) {
          if (/CLOUDINARY_API_SECRET|PAYSTACK_SECRET_KEY|SENDGRID_API_KEY|META_WHATSAPP_TOKEN|SMS_API_KEY/i.test(key)) fail(`Secret ${key} must be stored in Firebase Secret Manager, not the Functions parameter file.`);
        }
      }
    } catch (error) { fail(`.firebaserc is invalid JSON: ${error.message}`); }
  }
}

if (deployMode || stagingMode) {
  warn('This preflight cannot verify Firebase Secret Manager values, IAM, billing, App Check enforcement, provider sender verification or live project ownership.');
  warn('Run the staging checklist in docs/PHASE-15-DEPLOYMENT-RUNBOOK.md before production deployment.');
}
console.log(`\nPreflight summary: ${failures.length} failure(s), ${warnings.length} warning(s).`);
if (failures.length) process.exitCode = 1;
