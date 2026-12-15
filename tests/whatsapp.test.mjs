import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';import '../scripts/whatsapp.js';import '../scripts/simulation.js';import '../scripts/map.js';import '../scripts/instagram-ui.js';import '../scripts/whatsapp-ui.js';import '../scripts/packet-ui.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,LabSettings,Simulation,EndpointCipher,makeMessage,MESSAGE_MSS,whatsappView,whatsappServer,packetView,instagramView,LAB_FEATURES}=globalThis.InternetLab;
const create=(features=['e2ee'],options={})=>new Simulation(new Network(new LabSettings({features,...options})));
async function tick(s,frame=true){if(!s.queue.length&&s.whatsapp.pending)await s.whatsapp.pending.promise;return frame?s.advanceFrame():s.advance();}
async function finish(s){for(let i=0;s.status==='running'&&i<12000;i++)await tick(s);assert.notEqual(s.status,'running','No stalled async/network state');}
async function until(s,predicate){for(let i=0;s.status==='running'&&!predicate()&&i<12000;i++)await tick(s,false);assert(predicate(),s.current?.description);}
async function send(s,device='laptop',text='Ahoj Matěji 😊',extra={}){assert(s.start('whatsapp',{device,text,...extra}));await finish(s);}
const packets=(s,kind)=>[...s.packets.values()].filter(p=>p.kind===kind);
const html=(s,device='laptop')=>whatsappView(s.net,s,{whatsapp:{}},device);

test('WhatsApp and E2EE are separate opt-ins with transitive dependencies and independent Instagram',()=>{
 const base=create([]);assert(!base.net.featureEnabled('whatsapp'));assert(!base.start('whatsapp',{text:'Ahoj'}));
 const wa=create(['whatsapp']);assert(wa.net.featureEnabled('friend'));assert(!wa.net.featureEnabled('instagram'));assert(!wa.net.featureEnabled('e2ee'));
 const e=create();assert(e.net.featureEnabled('whatsapp'));assert(e.net.nodeAvailable('whatsapp'));assert(!e.net.nodeAvailable('instagram'));
 assert.deepEqual(LAB_FEATURES.find(f=>f.id==='e2ee').requires,['whatsapp']);
 const off=new LabSettings({features:['e2ee']}).toggle('e2ee',false);assert(off.has('whatsapp'));assert(!off.has('e2ee'));assert(!off.has('instagram'));
});

test('Endpoint AES-GCM round trip authenticates text, image and video with opaque metadata',async()=>{
 const cipher=new EndpointCipher(),r={id:1,from:'self',to:'matej'};
 for(const type of ['text','image','video']){const c=makeMessage(type,'Soukromá zpráva 🔒'),wire=await cipher.seal('laptop',r,c),opened=await cipher.open('friend',r,wire);assert.deepEqual(opened,c);assert(wire.length>c.bytes.length);assert(!new TextDecoder().decode(wire).includes(c.name));if(type==='text')assert(!new TextDecoder().decode(wire).includes('Soukromá zpráva'));}
});

test('Keys stay at prepared endpoints; the server and wrong recipient cannot encrypt or decrypt',async()=>{
 const cipher=new EndpointCipher(),r={id:2,from:'self',to:'matej'},wire=await cipher.seal('phone',r,makeMessage('text','tajné'));
 for(const device of ['whatsapp','instagram','vpn','laptop','cabin'])await assert.rejects(cipher.open(device,r,wire),/klíč příjemce/);
 for(const device of ['whatsapp','friend'])await assert.rejects(cipher.seal(device,r,makeMessage('text','tajné')),/odesílatele/);
 const reply={id:3,from:'matej',to:'self'},replyWire=await cipher.seal('friend',reply,makeMessage('text','odpověď'));assert.equal(new TextDecoder().decode((await cipher.open('phone',reply,replyWire)).bytes),'odpověď');
});

