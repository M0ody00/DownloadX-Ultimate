# Advanced connectivity (opt-in)
 
The standard Node HTTP/1.1 and HTTP/2 transport stays the default. All options below are supplied by trusted local application configuration through the existing stdin bridge, not by a website or an extension message.

## HTTP/3
Pass advancedTransport with mode "http3" and curlPath set to an absolute, trusted curl executable with the HTTP3 feature. An optional absolute caFile selects a trusted CA bundle. The engine requires genuine HTTP/3 and direct HTTPS; it never silently reports HTTP/1.1 as QUIC. No binary is downloaded by the engine. Standard transport remains available by omitting advancedTransport.

## Enterprise proxy
Pass advancedTransport with mode "enterprise", an absolute curlPath, and either proxyUrl (explicit HTTP(S) proxy) or useSystemProxy:true (Windows system/PAC/WPAD policy). Explicit proxies use CONNECT; servers that disallow CONNECT for ordinary HTTP destinations will fail rather than bypass the proxy. A direct system policy result is rejected unless allowSystemDirect:true is explicitly chosen. OS PAC resolution is delegated to Windows; arbitrary downloaded JavaScript is not evaluated inside the worker.

Set proxyAuth to "ntlm" or "negotiate" (SPNEGO, which may negotiate Kerberos or NTLM) and explicitly choose useDefaultCredentials:true; alternatively provide username/password only for an explicit fixed proxy. The curl build must advertise the relevant capability. Credentials and URL are sent through stdin and are not written into checkpoints or command-line arguments. No insecure TLS flag, no automatic proxy bypass, and no authentication downgrade. Real domain/SPN/Kerberos ticket behavior must be verified against an authorized enterprise environment.

## Signed-in browser downloads
Chrome/Brave, Edge and Firefox have an explicit context-menu entry "Download with signed-in browser session" for HTTPS links. The browser owns the request, session, file chooser, and resulting file; it does not export cookies, passwords, authorization headers, or private browser session data. The extension suppresses its own automatic native recapture. Private contexts and explicitly identified non-default Firefox containers are refused. This is a browser-managed fallback, NOT a completed native session handoff into the WinForms queue. Native host, UI wiring and installed profiles still require the laptop. Authentication-dependent pages may require their original interactive navigation.

## Evidence
Unit tests exercise configuration, authentication consent and strict capability gates. Real curl CONNECT local transfer verifies byte integrity and routing. An actual QUIC server and a real corporate proxy/domain are separate end-to-end gates. No 100 GB stress test is required for these features.
