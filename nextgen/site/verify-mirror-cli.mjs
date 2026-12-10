import { verifyMirror } from './verify-mirror.mjs';
try {
  const result=await verifyMirror(process.argv[2],{expectedReportSha256:process.argv[3]});
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
  if(!result.ok)process.exitCode=1;
}catch(error){process.stderr.write(JSON.stringify({ok:false,error:error.code||error.message})+'\n');process.exitCode=1;}
