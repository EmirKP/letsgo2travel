// Temporary bridge for the 1.4.4 internal build. Never execute the old bundle.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolveMobilePublicConfig } from './mobile-public-config.mjs';

const manifestPath = 'release-manifest.json';
const projectPath = 'ios/App/App.xcodeproj/project.pbxproj';
const project = readFileSync(projectPath, 'utf8');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const build = 144;
const versions = [...project.matchAll(/\bCURRENT_PROJECT_VERSION = (\d+);/g)];
if (manifest.appVersion !== '1.4.4' || manifest.nativeBuildNumber !== 27 || versions.length !== 6 ||
    versions.some(([, n]) => Number(n) !== manifest.nativeBuildNumber)) {
  throw new Error('Unexpected iOS project or release version');
}

// Only read the previously shipped public client settings verified for this release.
// Pin the exact blob, reject substitutions, and never copy the previous app version.
const path = 'ios/App/App/public/assets/config-D__2ujpB.js';
if (execFileSync('git', ['rev-parse', 'HEAD:' + path], {encoding:'utf8'}).trim() !==
    'd187cacdece260cfd41020d4028997dc27109071') throw new Error('Revalidate mobile settings');
const bundle = execFileSync('git', ['show', 'HEAD:' + path], {encoding:'utf8'});
function field(name) {
  const matches = [...bundle.matchAll(new RegExp('\\b' + name + ':`([^`]+)`', 'g'))];
  if (matches.length !== 1) throw new Error('Missing or ambiguous public mobile setting');
  return matches[0][1];
}
const settings = {
  VITE_API_BASE_URL: 'https://www.letsgo2travel.com.tr',
  VITE_TRAVEL_ASSISTANT_API_BASE_URL: 'https://testflight.letsgo2travel.com.tr',
  VITE_SUPABASE_URL: field('supabaseUrl'),
  VITE_SUPABASE_ANON_KEY: field('supabaseAnonKey'),
  VITE_APPLE_MAPS_TOKEN: field('appleMapsToken'),
  VITE_APPLE_AUTH_ENABLED: 'true',
  L2T_TRIP_REHEARSAL: 'testflight',
};
resolveMobilePublicConfig(settings);
if (process.argv[2] === '--check') {
  console.log('Public settings and iOS 1.4.4 build inputs verified');
} else {
  if (process.argv.length !== 2 || process.env.GITHUB_ACTIONS !== 'true' ||
      !['refs/heads/release/github-temp-ios-144-140', 'refs/heads/release/github-internal-144-140'].includes(process.env.GITHUB_REF)) {
    throw new Error('This build is only for the temporary iOS release');
  }
  writeFileSync(projectPath, project.replace(/\bCURRENT_PROJECT_VERSION = \d+;/g, 'CURRENT_PROJECT_VERSION = ' + build + ';'));
  writeFileSync(manifestPath, JSON.stringify({ ...manifest, nativeBuildNumber: build }, null, 2) + '\n');
  // Pass settings only to the child process. Do not export them into Actions logs.
  for (const args of [['scripts/check-mobile-public-config.mjs'], ['run', 'mobile:prepare:ios']]) {
    execFileSync(args.length === 1 ? process.execPath : 'npm', args,
      { env: { ...process.env, ...settings }, stdio: 'inherit' });
  }
}