test('Fresh IVs and authenticated message identity reject tampering, truncation and message substitution',async()=>{
 const cipher=new EndpointCipher(),r={id:4,from:'self',to:'matej'},c=makeMessage('text','Stejný obsah');
 const a=await cipher.seal('laptop',r,c),b=await cipher.seal('laptop',r,c);assert.notDeepEqual(a,b);assert.notDeepEqual(a.slice(0,12),b.slice(0,12));
 for(const offset of [0,12,a.length-1]){const bad=a.slice();bad[offset]^=1;await assert.rejects(cipher.open('friend',r,bad),/integrity/);}
 await assert.rejects(cipher.open('friend',{...r,id:5},a),/integrity/);await assert.rejects(cipher.open('friend',r,a.slice(0,20)),/neúplná/);
});

for(const encrypted of [false,true])test(`Complete ${encrypted?'encrypted':'plain'} delivery retains sender/recipient histories and real packet routes`,async()=>{
 const s=create([encrypted?'e2ee':'whatsapp']);await send(s);assert.equal(s.status,'success',s.current.description);
 assert.equal(s.whatsapp.messages('friend')[0].text,'Ahoj Matěji 😊');assert.equal(s.whatsapp.messages('laptop')[0].status,'delivered');
 const r=s.whatsapp.record();assert.equal(r.delivered,true);assert.equal(r.notified,true);assert.equal(r.encrypted,encrypted);assert.equal(r.info===null,encrypted);
 const upload=packets(s,'wa-message'),delivery=packets(s,'wa-delivery');assert.equal(upload.length,1);assert.equal(delivery.length,1);assert.deepEqual(upload[0].payload.bytes,delivery[0].payload.bytes);assert.deepEqual(r.bytes,upload[0].payload.bytes);
 assert.equal(upload[0].source,'laptop');assert.equal(upload[0].destination,'whatsapp');assert.equal(upload[0].sport,51505);assert.equal(upload[0].dport,443);assert.equal(delivery[0].destination,'friend');assert.equal(delivery[0].dport,52505);
 assert.equal(packets(s,'wa-accepted').length,1);assert.equal(packets(s,'wa-delivered').length,1);assert.equal(packets(s,'wa-status').length,1);assert(![...s.packets.values()].some(p=>/read/.test(p.kind)));
 assert.equal(new TextDecoder().decode(r.bytes).includes('Ahoj Matěji'),!encrypted);
});

for(const type of ['image','video'])test(`Encrypted ${type} is segmented and reassembled before a single authenticated preview`,async()=>{
 const s=create(),content=makeMessage(type);assert(s.start('whatsapp',{device:'laptop',messageType:type}));
 await until(s,()=>s.whatsapp.state.active.phase==='delivery');assert.equal(s.whatsapp.messages('friend').length,0);assert(!html(s,'friend').includes(content.name));
 await finish(s);assert.equal(s.status,'success');const r=s.whatsapp.record();assert(r.bytes.length>content.size);const count=Math.ceil(r.bytes.length/MESSAGE_MSS);
 for(const kind of ['wa-message','wa-delivery']){const ps=packets(s,kind);assert.equal(ps.length,count);let seq=kind==='wa-message'?1001:8001;for(const p of ps){assert.equal(p.seq,seq);seq+=p.payload.bytes.length;assert(p.payload.bytes.length<=1400);assert.equal(p.payload.name,undefined);assert.equal(p.payload.contentType,undefined);assert.equal(p.payload.size,undefined);}assert.equal(seq-(kind==='wa-message'?1001:8001),r.bytes.length);}
 assert.deepEqual(s.whatsapp.messages('friend')[0].content,{type,name:content.name,size:content.size});assert.equal(r.info,null);assert(!whatsappServer(s.net,s).includes(content.name));assert(html(s,'friend').includes(content.name));
});

