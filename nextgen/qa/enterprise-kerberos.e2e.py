"""Isolated MIT Kerberos realm, GSSAPI proxy and real DownloadX transfer.
Requires Ubuntu's krb5-kdc, krb5-admin-server, krb5-user, python3-gssapi and curl.
No system realm config is modified; all identities and data are disposable fixtures.
"""
import base64
import hashlib
import http.server
import json
import os
import pathlib
import select
import socket
import socketserver
import subprocess
import tempfile
import threading
import time
import sys

ROOT=pathlib.Path(__file__).resolve().parents[1]
DATA=b"downloadx-kerberos-fixture:"*4096
REALM="DX.TEST"
CLIENT="fixture-user@"+REALM
PROXY_HOST="dx-proxy.localhost"
SERVICE="HTTP/"+PROXY_HOST+"@"+REALM

def cmd(args, env, input=None):
    return subprocess.run(args,env=env,input=input,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=20)

class Origin(http.server.BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    def do_HEAD(self): self.respond(False)
    def do_GET(self): self.respond(True)
    def respond(self, body):
        if self.headers.get("Proxy-Authorization"):
            self.send_error(400)
            return
        self.server.requests+=1
        import re
        m=re.fullmatch(r"bytes=(\d+)-(\d+)",self.headers.get("Range",""))
        a,b=map(int,m.groups()) if m else (0,len(DATA)-1)
        if not 0<=a<=b<len(DATA):
            self.send_error(416)
            return
        self.send_response(206 if m else 200)
        self.send_header("ETag",'"dx-kerberos"')
        self.send_header("Content-Length",str(b-a+1))
        if m:self.send_header("Content-Range",f"bytes {a}-{b}/{len(DATA)}")
        self.end_headers()
        if body:self.wfile.write(DATA[a:b+1])
    def log_message(self,*_):pass

class Proxy(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(15)
        context=None
        for _ in range(4):
            request=self.rfile.readline(8192)
            if not request:return
            if request.decode("ascii").strip()!=f"CONNECT 127.0.0.1:{self.server.origin.server_port} HTTP/1.1":
                self.wfile.write(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");return
            headers={}
            for _ in range(80):
                line=self.rfile.readline(65536)
                if line in (b"\r\n",b""):break
                key,value=line.split(b":",1)
                headers[key.lower()]=value.strip()
            value=headers.get(b"proxy-authorization",b"")
            if not value.lower().startswith(b"negotiate "):
                self.server.challenges+=1
                self.wfile.write(b"HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Negotiate\r\nContent-Length: 0\r\nConnection: keep-alive\r\n\r\n")
                self.wfile.flush();continue
            try:
                if context is None:context=gssapi.SecurityContext(creds=self.server.creds,usage="accept")
                token=context.step(base64.b64decode(value.split(b" ",1)[1],validate=True))
                if not context.complete:
                    challenge=b"Negotiate"+(b" "+base64.b64encode(token) if token else b"")
                    self.wfile.write(b"HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: "+challenge+b"\r\nContent-Length: 0\r\n\r\n")
                    self.wfile.flush();continue
                if str(context.initiator_name)!=CLIENT:
                    raise RuntimeError("Unexpected fixture identity")
            except Exception as error:
                # Fixture-only diagnostics: never print any authorization header or ticket.
                print("KERBEROS_FIXTURE_ACCEPT_ERROR",type(error).__name__,str(error)[:240],file=sys.stderr,flush=True)
                self.wfile.write(b"HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");return
            self.server.authenticated+=1
            upstream=socket.create_connection(("127.0.0.1",self.server.origin.server_port),timeout=15)
            try:
                headers=b"HTTP/1.1 200 Connection Established\r\n"
                if token:headers+=b"Proxy-Authenticate: Negotiate "+base64.b64encode(token)+b"\r\n"
                self.wfile.write(headers+b"\r\n");self.wfile.flush()
                while True:
                    ready,_,_=select.select([self.request,upstream],[],[],15)
                    if not ready:return
                    for source in ready:
                        data=source.recv(65536)
                        if not data:return
                        (upstream if source is self.request else self.request).sendall(data)
            finally:upstream.close()
            return

class Threaded(socketserver.ThreadingTCPServer):
    allow_reuse_address=True
    daemon_threads=True

with tempfile.TemporaryDirectory(prefix="dx-kerberos-") as tmp:
    d=pathlib.Path(tmp)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    config=d/"krb5.conf";profile=d/"kdc.conf"
    config.write_text(f"""[libdefaults]
 default_realm = {REALM}
 dns_lookup_kdc = false
 dns_lookup_realm = false
 rdns = false
 dns_canonicalize_hostname = false
 qualify_shortname = ""
 udp_preference_limit = 1
[domain_realm]
 {PROXY_HOST} = {REALM}
 .localhost = {REALM}
[realms]
 {REALM} = {{
  kdc = 127.0.0.1:{port}
 }}
""")
    profile.write_text(f"""[kdcdefaults]
 kdc_ports = {port}
 kdc_tcp_ports = {port}
[realms]
 {REALM} = {{
  database_name = {d}/principal
  key_stash_file = {d}/stash
  acl_file = {d}/kadm5.acl
  max_life = 1h
 }}
""")
    env=dict(os.environ,KRB5_CONFIG=str(config),KRB5_KDC_PROFILE=str(profile),
             KRB5CCNAME="FILE:"+str(d/"ccache"),KRB5_KTNAME="FILE:"+str(d/"service.keytab"))
    cmd(["/usr/sbin/kdb5_util","-r",REALM,"create","-s","-P","fixture-master-only"],env)
    cmd(["/usr/sbin/kadmin.local","-r",REALM,"-q",f"addprinc -pw fixture-user-only {CLIENT}"],env)
    cmd(["/usr/sbin/kadmin.local","-r",REALM,"-q",f"addprinc -randkey {SERVICE}"],env)
    cmd(["/usr/sbin/kadmin.local","-r",REALM,"-q",f"ktadd -k {d}/service.keytab {SERVICE}"],env)
    kdc=subprocess.Popen(["/usr/sbin/krb5kdc","-n","-r",REALM,"-P",str(d/"kdc.pid")],
                         env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    origin=proxy=None
    try:
        for _ in range(20):
            if kdc.poll() is not None:raise RuntimeError("Fixture KDC exited")
            try:
                cmd(["/usr/bin/kinit",CLIENT],env,b"fixture-user-only\n");break
            except subprocess.CalledProcessError:time.sleep(.25)
        else:raise RuntimeError("Fixture Kerberos ticket unavailable")
        os.environ.update({k:env[k] for k in ("KRB5_CONFIG","KRB5_KDC_PROFILE","KRB5CCNAME","KRB5_KTNAME")})
        cmd(["/usr/bin/kvno",SERVICE],env)
        # Import only after selecting the isolated realm and ticket cache.
        import gssapi
        creds=gssapi.Credentials(name=gssapi.Name(SERVICE,name_type=gssapi.NameType.kerberos_principal),usage="accept",store={"keytab":str(d/"service.keytab")})
        # Verify service principal and ticket independently, before exercising curl.
        initiator=gssapi.SecurityContext(name=gssapi.Name("HTTP@"+PROXY_HOST,name_type=gssapi.NameType.hostbased_service),usage="initiate",mech=gssapi.OID.from_int_seq("1.3.6.1.5.5.2"))
        acceptor=gssapi.SecurityContext(creds=creds,usage="accept")
        response=acceptor.step(initiator.step())
        if response:initiator.step(response)
        assert acceptor.complete and str(acceptor.initiator_name)==CLIENT
        print("KERBEROS_FIXTURE_PRINCIPAL_PASS",flush=True)
        origin=http.server.ThreadingHTTPServer(("127.0.0.1",0),Origin);origin.requests=0
        proxy=Threaded(("127.0.0.1",0),Proxy);proxy.creds=creds;proxy.origin=origin;proxy.authenticated=0;proxy.challenges=0
        for server in (origin,proxy):threading.Thread(target=server.serve_forever,daemon=True).start()
        env.update(DX_PROXY="http://"+PROXY_HOST+":"+str(proxy.server_address[1]),
                   DX_ORIGIN="http://127.0.0.1:"+str(origin.server_port)+"/file",
                   DX_OUTPUT=str(d/"result.bin"),DX_HASH=hashlib.sha256(DATA).hexdigest())
        script="""import assert from 'node:assert/strict';
import {downloadFile} from './engine/lib/downloader.mjs';
const r=await downloadFile({url:process.env.DX_ORIGIN,output:process.env.DX_OUTPUT,concurrency:2,
chunkBytes:32768,expectedSha256:process.env.DX_HASH,timeoutMs:15000,
advancedTransport:{mode:'enterprise',curlPath:'/usr/bin/curl',proxyUrl:process.env.DX_PROXY,
proxyAuth:'negotiate',useDefaultCredentials:true}});
assert.ok(r.bytes>0);"""
        run=subprocess.run(["node","--input-type=module"],input=script.encode(),cwd=ROOT,env=env,timeout=90)
        if run.returncode:raise RuntimeError(f"DownloadX Kerberos transfer failed: challenges={proxy.challenges} accepted={proxy.authenticated}")
        assert (d/"result.bin").read_bytes()==DATA
        assert proxy.authenticated==origin.requests and proxy.authenticated>=3
        print("REAL_KERBEROS_SPNEGO_PASS",json.dumps({"bytes":len(DATA),"authenticatedTunnels":proxy.authenticated,"sha256Verified":True}))
    finally:
        for server in (proxy,origin):
            if server:server.shutdown();server.server_close()
        kdc.terminate()
        try:kdc.wait(timeout=5)
        except subprocess.TimeoutExpired:kdc.kill();kdc.wait()
