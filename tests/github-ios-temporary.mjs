import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const yaml = createRequire(import.meta.url)('js-yaml');
const text = file => readFileSync(file, 'utf8');
const workflow = yaml.load(text('.github/workflows/ios-144.yml'));
const {ios} = workflow.jobs;
const uploader = text('scripts/github-ios-internal.sh');
const signer = text('scripts/github-ios-sign.sh');
const ref = 'release/github-internal-144-140';

test('only the dedicated branch, repository owner and initial attempt can deliver', () => {
  assert.deepEqual(workflow.on,{push:{branches:[ref]}});
  assert.deepEqual(workflow.permissions,{contents:'read'});
  assert.equal(ios.environment,'ios-internal-144-140');
  assert.match(ios.if, /github\.repository == 'EmirKP\/letsgo2travel'/);
  assert.match(ios.if, /github\.actor == 'EmirKP'/);
  assert.match(ios.if, /github\.triggering_actor == 'EmirKP'/);
  assert.match(ios.if, /github\.run_attempt == '1'/);
  assert.equal(ios['runs-on'], 'macos-26-intel');
  assert.ok(ios.steps.slice(2,6).every(step=>step['timeout-minutes']>0 && step['timeout-minutes']<=15));
  assert.equal(ios.steps[0].with['persist-credentials'],false);
  for (const {uses} of ios.steps) if (uses) assert.match(uses, /^actions\/(checkout|setup-node|setup-python)@[0-9a-f]{40}$/);
});

test('both launches and the complete release suite are mandatory before isolated signing and upload', () => {
  const runs = ios.steps.map(step=>step.run || '').join('\n');
  const indices = ['npm audit --audit-level=high','npm --prefix mobile audit --audit-level=high','npm run test:release',
    'node scripts/github-ios-prepare.mjs','python3 scripts/ios-scene-smoke.py',
    'bash scripts/github-ios-sign.sh','bash scripts/github-ios-internal.sh'].map(s=>runs.indexOf(s));
  assert.ok(indices.every((n,i)=>n>=0 && (!i || n>indices[i-1])));
  assert.doesNotMatch(JSON.stringify(ios.steps.slice(0,-2)),/secrets\./i);
  assert.doesNotMatch(JSON.stringify(ios),/continue-on-error|upload-artifact/);
  assert.doesNotMatch(JSON.stringify(ios.steps.at(-2)),/APP_STORE_CONNECT/);
  assert.doesNotMatch(JSON.stringify(ios.steps.at(-1)),/P12_|PROFILE_BASE64/);
  assert.match(signer,/tr\.com\.letsgo2travel\.app\.FlightActivityWidget/);
  // security cms supplies a non-seekable pipe on macOS. Parse its bytes directly.
  assert.ok(signer.includes('plistlib.loads(sys.stdin.buffer.read())'));
  assert.match(signer,/manageAppVersionAndBuildNumber":false/);
});

test('a local run validates the known public settings without stamping local files', () => {
  const files = ['ios/App/App.xcodeproj/project.pbxproj','release-manifest.json'];
  const previous = files.map(text);
  const check = spawnSync(process.execPath,['scripts/github-ios-prepare.mjs','--check'],{encoding:'utf8'});
  assert.equal(check.status,0);
  assert.doesNotMatch(check.stdout,/https:|eyJ|sb_publishable_/);
  const denied = spawnSync(process.execPath,['scripts/github-ios-prepare.mjs'],{env:{...process.env,GITHUB_ACTIONS:'true',GITHUB_REF:'refs/heads/main'}});
  assert.notEqual(denied.status,0);
  assert.deepEqual(files.map(text),previous);
});

test('all three Release targets preserve the profile ID and use the Apple name for the specifier', () => {
  const exporter = text('scripts/github-ios-export.py');
  assert.ok(signer.includes('print(profile["UUID"])'));
  assert.ok(exporter.includes('profile_ids[target] = profile["UUID"]'));
  assert.ok(exporter.includes('profiles[target] = profile["Name"]'));
  assert.ok(exporter.includes('PROVISIONING_PROFILE = "{profile_ids[target]}"'));
  assert.ok(exporter.includes('PROVISIONING_PROFILE_SPECIFIER = "{profiles[target]}"'));
  assert.ok(exporter.includes('if changed != set(profiles):'));
});

test('the uploader checks all three targets, guards against reusing 144 and performs exactly one upload', () => {
  assert.match(uploader,/TravelShare\.appex/);
  assert.match(uploader,/FlightActivityWidget\.appex/);
  assert.match(uploader,/CFBundleVersion.*"144"/);
  assert.match(uploader,/CFBundleShortVersionString.*"1\.4\.4"/);
  assert.ok(uploader.indexOf('get-latest-testflight-build-number 6798807237') > 0);
  assert.ok(uploader.indexOf('"$latest" -lt 144') < uploader.indexOf('app-store-connect publish'));
  assert.match(uploader,/"\$latest" -lt 144/);
  assert.equal(uploader.match(/app-store-connect publish/g)?.length,1);
  assert.doesNotMatch(uploader,/--(?:testflight|app-store|beta-group|submit|create|expire|cancel)\b/);
  assert.ok(uploader.indexOf('app-store-connect publish') < uploader.indexOf('for attempt'));
  assert.match(uploader,/LETSGO_EXPECTED_TESTFLIGHT_BUILD_NUM=144/);
  assert.match(uploader,/verify-testflight-current\.py/);
});