test('Server, packet inspector and active metadata reveal no encrypted text, type, filename or key',async()=>{
 const s=create(),text='Toto je velmi tajná zpráva <script>';await send(s,'laptop',text);
 assert(!JSON.stringify(s.whatsapp.state.server).includes(text));assert(!JSON.stringify(s.whatsapp.state.active).includes(text));
 const server=whatsappServer(s.net,s),packet=packetView(s.net,packets(s,'wa-message')[0]);assert(!server.includes(text));assert(!packet.includes(text));assert(server.includes('Server nemá klíč'));assert(packet.includes('KONCOVÉ ŠIFROVÁNÍ'));
 assert(!Object.keys(s.whatsapp.state.server).some(k=>/key|content|text/i.test(k)));assert(html(s,'friend').includes('&lt;script&gt;'));assert(!html(s,'friend').includes('<script>'));
});

test('Without E2EE the server and packet inspector show readable text for comparison',async()=>{
 const s=create(['whatsapp']);await send(s,'laptop','Čitelný text <b>');assert(whatsappServer(s.net,s).includes('Čitelný text &lt;b&gt;'));assert(packetView(s.net,packets(s,'wa-message')[0]).includes('Čitelný text &lt;b&gt;'));
});

test('A damaged server ciphertext is never shown as plaintext and can be retried after repair',async()=>{
 const s=create();assert(s.start('whatsapp',{text:'Nesmí uniknout'}));await until(s,()=>!!s.whatsapp.record());const r=s.whatsapp.record(),original=r.bytes.slice();r.bytes[20]^=1;
 await finish(s);assert.equal(s.status,'waiting');assert.match(s.whatsapp.state.active.error,/integrity/);assert.equal(s.whatsapp.messages('friend').length,0);assert.equal(r.delivered,false);
 r.bytes=original;assert(s.whatsapp.resumePending());await finish(s);assert.equal(s.status,'success');assert.equal(s.whatsapp.messages('friend')[0].text,'Nesmí uniknout');assert.equal(s.whatsapp.state.server.messages.length,1);
});

test('Sender acceptance and receiver history appear only after network acknowledgment and decryption',async()=>{
 const s=create();assert(s.start('whatsapp',{text:'Čekání'}));await until(s,()=>!!s.whatsapp.record());assert.equal(s.whatsapp.outgoing().accepted,false);assert.equal(s.whatsapp.messages('friend').length,0);
 await until(s,()=>s.whatsapp.state.active.phase==='decrypting');assert.equal(s.whatsapp.outgoing().status,'sent');assert.equal(s.whatsapp.messages('friend').length,0);await finish(s);assert.equal(s.whatsapp.messages('friend').length,1);
});

test('An offline recipient retains ciphertext at the server and resumes without another upload',async()=>{
 const s=create();s.net.toggleNode('friend');await send(s);assert.equal(s.status,'waiting');const saved=s.whatsapp.record().bytes.slice();assert.equal(s.whatsapp.messages('friend').length,0);assert.equal(s.whatsapp.outgoing().accepted,true);
 s.net.toggleNode('friend');assert(s.whatsapp.resumePending());await finish(s);assert.equal(s.status,'success');assert.equal(packets(s,'wa-message').length,0);assert.deepEqual(s.whatsapp.record().bytes,saved);assert.equal(s.whatsapp.messages('friend').length,1);assert.equal(s.whatsapp.state.server.messages.length,1);
});

test('A lost upload acknowledgment is recovered from the same server record',async()=>{
 const s=create();assert(s.start('whatsapp',{text:'Ztracené potvrzení'}));await until(s,()=>!!s.whatsapp.record());s.failure('Výpadek po uložení',null,'laptop');assert.equal(s.status,'waiting');assert(!s.whatsapp.outgoing().accepted);
 assert(s.whatsapp.resumePending());await finish(s);assert.equal(s.status,'success');assert.equal(s.whatsapp.state.server.messages.length,1);assert.equal(packets(s,'wa-message').length,0);
});

