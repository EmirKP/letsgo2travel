// Print an opt-in deployment configuration for review only. Do not overwrite
// vercel.json, change plans, provision paid services or contact any provider.
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const path = '/api/cron/refresh-flight-data';
if (!config.crons.some(cron => cron.path === path)) config.crons.push({path, schedule: '*/15 * * * *'});
process.stdout.write(JSON.stringify(config, null, 2) + '\n');
