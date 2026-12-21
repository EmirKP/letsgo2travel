// Print an opt-in deployment configuration for review only. Do not overwrite
// vercel.json, change plans, provision paid services or contact any provider.
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const path = '/api/cron/refresh-flight-data';
const schedule = '*/15 * * * *';
const existing = config.crons.filter(cron => cron.path === path);
if (existing.length > 1 || (existing.length === 1 && existing[0].schedule !== schedule)) {
  throw new Error('Conflicting flight refresh schedule. Review the existing jobs before preparing a configuration.');
}
if (!existing.length) config.crons.push({path, schedule});
process.stdout.write(JSON.stringify(config, null, 2) + '\n');
