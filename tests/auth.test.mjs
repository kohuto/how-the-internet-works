import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';import '../scripts/simulation.js';
import test from 'node:test';import assert from 'node:assert/strict';import {pbkdf2Sync} from 'node:crypto';
const {Simulation,Network,LabSettings,WebCookies,LibraryPreferences,passwordHash,requestText,responseText}=globalThis.InternetLab;
const create=features=>new Simulation(new Network(new LabSettings({features})));
const jar=(s,d='laptop')=>s.net.browserFor(d).cookies,client=(s,d='laptop')=>s.auth.state.clients[d];
const packet=(s,k)=>[...s.packets.values()].find(p=>p.kind===k);
const credentials={username:'novy_student',password:'Ukazkove-heslo'};
function start(s,op,p={}){assert(s.start('web',{address:'https://youtube.test',authOp:op,...(['login','register'].includes(op)?credentials:{}),...p}));}
async function finish(s){for(let i=0;i<10000&&s.status==='running';i++){if(!s.queue.length){assert(s.auth.pending,'Unexpected stalled simulation');await s.auth.pending.promise;}s.advanceFrame();}assert.notEqual(s.status,'running');}
async function run(s,op,p={}){start(s,op,p);await finish(s);return s.webReply;}
async function until(s,condition){for(let i=0;i<10000&&s.status==='running'&&!condition();i++){if(!s.queue.length){assert(s.auth.pending);await s.auth.pending.promise;}s.advance();}assert(condition());}
async function login(s,p={}){return run(s,'login',{username:'ctenar1',password:'1234',...p});}
async function page(s,p={}){assert(s.start('web',{address:'https://youtube.test',...p}));await finish(s);}