test('An interrupted delivery retries the ciphertext and never duplicates the recipient history',async()=>{
 const s=create();assert(s.start('whatsapp',{messageType:'video'}));await until(s,()=>s.whatsapp.state.active.phase==='delivery'&&packets(s,'wa-delivery').some(p=>p.state==='delivered'));
 assert.equal(s.whatsapp.messages('friend').length,0);s.failure('Výpadek v průběhu přenosu',null,'friend');assert.equal(s.status,'waiting');assert(s.whatsapp.resumePending());await finish(s);assert.equal(s.status,'success');assert.equal(s.whatsapp.messages('friend').length,1);
 assert(s.start('whatsapp',{messageType:'text',text:'Druhá zpráva'}));await until(s,()=>s.whatsapp.state.active.phase==='confirming');assert.equal(s.whatsapp.messages('friend').length,2);s.failure('Výpadek před potvrzením',null,'friend');assert(s.whatsapp.resumePending());await finish(s);assert.equal(s.whatsapp.messages('friend').length,2);
});

test('A lost final confirmation resumes as a status poll without another delivery',async()=>{
 const s=create();assert(s.start('whatsapp',{text:'Jen potvrzení'}));await until(s,()=>s.whatsapp.record()?.delivered);s.failure('Ztracené potvrzení doručení',null,'laptop');assert.equal(s.status,'waiting');assert(s.whatsapp.resumePending());await finish(s);assert.equal(s.status,'success');assert.equal(packets(s,'wa-delivery').length,0);assert.equal(s.whatsapp.messages('friend').length,1);
});

test('Upload interruption leaves no partial message at the server or recipient',async()=>{
 const s=create();assert(s.start('whatsapp',{messageType:'video'}));await until(s,()=>s.whatsapp.state.server.receiving>0&&!s.whatsapp.record());s.failure('Přerušené odesílání',null,'laptop');assert.equal(s.status,'failed');assert.equal(s.whatsapp.state.server.messages.length,0);assert.equal(s.whatsapp.messages('friend').length,0);assert.equal(s.whatsapp.outgoing().status,'failed');assert(!s.whatsapp.resumePending());
});

test('Canceling asynchronous encryption leaves no late packets, server records or effects in a new run',async()=>{
 const s=create();assert(s.start('whatsapp',{text:'Zrušit'}));s.advance();const pending=s.whatsapp.pending;assert(pending);s.cancel();await pending.promise;assert.equal(s.status,'cancelled');assert.equal(s.queue.length,0);assert.equal(s.packets.size,0);assert.equal(s.whatsapp.state.server.messages.length,0);
 await send(s,'laptop','Nová zpráva');assert.equal(s.status,'success');assert.equal(s.whatsapp.messages('friend').length,1);assert.equal(s.whatsapp.messages('friend')[0].text,'Nová zpráva');
});

test('Power off during decryption cancels late display and delivery resumes after restart',async()=>{
 const s=create();assert(s.start('whatsapp',{text:'Po restartu'}));await until(s,()=>s.whatsapp.working&&s.whatsapp.state.active.phase==='decrypting');const pending=s.whatsapp.pending;s.net.toggleNode('friend');await pending.promise;assert.equal(s.whatsapp.messages('friend').length,0);assert.equal(s.status,'waiting');s.net.toggleNode('friend');assert(s.whatsapp.resumePending());await finish(s);assert.equal(s.status,'success');assert.equal(s.whatsapp.messages('friend')[0].text,'Po restartu');
});

test('Matěj replies to the last self device; account history is shared by laptop, phone and cabin',async()=>{
 const s=create(['e2ee','phone','satellite']);await send(s,'phone','Z telefonu');assert.equal(s.whatsapp.state.replyDevice,'phone');for(const d of ['laptop','phone','cabin'])assert.equal(s.whatsapp.messages(d)[0].text,'Z telefonu');
 await send(s,'friend','Odpověď na telefon');assert.equal(s.status,'success');assert.equal(packets(s,'wa-delivery')[0].destination,'phone');for(const d of ['laptop','phone','cabin'])assert.equal(s.whatsapp.messages(d)[1].text,'Odpověď na telefon');assert.equal(s.whatsapp.messages('friend')[1].direction,'outgoing');
});

