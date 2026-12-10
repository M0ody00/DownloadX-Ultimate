import fs from 'node:fs/promises';
import path from 'node:path';
import { mirrorWebsite } from './mirror.mjs';
const config=process.argv[2];
if(!config || !path.isAbsolute(config)){console.error('Usage: node mirror-cli.mjs /absolute/settings.json');process.exit(2);}
try{
 const input=JSON.parse(await fs.readFile(config,'utf8'));
 const result=await mirrorWebsite(input);
 console.log(JSON.stringify({state:'completed',pages:result.pages.length,assets:result.assets.length,bytes:result.bytes}));
}catch(error){console.error(JSON.stringify({state:'error',reason:error.message}));process.exitCode=1;}
