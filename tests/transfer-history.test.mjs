import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';import '../scripts/whatsapp.js';import '../scripts/simulation.js';import '../scripts/transfer-history.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,LabSettings,Simulation,TransferHistory}=globalThis.InternetLab;
const create=(features=[],details={})=>{const s=new Simulation(new Network(new LabSettings({features,details})));return {s,h:new TransferHistory(s)};};
async function step(s,h){h.advance();if(s.auth.working||s.whatsapp?.working){await (s.auth.pending?.promise||s.whatsapp.pending.promise);h.settle();}h.presented();}
async function finish(s,h){for(let i=0;s.status==='running'&&i<12000;i++)await step(s,h);assert.notEqual(s.status,'running');}
async function until(s,h,predicate){for(let i=0;!predicate()&&s.status==='running'&&i<12000;i++)await step(s,h);assert(predicate(),s.current?.description);}
function normalized(value,seen=new Map()){
 if(!value||typeof value!=='object')return typeof value==='function'?undefined:value;
 if(seen.has(value))return {ref:seen.get(value)};seen.set(value,seen.size);
 if(ArrayBuffer.isView(value))return [...new Uint8Array(value.buffer,value.byteOffset,value.byteLength)];
 if(value instanceof Map)return [...value].map(([k,v])=>[normalized(k,seen),normalized(v,seen)]);
 if(value instanceof Set)return [...value].map(v=>normalized(v,seen));
 return Object.fromEntries(Object.keys(value).filter(k=>!['net','sim','whatsappScenario','onAsyncReady','onClientPowerOff'].includes(k)).sort().map(k=>[k,normalized(value[k],seen)]));
}
const digest=s=>normalized({queue:s.queue,packets:s.packets,time:s.time,steps:s.steps,status:s.status,current:s.current,frame:s.frame,stream:s.tcpStream,nodes:s.net.nodes,nat:s.net.nat,server:s.net.server,browser:s.net.browser,instagram:s.net.instagram,friend:s.net.friend,mail:s.net.mail,cloud:s.net.cloud,whatsapp:s.net.whatsapp});

test('Every completed web frame can be undone and replayed exactly, including the final response',async()=>{
 const {s,h}=create(['dns','cookies','https','tls'],{nat:true,pat:true,devices:true});assert(s.start('web',{address:'https://youtube.test'}));h.sync();const states=[digest(s)];
 while(s.status==='running'){await step(s,h);states.push(digest(s));}assert.equal(s.status,'success');assert(h.canBack);
 for(let i=states.length-2;i>=0;i--){assert(h.back());assert.deepEqual(digest(s),states[i]);h.presented();}assert(!h.canBack);
 for(let i=1;i<states.length;i++){await step(s,h);assert.deepEqual(digest(s),states[i]);}assert.equal(s.net.server.cookies.visitors.size,1);
});

test('Undo preserves packet aliases, typed buffers, maps, class methods and service-private TLS records',async()=>{
 const {s,h}=create(['https','tls']);s.start('web',{address:'https://youtube.test'});await until(s,h,()=>!!s.webReply);const before=digest(s),tls=s.tls;
 await step(s,h);assert(h.back());assert.deepEqual(digest(s),before);assert.equal(s.tls,tls);assert.equal(typeof s.tls.open,'function');
 for(const p of s.packets.values())if(p.payload.record&&['https-request','https-response'].includes(p.kind))assert.doesNotThrow(()=>s.tls.open(p.payload.record,p.destination,p.kind==='https-request'?'request':'response'));
 await finish(s,h);assert.equal(s.status,'success');
});

test('Replaying an accepted Instagram message does not create another history entry',async()=>{
 const {s,h}=create(['instagram']);s.start('message',{text:'Jen jednou'});await until(s,h,()=>!!s.net.instagram.text);const count=s.net.instagram.history.length;
 for(let i=0;i<5;i++)assert(h.back());for(let i=0;i<5;i++)await step(s,h);assert.equal(s.net.instagram.history.length,count);await finish(s,h);assert.equal(s.net.friend.text,'Jen jednou');assert.equal(s.net.instagram.history.length,1);
});

