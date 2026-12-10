// Crash-safe scheduler state storage. Files belong to DownloadX, not the user.
// Each write uses an exclusive unique temporary file, fsync and atomic rename.
import fsp from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';

export async function saveSchedulerState(file,state){
 if(!path.isAbsolute(file))throw new Error('ABSOLUTE_STATE_FILE_REQUIRED');
 const temp=`${file}.swap-${process.pid}-${randomUUID()}`;
 let handle;
 try {
  handle=await fsp.open(temp,'wx',0o600);
  await handle.writeFile(JSON.stringify(state,null,2));
  await handle.sync();
  await handle.close();handle=null;
  await fsp.rename(temp,file);
  // Directory fsync improves power-failure durability on POSIX. On Windows
  // directory handles may reject sync, but the file was already flushed.
  try {const directory=await fsp.open(path.dirname(file),'r');
   try{await directory.sync();}finally{await directory.close();}
  }catch{/*Best effort directory durability; atomic file rename already succeeded.*/}
 }finally{
  if(handle)await handle.close();
  // Remove only a temp file owned by this invocation, never user documents.
  await fsp.rm(temp,{force:true}).catch(()=>{});
 }
}
const dateOrNull=x=>x==null || (typeof x==='string' && Number.isFinite(Date.parse(x)));
export function validateSchedulerState(plan,state){
 if(!state||state.version!==1||!state.jobs||typeof state.jobs!=='object'||Array.isArray(state.jobs))
  throw new Error('SCHEDULER_STATE_INVALID_SCHEMA');
 for(const job of plan.jobs){
  const s=state.jobs[job.id];
  if(!s||!Number.isInteger(s.runs)||s.runs<0||s.runs>job.maxRuns||
    !Number.isInteger(s.failures)||s.failures<0||s.failures>5||
    !['scheduled','running','finished'].includes(s.status)||
    !dateOrNull(s.nextAt)||!dateOrNull(s.slotAt))
   throw new Error('SCHEDULER_STATE_CORRUPT: review preserved state file');
  if(s.status==='scheduled' && (s.nextAt==null||s.slotAt==null))
   throw new Error('SCHEDULER_STATE_SCHEDULE_MISSING');
 }
 return state;
}
export async function loadSchedulerState(file,plan,makeInitialState){
 try {
  const stat=await fsp.stat(file);
  if(stat.size>5*1024*1024)throw new Error('SCHEDULER_STATE_TOO_LARGE');
  return validateSchedulerState(plan,JSON.parse(await fsp.readFile(file,'utf8')));
 }catch(err){
  if(err.code==='ENOENT')return makeInitialState(plan);
  throw err;
 }
}
