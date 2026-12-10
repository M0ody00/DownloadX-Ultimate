import { localBenchmark } from './measure.mjs';
// No arbitrary URLs or file paths: benchmarks use an ephemeral loopback server only.
const args=Object.fromEntries(process.argv.slice(2).map(x=>x.split('=',2)));
const bytes=args['--bytes']?Number(args['--bytes']):4*1024*1024;
const rounds=args['--rounds']?Number(args['--rounds']):2;
const concurrency=args['--workers']?Number(args['--workers']):4;
try{console.log(JSON.stringify(await localBenchmark({bytes,rounds,concurrency,compareDynamic:args['--dynamic']==='true'}),null,2));}
catch(e){console.error(JSON.stringify({error:e.message}));process.exitCode=1;}