test('Restart clears only one local WhatsApp history and preserves the other device and server',async()=>{
 const s=create(['e2ee','phone']);await send(s,'phone','Historie');s.net.toggleNode('phone');s.net.toggleNode('phone');assert.equal(s.whatsapp.messages('phone').length,0);assert.equal(s.whatsapp.messages('laptop').length,1);assert.equal(s.whatsapp.state.server.messages.length,1);await send(s,'friend','Nová zpráva');assert.equal(s.whatsapp.messages('phone').length,1);
});

test('WhatsApp transfers leave Instagram histories and receipt state intact, and vice versa',async()=>{
 const s=create(['e2ee','instagram']);assert(s.start('message',{text:'Jen Instagram'}));await finish(s);const ig=structuredClone(s.net.instagram.history);await send(s,'laptop','Jen WhatsApp');assert.deepEqual(s.net.instagram.history,ig);assert(!instagramView(s.net,s,{message:'',messageType:'text'}).includes('Jen WhatsApp'));assert(!html(s).includes('Jen Instagram'));
 const wa=structuredClone(s.whatsapp.state.server.messages);assert(s.start('message',{text:'Další Instagram'}));await finish(s);assert.deepEqual(s.whatsapp.state.server.messages,wa);assert.equal(s.whatsapp.messages('friend').length,1);
});

for(const pat of [false,true])test(`Both WhatsApp directions traverse NAT${pat?' with PAT':''} and use distinct client ports`,async()=>{
 const s=create(['e2ee'],{details:{nat:true,pat}});await send(s);assert.equal(s.status,'success');assert(packets(s,'wa-message')[0].natHistory.some(t=>t.router==='home'&&t.direction==='out'));assert(packets(s,'wa-delivery')[0].natHistory.some(t=>t.router==='friend-home'&&t.direction==='in'));
 await send(s,'friend','Zpět');assert.equal(s.status,'success');assert.equal(s.whatsapp.messages('laptop')[1].text,'Zpět');
 for(const rows of Object.values(s.net.nat))for(const r of rows.rows)assert.equal(r.insidePort===r.outsidePort,!pat);
});

for(const [device,mode] of [['laptop','wifi'],['phone','cellular'],['cabin','wifi']])test(`WhatsApp works over ${device} ${mode}, including satellite/mobile paths`,async()=>{
 const s=create(['e2ee','wifi','mobile','satellite'],{details:{nat:true,pat:true}});assert(s.net.setAccess(device,mode)||s.net.access[device].mode===mode);await send(s,device);assert.equal(s.status,'success',s.current.description);assert.equal(s.whatsapp.messages('friend')[0].text,'Ahoj Matěji 😊');
});

test('VPN remains an outer layer while server payloads stay end-to-end encrypted',async()=>{
 const s=create(['e2ee','vpn'],{details:{nat:true,pat:true}});assert(s.net.setVPN('laptop',true));await send(s);assert.equal(s.status,'success',s.current.description);assert(s.net.vpnPeerValid('laptop'));assert([...s.packets.values()].some(p=>p.vpnHistory?.length));assert(!new TextDecoder().decode(s.whatsapp.record().bytes).includes('Ahoj Matěji'));
});

test('Invalid clients, types and empty/oversized text cannot start a transfer',()=>{
 const s=create();for(const payload of [{device:'whatsapp',text:'x'},{device:'cafe',text:'x'},{messageType:'zip'},{text:'   '},{text:'x'.repeat(4001)}])assert.equal(s.start('whatsapp',payload),false);assert.equal(s.whatsapp.state.server.messages.length,0);
});
