import fs from 'node:fs/promises';
import { downloadFile } from './lib/downloader.mjs';

// Invoke with one JSON config file. Never accept plaintext credentials on the command line.
const file = process.argv[2];
if (!file) {
  console.error('Usage: node cli.mjs absolute-private-config.json');
  process.exit(2);
}
const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());
try {
  const options = JSON.parse(await fs.readFile(file, 'utf8'));
  const result = await downloadFile({ ...options, signal: controller.signal },
    info => process.stdout.write(JSON.stringify(info) + '\n'));
  process.stdout.write(JSON.stringify({ state: 'success', bytes: result.bytes }) + '\n');
} catch (err) {
  console.error(JSON.stringify({ state: 'failed', reason: err.message }));
  process.exitCode = controller.signal.aborted ? 130 : 1;
}
