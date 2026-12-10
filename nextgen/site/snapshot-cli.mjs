import { diffSnapshots, snapshotAndCompare } from './snapshot-sync.mjs';
import path from 'node:path';
import { safeDiagnostic } from '../security/diagnostics.mjs';
async function main(){
 const [mode,...args]=process.argv.slice(2);
 if(mode==='diff' && args.length===2){
  process.stdout.write(JSON.stringify(await diffSnapshots(args[0],args[1]),null,2)+'\n');
  return;
 }
 if(mode==='snapshot' && args.length===3){
  const [url,oldDir,newDir]=args;
  // Caller explicitly authorizes archiving and robots policy must be respected.
  process.stdout.write(JSON.stringify(await snapshotAndCompare({url,previousDirectory:oldDir,
   outputDirectory:newDir}),null,2)+'\n');return;
 }
 throw new Error('Usage: node site/snapshot-cli.mjs diff ABSOLUTE_OLD_DIR ABSOLUTE_NEW_DIR | snapshot URL ABSOLUTE_OLD_DIR ABSOLUTE_NEW_DIR');
}
main().catch(e=>{console.error(safeDiagnostic(e));process.exitCode=1});