test('SMTP server acceptance can be undone and replayed without duplicate delivery, including TLS sessions',async()=>{
 const {s,h}=create(['mail','https'],{nat:true,pat:true});s.start('mail-send',{device:'laptop',target:'friend',subject:'Historie',body:'Přesné doručení'});await until(s,h,()=>s.mail.entry.accepted);const after=digest(s);assert.equal(s.net.mail.boxes.friend.length,1);
 assert(h.back());assert.equal(s.net.mail.boxes.friend.length,0);await step(s,h);assert.deepEqual(digest(s),after);await finish(s,h);assert.equal(s.status,'success');assert.equal(s.net.mail.boxes.friend.length,1);
});

test('Cloud file mutations and automatic replication are reversible without extra versions',async()=>{
 const {s,h}=create(['cloud']);s.start('cloud',{device:'laptop',request:{op:'upload',name:'Zpět.txt',content:'Původní bajty'}});const initial=s.net.cloud.files.size;
 await until(s,h,()=>s.net.cloud.files.size>initial);assert(h.back());assert.equal(s.net.cloud.files.size,initial);await step(s,h);assert.equal(s.net.cloud.files.size,initial+1);await finish(s,h);assert.equal(s.status,'success');assert.equal(s.net.cloud.files.size,initial+1);
});

test('Authenticated registration waits for hashing and redo reuses its recorded result',async()=>{
 const {s,h}=create(['https','cookies']);s.start('web',{address:'https://youtube.test',authOp:'register',username:'zpet_test',password:'1234'});
 await until(s,h,()=>!!s.auth.pending);assert(!s.auth.working);const hash=s.auth.pending.result,size=h.size;assert(hash);
 assert(h.back());assert.equal(s.auth.pending,null);await step(s,h);assert.equal(s.auth.pending.result,hash);assert.equal(h.size,size);
 await until(s,h,()=>s.auth.state.accounts.has('zpet_test'));const account=structuredClone(s.auth.state.accounts.get('zpet_test'));assert(h.back());assert(!s.auth.state.accounts.has('zpet_test'));await step(s,h);assert.deepEqual(s.auth.state.accounts.get('zpet_test'),account);await finish(s,h);assert.equal(s.auth.state.accounts.size,4);
});

test('Pending asynchronous work cannot be rewound until it has a stable recorded result',async()=>{
 const {s,h}=create(['e2ee']);s.start('whatsapp',{text:'Asynchronní šifrování'});h.sync();h.advance();assert(s.whatsapp.working);assert(!h.canBack);assert.equal(h.back(),false);await s.whatsapp.pending.promise;h.settle();assert(h.canBack);assert(h.back());assert.equal(s.whatsapp.pending,null);await step(s,h);assert(!s.whatsapp.working);await finish(s,h);assert.equal(s.status,'success');
});

test('WhatsApp image rewind restores receive buffers and keeps the same ciphertext on redo',async()=>{
 const {s,h}=create(['e2ee']);s.start('whatsapp',{messageType:'image'});await until(s,h,()=>s.whatsapp.state.active.phase==='delivery');const bytes=s.whatsapp.record().bytes.slice(),n=s.whatsapp.state.server.messages.length;
 for(let i=0;i<7;i++)assert(h.back());for(let i=0;i<7;i++)await step(s,h);assert.deepEqual(s.whatsapp.record().bytes,bytes);assert.equal(s.whatsapp.state.server.messages.length,n);
 await finish(s,h);const id=s.whatsapp.messages('friend')[0].id;assert.equal(s.status,'success');for(let i=0;i<20;i++)assert(h.back());await finish(s,h);assert.equal(s.whatsapp.messages('friend').length,1);assert.equal(s.whatsapp.messages('friend')[0].id,id);
});