test('Every browser starts signed out and demo accounts use interoperable salted PBKDF2 hashes',async()=>{
 const s=new Simulation();assert.equal(s.auth.state.sessions.size,0);
 for(const c of Object.values(s.auth.state.clients))assert.equal(c.user,null);
 for(const a of s.auth.state.accounts.values()){assert.equal(a.hash,pbkdf2Sync('1234',Buffer.from(a.salt,'hex'),600000,32,'sha256').toString('hex'));assert.equal(a.salt.length,32);assert.equal(a.hash.length,64);assert(!('password' in a));}
 assert.equal(await passwordHash('žluťoučký🙂','a7'.repeat(16)),pbkdf2Sync('žluťoučký🙂',Buffer.from('a7'.repeat(16),'hex'),600000,32,'sha256').toString('hex'));
});
test('Registration writes the database at the server step; confirmation and sign-in remain separate',async()=>{
 const s=new Simulation();start(s,'register');await until(s,()=>s.auth.working);const pending=s.auth.pending;
 assert.equal(s.auth.state.accounts.size,3);assert.equal(client(s).state,'loading');await pending.promise;assert.equal(s.auth.state.accounts.size,3);
 s.advance();assert.equal(s.auth.state.accounts.size,4);assert.equal(client(s).user,null);assert(!packet(s,'https-response'));
 await finish(s);assert.equal(s.webReply.status,201);assert.equal(client(s).user,null);assert.equal(jar(s).session,undefined);assert.equal(s.auth.state.sessions.size,0);
 assert(s.auth.state.accounts.has(credentials.username));assert(s.privacy.state.accounts.has('ctenar-4'));assert(!JSON.stringify([...s.auth.state.accounts.values()]).includes(credentials.password));
});
test('Duplicate registration and different salts preserve the existing account and do not send hashes to the client',async()=>{
 const s=new Simulation();await run(s,'register');const a=structuredClone(s.auth.state.accounts.get(credentials.username));await run(s,'register');assert.equal(s.webReply.status,409);assert.deepEqual(s.auth.state.accounts.get(credentials.username),a);
 await run(s,'register',{username:'druhy_student'});const b=s.auth.state.accounts.get('druhy_student');assert.notEqual(a.salt,b.salt);assert.notEqual(a.hash,b.hash);assert(!responseText(s.webReply).includes(b.hash));assert(!JSON.stringify(s.auth.state.last).includes(credentials.password));assert.equal(s.net.server.lastRequest,null);
});
test('Login installs its random cookie only after a response and a second login rotates the server session',async()=>{
 const s=new Simulation();start(s,'login',{username:'ctenar1',password:'1234'});await until(s,()=>!!packet(s,'https-response'));
 assert.equal(jar(s).session,undefined);assert.equal(client(s).user,null);assert.equal(s.auth.state.sessions.size,1);await finish(s);
 const old=jar(s).session.value;assert.match(old,/^[a-f0-9]{64}$/);assert.equal(client(s).user.username,'ctenar1');assert(jar(s).session.secure&&jar(s).session.httpOnly);
 await login(s);assert.notEqual(jar(s).session.value,old);assert(!s.auth.state.sessions.has(old));assert.equal(s.auth.state.sessions.size,1);
 await run(s,'status');assert.equal(s.webReply.status,200);assert(!s.webRequest.message);assert.match(requestText(s.webRequest),/Cookie: youtube_session=/);assert(!requestText(s.webRequest).includes('1234'));
});
test('Wrong and unknown credentials return the same refusal and no authenticated client state',async()=>{
 const s=new Simulation();for(const username of ['ctenar1','neexistuje']){await run(s,'login',{username,password:'chybne'});assert.equal(s.webReply.status,401);assert.equal(client(s).user,null);assert(!jar(s).session);assert.equal(s.auth.state.last.match,false);assert.equal(s.webReply.auth.message,'Uživatelské jméno nebo heslo není správné.');}
});
test('Without the cookie extension, registration and login work over HTTP and HTTPS but another page is signed out',async()=>{
 for(const secure of [false,true]){const s=create(secure?['https']:[]),address=`${secure?'https':'http'}://youtube.test`;await run(s,'register',{address});assert.equal(s.webReply.status,201);await run(s,'login',{address});assert.equal(s.webReply.status,200);assert.equal(client(s).user.username,credentials.username);assert(!jar(s).session);assert.equal(s.auth.state.sessions.size,0);assert(!s.webReply.setCookie);await page(s,{address});assert.equal(client(s).user,null);assert(!s.webRequest.cookie);}
});
test('Normal page loads reuse the session rather than the password and another device stays signed out',async()=>{
 const s=new Simulation();await login(s);await page(s);assert.equal(client(s).user.username,'ctenar1');assert.match(s.webRequest.cookie,/youtube_session=/);assert(!s.webRequest.message);
 await page(s,{device:'phone'});assert.equal(client(s,'phone').user,null);assert(!jar(s,'phone').session);assert.equal(client(s).user.username,'ctenar1');
});
test('Logout revokes the token before delivery and preserves preference, analytics and another device session',async()=>{
 const s=new Simulation();await page(s);LibraryPreferences.change(s.net,'laptop','theme','dark');LibraryPreferences.change(s.net,'laptop','language','en');const items=structuredClone(jar(s).items);
 await login(s);await login(s,{device:'phone'});const token=jar(s).session.value,phone=jar(s,'phone').session.value;start(s,'logout');await until(s,()=>!!packet(s,'https-response'));
 assert.equal(jar(s).session.value,token);assert(!s.auth.state.sessions.has(token));assert(s.auth.state.sessions.has(phone));await finish(s);assert.equal(jar(s).session,null);assert.equal(client(s).user,null);assert.deepEqual(jar(s).items,items);
 await run(s,'status',{device:'phone'});assert.equal(s.webReply.status,200);
});
test('Clearing, blocking or expiring cookies affects the next request while the account and saved videos remain',async()=>{
 for(const method of ['clear','block','expire']){const s=new Simulation();await login(s);await run(s,'save',{videoId:'duha'});if(method==='clear')WebCookies.clear(jar(s));if(method==='block')jar(s).allowed=false;if(method==='expire')s.net.advanceCookieTime(3600);
 assert.equal(client(s).user.username,'ctenar1');await page(s);assert.equal(client(s).user,null);assert.deepEqual(s.auth.state.accounts.get('ctenar1').watchLater,['duha']);assert.equal(s.auth.state.accounts.size,3);}
});
test('Blocked cookies accept the login response but cannot authorize another request',async()=>{
 const s=new Simulation();jar(s).allowed=false;await login(s);assert.equal(s.webReply.status,200);assert.equal(client(s).user.username,'ctenar1');assert(!jar(s).session);await run(s,'saved');assert.equal(s.webReply.status,401);assert.equal(client(s).user,null);
});
test('Watch-later changes commit on the server and reach the client separately, without duplicates',async()=>{
 const s=new Simulation();await login(s);start(s,'save',{videoId:'vesmir'});await until(s,()=>!!packet(s,'https-response'));
 assert.deepEqual(s.auth.state.accounts.get('ctenar1').watchLater,['vesmir']);assert.deepEqual(client(s).watchLater,[]);await finish(s);assert.deepEqual(client(s).watchLater,['vesmir']);
 await run(s,'save',{videoId:'vesmir'});assert.deepEqual(client(s).watchLater,['vesmir']);await run(s,'remove',{videoId:'vesmir'});assert.deepEqual(client(s).watchLater,[]);
});
test('Saved videos belong to the authenticated account, including a login from another device',async()=>{
 const s=new Simulation();await login(s);await run(s,'save',{videoId:'duha'});await login(s,{device:'phone'});await run(s,'saved',{device:'phone'});assert.deepEqual(client(s,'phone').watchLater,['duha']);
 await login(s,{username:'matej',device:'friend'});await run(s,'saved',{device:'friend'});assert.deepEqual(client(s,'friend').watchLater,[]);await run(s,'save',{device:'friend',videoId:'hra'});assert.deepEqual(s.auth.state.accounts.get('ctenar1').watchLater,['duha']);assert.deepEqual(s.auth.state.accounts.get('matej').watchLater,['hra']);
});
test('Only known operations, valid values and the correct host are accepted; session cookies respect host and Secure',async()=>{
 const s=new Simulation();for(const extra of [{address:'https://youtube-podpora.test'},{device:'hacker'},{username:'bad name'},{password:'x'},{authOp:'register',email:'real@example.org'},{authOp:'admin'},{authOp:'save',videoId:'unknown'}])assert(!s.start('web',{address:'https://youtube.test',authOp:'login',...credentials,...extra}));
 await login(s);assert.equal(WebCookies.header(jar(s),{host:'youtube-podpora.test',secure:true},'/',0),'');assert.equal(WebCookies.header(jar(s),{host:'youtube.test',secure:false},'/',0),'');assert.equal(s.auth.account({cookie:'navstevnik=v1'}),null);
 const token=jar(s).session.value;assert.equal(s.auth.account({cookie:'youtube_session='+token},false),null);
});
test('HTTP exposes the login form while HTTPS protects it and both can create a session in this teaching model',async()=>{
 for(const secure of [false,true]){const s=create(['cookies','https']);await login(s,{address:`${secure?'https':'http'}://youtube.test`});assert.equal(s.webReply.status,200);assert.equal(jar(s).session.secure,secure);
 const wire=JSON.stringify([...s.packets.values()]);assert.equal(wire.includes('password'),!secure);if(!secure)assert(requestText(packet(s,'http-request').payload).includes('1234'));else assert(packet(s,'https-request').payload.record);
 await page(s,{address:`${secure?'https':'http'}://youtube.test`});assert.equal(client(s).user.username,'ctenar1');}
});
test('A lost registration confirmation preserves one account; a lost logout reply preserves only an invalid local token',async()=>{
 const s=new Simulation();start(s,'register');await until(s,()=>!!packet(s,'https-response'));packet(s,'https-response').payload.record.data[0]^=1;await finish(s);assert.equal(s.status,'failed');assert(s.auth.state.accounts.has(credentials.username));await run(s,'register');assert.equal(s.webReply.status,409);
 await login(s);const token=jar(s).session.value;start(s,'logout');await until(s,()=>!!packet(s,'https-response'));packet(s,'https-response').payload.record.data[0]^=1;await finish(s);assert.equal(s.status,'failed');assert.equal(jar(s).session.value,token);await page(s);assert.equal(client(s).user,null);
});
test('Certificate, integrity and cancellation failures cannot create an account or install a login cookie',async()=>{
 for(const which of ['certificate','request','response']){const s=new Simulation();if(which==='certificate')s.net.server.certificate.valid=false;start(s,which==='response'?'login':'register',which==='response'?{username:'ctenar1',password:'1234'}:{});if(which!=='certificate'){await until(s,()=>!!packet(s,'https-'+which));packet(s,'https-'+which).payload.record.data[0]^=1;}await finish(s);assert.equal(s.status,'failed');assert(!jar(s).session);assert.equal(s.auth.state.accounts.size,3);}
 const s=new Simulation();start(s,'register');await until(s,()=>s.auth.working);const pending=s.auth.pending;s.cancel();await pending.promise;assert.equal(s.auth.state.accounts.size,3);assert.equal(s.queue.length,0);
});
test('Privacy follows the actual signed-in identity and keeps account verification separate from profile erasure',async()=>{
 const s=new Simulation();await run(s,'register');await run(s,'login');for(const device of ['laptop','phone']){if(device==='phone')await run(s,'login',{device});assert(s.start('web',{device,address:'https://youtube.test',privacyOp:'read'}));await finish(s);assert.equal(s.privacy.state.clients[device].snapshot.account,'ctenar-4');}
 assert(s.start('web',{address:'https://youtube.test',privacyOp:'erase'}));await finish(s);assert.equal(s.auth.state.accounts.get(credentials.username).email,null);await run(s,'status');assert.equal(client(s).user.username,credentials.username);
});
test('Login works through Wi-Fi, mobile data, satellite and VPN without disclosing HTTPS credentials to an observer',async()=>{
 const s=new Simulation();for(const [device,mode,vpn] of [['laptop','wifi',false],['phone','cellular',false],['cabin','wifi',true],['friend','ethernet',true]]){s.net.setAccess(device,mode);if(vpn)s.net.setVPN(device,true);await login(s,{device});assert.equal(s.webReply.status,200);assert.equal(client(s,device).user.username,'ctenar1');}
 s.mitm.configure(true,'http');s.net.setCafeHotspot('rogue');await login(s,{device:'cafe',username:'host'});assert(s.net.mitm.logs.length);const wire=JSON.stringify([...s.packets.values()])+JSON.stringify(s.net.mitm.logs);for(const secret of ['password',s.auth.state.accounts.get('host').salt,s.auth.state.accounts.get('host').hash])assert(!wire.includes(secret));
});
test('Maximum accepted UTF-8 registration and account responses fit within the model MTU',async()=>{
 const s=new Simulation();await run(s,'register',{username:'z'.repeat(24),password:'漢'.repeat(80),email:'a'.repeat(40)+'@'+'b'.repeat(35)+'.test'});assert.equal(s.webReply.status,201);for(const p of s.packets.values())if(p.payload.record)assert(p.payload.record.data.length+40<=1500);assert.equal(s.net.server.lastRequest,null);
});
