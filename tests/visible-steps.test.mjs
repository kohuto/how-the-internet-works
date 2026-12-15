import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';import '../scripts/whatsapp.js';import '../scripts/simulation.js';import '../scripts/transfer-history.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,LabSettings,Simulation,TransferHistory}=globalThis.InternetLab;
const create=(features=[],details={})=>new Simulation(new Network(new LabSettings({features,details})));
const movement=events=>events.filter(e=>e.kind==='hop');
const eventInfo=e=>({kind:e.kind,at:e.at,node:e.node,from:e.from,to:e.to,link:e.link,id:e.packet?.id,header:e.header&&{...e.header},copy:e.copy,discarded:e.discarded});
async function finish(s,visible=true){
 const frames=[],events=[];
 for(let i=0;s.status==='running'&&i<15000;i++){
  if(s.auth.working||s.whatsapp?.working)await (s.auth.pending?.promise||s.whatsapp.pending.promise);
  if(!s.queue.length&&s.status==='running')assert.fail('Stalled transfer');
  if(visible){s.advanceStep();frames.push([...s.frame]);events.push(...s.frame.map(eventInfo));}
  else{const processed=[];s.advanceFrame(e=>processed.push(e));frames.push(processed);events.push(...processed.map(eventInfo));}
 }
 assert.notEqual(s.status,'running');return {frames,events};
}

test('Each ordinary click moves the single HTTP packet to the next device, including first dispatch',()=>{
 const s=create();assert(s.start('web'));
 for(const [from,to] of [['laptop','switch'],['switch','home'],['home','edge']]){
  s.advanceStep();const hops=movement(s.frame);assert.equal(hops.length,1);assert.equal(hops[0].from,from);assert.equal(hops[0].to,to);assert.equal(hops[0].packet.location,to);assert.equal(hops[0].packet.visual.kind,'hop');
  if(from==='switch')assert(s.frame.some(e=>e.kind==='switch'));if(from==='home')assert(s.frame.some(e=>e.kind==='route'));
 }
});

test('Basic web has no separate stationary routing/origin step; application handling and completion remain visible',async()=>{
 const s=create();s.start('web');const {frames}=await finish(s);assert.equal(s.status,'success');
 for(const events of frames){
  if(movement(events).length)continue;
  assert(events.some(e=>e.kind==='deliver'),'Only endpoint application processing may stay in place in this basic request');
 }
 assert(frames.some(f=>!movement(f).length&&f.some(e=>e.kind==='deliver'&&e.packet.kind==='http-request')));
});

test('DNS lookup, TLS verification, encryption and decryption remain separate from link movement',async()=>{
 const s=create(['dns','https','tls']);s.start('web',{address:'https://youtube.test'});const {frames}=await finish(s);assert.equal(s.status,'success');
 for(const kind of ['tls-verify','web-encrypt-request','web-decrypt-request','web-encrypt-response','web-decrypt-response']){
  const frame=frames.find(f=>f.some(e=>e.kind===kind));assert(frame,kind);assert.equal(movement(frame).length,0,kind+' must not be hidden inside a hop');
 }
 for(const kind of ['dns-query','dns-response']){const f=frames.find(f=>f.some(e=>e.kind==='deliver'&&e.packet.kind===kind));assert(f);assert.equal(movement(f).length,0);}
 assert.equal(s.net.browser.dnsCache['youtube.test'],'203.0.113.10');
});

test('Firewall rejection stops at the router as its own step without forwarding the blocked packet',()=>{
 const s=create(['firewall']);assert(s.net.firewall.configure('http',true));s.start('web');s.advanceStep();s.advanceStep();assert.equal([...s.packets.values()][0].location,'home');
 s.advanceStep();assert.equal(s.status,'failed');assert.equal(s.current.firewall.action,'block');assert.equal(s.current.packet.location,'home');assert.equal(movement(s.frame).length,0);assert(s.frame.some(e=>e.kind==='route'));
});

test('Encrypted WhatsApp keeps endpoint encryption and complete service delivery, while partial chunks do not add empty steps',async()=>{
 const s=create(['e2ee']);s.start('whatsapp',{messageType:'image'});const {frames}=await finish(s);assert.equal(s.status,'success');
 const encryption=frames.find(f=>f.some(e=>e.kind==='wa-prepare'));assert(encryption);assert.equal(movement(encryption).length,0);
 const show=frames.find(f=>f.some(e=>e.kind==='wa-show'));assert(show);assert.equal(movement(show).length,0);
 for(const f of frames)if(!movement(f).length&&f.every(e=>['deliver','origin','switch','route','wa-encrypted'].includes(e.kind)))assert(f.some(e=>e.stepBoundary||!e.packet?.payload.bytes),'A partial chunk alone must not create another stationary step');
 assert.equal(s.whatsapp.state.server.messages.length,1);assert.equal(s.whatsapp.messages('friend')[0].content.type,'image');
});