test('VPN wrapping and unwrapping restore their private packet records before continuing',async()=>{
 const {s,h}=create(['vpn','https'],{nat:true,pat:true});s.net.setVPN('laptop',true);s.start('web',{address:'https://youtube.test'});await until(s,h,()=>[...s.packets.values()].some(p=>p.vpnHistory?.length));const state=digest(s);
 for(let i=0;i<6;i++)assert(h.back());for(let i=0;i<6;i++)await step(s,h);assert.deepEqual(digest(s),state);await finish(s,h);assert.equal(s.status,'success');
});

test('A changed topology or new action discards the old timeline; cancellation cannot be undone',async()=>{
 const {s,h}=create();s.start('web');for(let i=0;i<6;i++)await step(s,h);assert(h.canBack);s.net.toggleLink('uplink');h.sync();assert(!h.canBack);s.cancel();h.sync();assert(!h.canBack);s.net.toggleLink('uplink');assert(s.start('web'));h.sync();assert(!h.canBack);
});

test('Editing model data while in the past forks from that state instead of applying stale forward snapshots',async()=>{
 const {s,h}=create();s.start('web');for(let i=0;i<6;i++)await step(s,h);assert(h.back());s.net.server.title='Změněný server';await step(s,h);assert(!h.inPast);assert.equal(s.net.server.title,'Změněný server');await finish(s,h);assert.equal(s.status,'success');
});

test('History has a bounded retention limit and keeps the retained steps usable',async()=>{
 const {s}=create();const h=new TransferHistory(s,{limit:3});s.start('web');for(let i=0;i<9;i++)await step(s,h);assert.equal(h.size,3);for(let i=0;i<3;i++)assert(h.back());assert(!h.canBack);for(let i=0;i<3;i++)await step(s,h);assert.equal(h.size,3);
});

test('A new branch can execute from restored private mail, VPN and encrypted message buffers',async()=>{
 for(const kind of ['mail','vpn','whatsapp']){
  const {s,h}=create(['mail','vpn','e2ee','https'],{nat:true,pat:true});
  if(kind==='mail')s.start('mail-send',{device:'laptop',target:'friend',subject:'Odbočka',body:'Původní text'});
  else if(kind==='vpn'){s.net.setVPN('laptop',true);s.start('web',{address:'https://youtube.test'});}
  else s.start('whatsapp',{messageType:'image'});
  for(let i=0;i<35;i++)await step(s,h);for(let i=0;i<8;i++)assert(h.back());
  s.net.server.title='Změna při prohlížení historie';await step(s,h);assert(!h.inPast);await finish(s,h);assert.equal(s.status,'success',kind+': '+s.current.description);
 }
});

test('MITM observation and tampering logs rewind with the same model packets',async()=>{
 const {s,h}=create(['mitm']);assert(s.mitm.configure(true,'http'));assert(s.net.setCafeHotspot('rogue'));s.start('web',{device:'cafe',address:'http://youtube.test'});await until(s,h,()=>s.net.mitm.observations?.length>0||s.net.mitm.captures?.length>0||s.mitm.historyState().seen.size>0);
 const seen=s.mitm.historyState().seen.size;assert(seen>0);for(let i=0;i<3;i++)assert(h.back());for(let i=0;i<3;i++)await step(s,h);assert.equal(s.mitm.historyState().seen.size,seen);await finish(s,h);assert.equal(s.status,'success');
});

test('A forged certificate retains its private TLS model after backward and forward inspection',async()=>{
 const {s,h}=create(['mitm','https','tls']);assert(s.mitm.configure(true,'certificate'));assert(s.net.setCafeHotspot('rogue'));s.start('web',{device:'cafe',address:'https://youtube.test'});
 await until(s,h,()=>s.mitm.historyState().forged.size>0);const id=[...s.mitm.historyState().forged.keys()][0];
 for(let i=0;i<3;i++)assert(h.back());for(let i=0;i<3;i++)await step(s,h);assert(s.mitm.certificateFor(s.packets.get(id)));await finish(s,h);assert.equal(s.status,'failed');
});
