// Builds, signs and notarises the macOS downloads, then checks that Gatekeeper accepts them.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const hasCredentials =
  process.env.APPLE_KEYCHAIN_PROFILE ||
  (process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER);
if (!hasCredentials) {
  console.error(
    'Notarisation credentials are missing. Store them once:\n' +
      '  xcrun notarytool store-credentials jaffport-notary\n' +
      'then run:\n' +
      '  APPLE_KEYCHAIN_PROFILE=jaffport-notary npm run release:mac',
  );
  process.exit(1);
}

const run = (file, ...args) => execFileSync(file, args, { stdio: 'inherit' });

run('npm', 'run', 'build');
run(
  'npx',
  'electron-builder',
  '--mac',
  '--publish',
  'never',
  '-c.forceCodeSigning=true',
  '-c.mac.notarize=true',
);

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
console.log(`Checking Jaffport ${version} as Gatekeeper will see it.`);
for (const folder of ['mac-arm64', 'mac']) {
  const app = `release/${folder}/Jaffport.app`;
  run('codesign', '--verify', '--deep', '--strict', app);
  run('xcrun', 'stapler', 'validate', app);
  run('spctl', '--assess', '--type', 'execute', '--verbose', app);
}