test('Grouped stepping preserves exact low-level protocol events, timing, forwarding and results across services',async()=>{
 const cases=[
  {features:['dns','https','tls'],type:'web',payload:{address:'https://youtube.test'}},
  {features:['instagram'],type:'message',payload:{messageType:'video'}},
  {features:['cloud'],type:'cloud',payload:{device:'laptop',request:{op:'upload',name:'Soubor.txt',content:'Přesné bajty'}}},
  {features:['mail','https'],type:'mail-send',payload:{device:'laptop',target:'friend',subject:'Krokování',body:'Stejná zpráva'}},
  {features:['chatbot'],type:'chatbot',payload:{prompt:'Ahoj'}},
  {features:['vpn','https'],type:'web',payload:{address:'https://youtube.test'},vpn:true},
  {features:['mobile'],type:'web',payload:{device:'phone'}},
  {features:['satellite'],type:'web',payload:{device:'cabin'}},
 ];
 for(const c of cases){
  const raw=create(c.features,{nat:true,pat:true,devices:true}),coarse=create(c.features,{nat:true,pat:true,devices:true});
  if(c.vpn){raw.net.setVPN('laptop',true);coarse.net.setVPN('laptop',true);}assert(raw.start(c.type,c.payload));assert(coarse.start(c.type,c.payload));
  const a=await finish(raw,false),b=await finish(coarse,true);assert.equal(coarse.status,raw.status,c.type);assert.equal(coarse.status,'success',coarse.current.description);
  assert.deepEqual(b.events,a.events,c.type+' must retain every internal event in its original order');assert.equal(coarse.time,raw.time);assert.equal(coarse.steps,raw.steps);assert(b.frames.length<a.frames.length);
  assert.deepEqual([...coarse.packets.values()].map(p=>[p.id,p.kind,p.state,p.src,p.dst,p.ttl]),[...raw.packets.values()].map(p=>[p.id,p.kind,p.state,p.src,p.dst,p.ttl]));
 }
});

test('Satellite stepping ends at the next physical device and animates the complete radio link',()=>{
 const s=create(['satellite']);s.start('web',{device:'cabin'});let found=false;
 for(let i=0;s.status==='running'&&i<100;i++){s.advanceStep();const flights=s.frame.filter(e=>e.kind==='satellite-flight');if(!flights.length)continue;
  const hop=movement(s.frame).find(e=>e.link===flights[0].link&&e.packet===flights[0].packet);assert(hop);assert.equal(hop.packet.visual.startProgress,0);assert.equal(hop.packet.location,hop.to);found=true;break;
 }assert(found);
});

test('Explicit latency waits and server computation remain visible instead of disappearing into routing',async()=>{
 const s=create(['chatbot','connection-timing']);assert(s.net.setConnectionProfile('laptop',{bandwidth:'low',latency:'high'}));s.start('chatbot',{prompt:'Zpracování na serveru'});const {frames}=await finish(s);
 assert(frames.some(f=>!movement(f).length&&f.some(e=>e.kind==='connection-wait')));const compute=frames.filter(f=>f.some(e=>e.kind==='chatbot-compute'));assert.equal(compute.length,3);assert(compute.every(f=>!movement(f).length));
});

test('One backward step restores one visible hop, and redo does not duplicate server work',async()=>{
 const s=create(['cookies']);const h=new TransferHistory(s,{step:()=>s.advanceStep()});s.start('web');h.sync();h.advance();h.presented();assert.equal([...s.packets.values()][0].location,'switch');h.advance();h.presented();assert.equal([...s.packets.values()][0].location,'home');
 assert(h.back());assert.equal([...s.packets.values()][0].location,'switch');h.presented();h.advance();h.presented();assert.equal([...s.packets.values()][0].location,'home');
 while(s.status==='running'){h.advance();h.presented();}assert.equal(s.net.server.cookies.visitors.size,1);const time=s.time;assert(h.back());h.presented();h.advance();h.presented();assert.equal(s.status,'success');assert.equal(s.time,time);assert.equal(s.net.server.cookies.visitors.size,1);
});
