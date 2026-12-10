// Minimal SOCKS5 CONNECT transport (RFC 1928, optional RFC 1929 auth).
// Uses remote DNS for hostnames. Never falls back to a direct connection.
import net, { isIP } from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';

function exact(socket, length) {
  return new Promise((resolve, reject) => {
    function cleanup() {
      socket.removeListener('readable', read);
      socket.removeListener('error', fail);
      socket.removeListener('close', closed);
    }
    function fail(e){cleanup();reject(e);}
    function closed(){fail(new Error('SOCKS5_CONNECTION_CLOSED'));}
    function read(){
      if(socket.readableLength<length)return;
      const data=socket.read(length);
      if(data===null)return;
      cleanup();resolve(data);
    }
    socket.on('readable',read);
    socket.once('error',fail);
    socket.once('close',closed);
    read();
  });
}
function addressBytes(host){
  const ip=isIP(host);
  if(ip===4)return Buffer.from([1,...host.split('.').map(Number)]);
  if(ip===6){
    // IP literals can be passed as remote name to avoid local DNS; servers may
    // choose ATYP=3 for this form; users can pass DNS hostname for standard use.
    const bytes=Buffer.from(host,'utf8');
    if(bytes.length>255)throw new Error('SOCKS5_HOSTNAME_TOO_LONG');
    return Buffer.concat([Buffer.from([3,bytes.length]),bytes]);
  }
  const domain=Buffer.from(host,'utf8');
  if(!domain.length||domain.length>255)throw new Error('SOCKS5_HOSTNAME_INVALID');
  return Buffer.concat([Buffer.from([3,domain.length]),domain]);
}
export async function openSocks5(proxy, host, port, { timeoutMs=30000 }={}){
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('SOCKS5_INVALID_DESTINATION_PORT');
  const socket=net.connect({host:proxy.url.hostname,port:Number(proxy.url.port)||1080});
  socket.setTimeout(timeoutMs,()=>socket.destroy(new Error('SOCKS5_TIMEOUT')));
  try {
    await new Promise((resolve,reject)=>{
      if(socket.readyState==='open')return resolve();
      socket.once('connect',resolve);socket.once('error',reject);
    });
    socket.pause();
    const hasAuth=proxy.username!==null;
    socket.write(Buffer.from([5,1,hasAuth?2:0]));
    const method=await exact(socket,2);
    if(method[0]!==5||method[1]==255||method[1]!==(hasAuth?2:0))throw new Error('SOCKS5_AUTH_METHOD_REJECTED');
    if(hasAuth){
      const user=Buffer.from(proxy.username,'utf8'),pass=Buffer.from(proxy.password,'utf8');
      if(!user.length||user.length>255||pass.length>255)throw new Error('SOCKS5_AUTH_LENGTH_INVALID');
      socket.write(Buffer.concat([Buffer.from([1,user.length]),user,Buffer.from([pass.length]),pass]));
      const reply=await exact(socket,2);
      if(reply[0]!==1||reply[1]!==0)throw new Error('SOCKS5_AUTH_REFUSED');
    }
    const address=addressBytes(host);
    socket.write(Buffer.concat([Buffer.from([5,1,0]),address,Buffer.from([port>>8,port&255])]));
    const result=await exact(socket,4);
    if(result[0]!==5||result[2]!==0||result[1]!==0)throw new Error('SOCKS5_CONNECT_REFUSED_CODE_'+result[1]);
    if(result[3]===1)await exact(socket,6);
    else if(result[3]===4)await exact(socket,18);
    else if(result[3]===3){const nameLen=(await exact(socket,1))[0];await exact(socket,nameLen+2);}
    else throw new Error('SOCKS5_INVALID_RESPONSE');
    socket.setTimeout(0);
    return socket;
  } catch(error){socket.destroy();throw error;}
}

function connectAgent(proxy,options,done,secure,timeoutMs,tlsOptions){
  const host=options.hostname||options.host,port=Number(options.port)|| (secure?443:80);
  openSocks5(proxy,host,port,{timeoutMs}).then(socket=>{
    if(!secure){done(null,socket);return;}
    const secureSocket=tls.connect({socket,
      servername:isIP(host)?'':(options.servername||host),
      ...tlsOptions});
    secureSocket.once('secureConnect',()=>done(null,secureSocket));
    secureSocket.once('error',error=>{secureSocket.destroy();done(error);});
  },done);
}
export class Socks5HttpAgent extends http.Agent {
  constructor({proxy,timeoutMs,concurrency=6}){
    super({keepAlive:true,maxSockets:concurrency+2});
    this.proxy=proxy;this.timeoutMs=timeoutMs;
  }
  createConnection(options,callback){connectAgent(this.proxy,options,callback,false,this.timeoutMs,{});}
}
export class Socks5HttpsAgent extends https.Agent {
  constructor({proxy,timeoutMs,concurrency=6,tlsOptions={}}){
    super({keepAlive:true,maxSockets:concurrency+2});
    this.proxy=proxy;this.timeoutMs=timeoutMs;this.tlsOptions=tlsOptions;
  }
  createConnection(options,callback){connectAgent(this.proxy,options,callback,true,this.timeoutMs,this.tlsOptions);}
}
