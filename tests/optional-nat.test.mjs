import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';
import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/privacy.js';
import '../scripts/auth.js';import '../scripts/ads.js';import '../scripts/simulation.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,Simulation,LabSettings,HOME,FRIEND,LAB_FEATURES}=globalThis.InternetLab;
const create=(features=[],nat=false)=>new Simulation(new Network(new LabSettings({features,details:{nat}})));
function finish(s,expected='success') {
  const events=[];
  for(let i=0;s.status==='running'&&i<12000;i++){
    s.advanceFrame();
    events.push(...s.frame.map(e=>({kind:e.kind,node:e.node,link:e.link,from:e.from,to:e.to,copy:e.copy,header:e.header&&{...e.header},packet:e.packet?.id,packetKind:e.packet?.kind})));
  }
  assert.equal(s.status,expected,s.current?.description);return events;
}
function run(s,type='web',payload={}){assert(s.start(type,payload));return finish(s);}
function noNat(s){
  assert(Object.values(s.net.nat).every(n=>n.rows.length===0));assert.equal(s.net.vpn.rows.length,0);
  for(const p of s.packets.values()){
    assert.deepEqual(p.natHistory,[]);
    for(const trace of p.vpnHistory||[])assert.deepEqual(trace.natHistory,[]);
  }
}
test('Base web keeps the actual laptop/server tuple on every hop in both directions',()=>{
  const s=create(),events=run(s),request=[...s.packets.values()].find(p=>p.kind==='http-request'),reply=[...s.packets.values()].find(p=>p.kind==='http-response');
  assert.deepEqual(s.net.packetHeader(request),{protocol:'TCP',src:'192.168.10.10',sport:51000,dst:'203.0.113.10',dport:80});
  assert.deepEqual(s.net.packetHeader(reply),{protocol:'TCP',src:request.dst,sport:80,dst:request.src,dport:51000});
  for(const p of [request,reply]){
    const hops=events.filter(e=>e.kind==='hop'&&e.packet===p.id);assert(hops.length>5);
    for(const e of hops)assert.deepEqual(e.header,p.initialHeader,e.link);
    assert.equal(p.state,'delivered');
  }
  assert.equal(s.net.server.lastRequest.sourceIp,s.net.nodes.laptop.ip);noNat(s);
  assert(s.net.nodes.edge.routes.some(r=>r.prefix===HOME));
});
test('NAT is opt-in independently of every extension and changes network mode',()=>{
  const base=new LabSettings(),nat=new LabSettings({details:{nat:true}});
  assert(!base.sameNetwork(nat));assert(!nat.sameNetwork(base));assert(nat.sameNetwork(new LabSettings(nat.toJSON())));
  assert(base.sameNetwork(new LabSettings({details:{routes:true,devices:true,headers:true}})));
  for(const f of LAB_FEATURES)assert(!new LabSettings({features:[f.id]}).details.nat,f.id);
  const s=create([],true),events=run(s),request=[...s.packets.values()].find(p=>p.kind==='http-request');
  assert.equal(request.src,s.net.natAddress('home'));assert.equal(request.sport,51000);
  assert(events.some(e=>e.kind==='hop'&&e.link==='uplink'&&e.header.src==='192.0.2.1'));
  assert.equal(s.net.nat.home.rows.length,1);assert.equal(request.natHistory.length,1);
  assert(s.net.nodes.edge.routes.every(r=>r.prefix!==HOME&&r.prefix!==FRIEND));
});
test('Direct return routing works over each home access, both mobile attachments, satellite and cafe Wi-Fi',()=>{
  for(const [device,mode] of [['laptop','cable'],['laptop','wifi'],['friend','cable'],['friend','wifi'],['cabin','cable'],['cabin','wifi'],['phone','wifi'],['phone','cellular'],['phone','fallback'],['cafe','trusted'],['cafe','rogue']]){
    const s=create(['friend','satellite','mobile','wifi','mitm','dns','tls']);
    if(device==='cafe'){
      if(mode==='rogue')s.mitm.configure(true,'http');
      assert(s.net.setCafeHotspot(mode,...(mode==='trusted'?[s.net.cafeWifi.password]:[])));
    }
    else if(mode==='fallback')s.net.toggleNode('bts-lipova');
    else if(s.net.access[device].mode!==mode)assert(s.net.setAccess(device,mode));
    const ip=s.net.nodes[device].ip,events=run(s,'web',{device,address:'https://youtube.test/'});
    for(const p of s.packets.values()){
      assert.deepEqual(s.net.packetHeader(p),p.initialHeader,`${device}/${mode}/${p.kind}`);
      assert.equal(p.source===device?p.src:p.dst,ip);
    }
    assert.equal(s.net.server.lastRequest.sourceIp,ip);noNat(s);
    if(mode==='fallback')assert(events.some(e=>e.link==='bts-park-uplink'));
    if(device==='cabin')assert(events.some(e=>e.link==='sat-uplink'));
  }
});
test('SMTP, IMAP, chatbot and cloud retain real device endpoints without NAT',()=>{
  const s=create(['mail','chatbot','cloud']);
  const actions=[['mail-send',{device:'laptop',target:'friend',subject:'Bez NAT',body:'Pozdrav přes síť'}],['mail-check',{device:'friend'}],['chatbot',{device:'friend',prompt:'Ahoj'}],['cloud',{device:'laptop',request:{op:'list'}}]];
  for(const [type,payload] of actions){
    run(s,type,payload);noNat(s);
    for(const p of s.packets.values())assert.deepEqual(s.net.packetHeader(p),p.initialHeader,p.kind);
  }
  assert.equal(s.net.phishing.clients.friend.inbox.body,'Pozdrav přes síť');
});
test('Instagram checks, opposite messages, queued delivery and read receipts use direct channels',()=>{
  const s=create(['instagram']);
  run(s,'message',{device:'laptop',text:'První'});noNat(s);
  assert.equal(s.net.instagramChannel('friend').ip,s.net.nodes.friend.ip);
  assert(s.markRead());finish(s);assert.equal(s.net.sender.state,'read');noNat(s);
  run(s,'message',{device:'friend',text:'Odpověď'});noNat(s);
  assert([...s.packets.values()].some(p=>p.kind==='ig-check'&&p.source==='laptop'));
  s.net.setAccess('friend','offline');
  assert(s.start('message',{device:'laptop',text:'Počkám'}));finish(s,'waiting');
  s.net.setAccess('friend','cable');assert(s.resumePending());finish(s);noNat(s);
  assert.equal(s.net.friend.text,'Počkám');
});
test('VPN without NAT routes tunnel addresses back through the VPN endpoint with no address or port translation',()=>{
  for(const [device,mode] of [['laptop','cable'],['friend','wifi'],['phone','cellular'],['phone','wifi'],['cabin','wifi'],['cafe','trusted']]){
    const s=create(['vpn','friend','mobile','satellite','wifi','mitm','dns','tls']);
    if(device==='cafe')s.net.setCafeHotspot('trusted',s.net.cafeWifi.password);
    else if(s.net.access[device].mode!==mode)s.net.setAccess(device,mode);
    assert(s.net.setVPN(device,true));const ip=s.net.nodes[device].ip,c=s.net.vpn.clients[device];
    const events=run(s,'web',{device,address:'https://youtube.test/',method:'POST',message:'Tunel bez NAT'});
    assert.equal(s.net.server.lastRequest.sourceIp,c.ip);assert.equal(s.net.browserFor(device).receipt,'Tunel bez NAT');
    assert.equal(c.peer.ip,ip);assert.equal(c.peer.port,c.port);assert(s.net.vpnPeerValid(device));noNat(s);
    const exits=events.filter(e=>e.kind==='origin'&&e.node==='vpn'&&!e.packetKind.startsWith('vpn-'));assert(exits.length);
    assert(exits.every(e=>e.header.src===c.ip));
    const outer=events.filter(e=>e.kind==='hop'&&e.packetKind==='vpn-outbound');assert(outer.length);
    assert(outer.every(e=>e.header.src===ip&&e.header.sport===c.port));
    const replies=events.filter(e=>e.kind==='hop'&&e.link==='vpn-server'&&e.to==='vpn'&&!e.packetKind.startsWith('vpn-'));assert(replies.length);
    assert(replies.every(e=>e.header.dst===c.ip));
  }
});
test('Two VPN Instagram clients with the same source port remain distinct without exit NAT',()=>{
  const s=create(['vpn','instagram','cloud']);s.net.setVPN('laptop',true);s.net.setVPN('friend',true);
  run(s,'message',{device:'laptop',text:'Přes tunely'});noNat(s);
  for(const device of ['laptop','friend'])assert.equal(s.net.instagramChannel(device).ip,s.net.vpn.clients[device].ip);
  assert(s.markRead());finish(s);assert.equal(s.net.sender.state,'read');noNat(s);
  run(s,'message',{device:'friend',text:'Zpět'});noNat(s);
  run(s,'cloud',{device:'laptop',request:{op:'list'}});noNat(s);
});
test('Direct routes follow outages and an unavailable VPN does not fall back to an unprotected path',()=>{
  const s=create(['vpn']);s.net.toggleLink('edge-north');
  const events=run(s);assert(events.some(e=>e.link==='edge-south'));noNat(s);
  s.net.setVPN('laptop',true);s.net.toggleNode('vpn');
  assert(s.start('web'));finish(s,'failed');assert(![...s.packets.values()].some(p=>p.kind==='http-request'&&p.state==='delivered'));noNat(s);
  s.net.toggleNode('vpn');assert(s.repeat());finish(s);noNat(s);
});

test('Hiding LAN/WAN keeps one map address even with NAT and other routing details enabled',()=>{
  const settings=LabSettings.full();settings.details.interfaces=false;
  const net=new Network(settings);
  for(const node of net.visibleNodes()){
    assert.deepEqual(net.displayInterfaces(node),[],node.id);
    assert.equal(net.displayIpLabel(node),net.displayIp(node),node.id);
  }
  assert.equal(net.displayIpLabel('home'),'192.0.2.1');
  for(const id of Object.keys(net.nat)){
    const lan=net.nodes[id].ip,wan=net.natAddress(id);
    assert.equal(net.displayIpLabel(id),wan,id);
    assert.notEqual(lan,wan,id);
    net.nodes[id].on=false;net.links[net.nat[id].wanLink].on=false;
    assert.equal(net.displayIpLabel(id),wan,`${id}: the configured address remains visible while offline`);
    assert.equal(net.nodes[id].ip,lan,`${id}: presentation does not overwrite the actual LAN address`);
  }
});
test('The LAN/WAN option exposes matching addresses for every translating router',()=>{
  const net=new Network(LabSettings.full());
  for(const id of Object.keys(net.nat)){
    const interfaces=net.displayInterfaces(id),lan=interfaces.filter(i=>i.scope==='LAN'),wan=interfaces.filter(i=>i.scope==='WAN');
    assert.equal(lan.length,1,id);assert.equal(wan.length,1,id);
    assert.equal(lan[0].ip,net.displayIp(id),id);
    assert.equal(wan[0].ip,net.natAddress(id),id);
    assert.equal(net.displayIpLabel(id),`LAN ${lan[0].ip}`,id);
    assert.notEqual(lan[0].ip,wan[0].ip,id);
  }
  const s=new Simulation(net),events=run(s);
  const outbound=events.find(e=>e.kind==='hop'&&e.link==='uplink'&&e.header.src===net.natAddress('home'));
  assert(outbound,'The WAN address shown in the interface overview is actually used for NAT');
  assert.equal(net.browser.content,net.server.title);
});
test('Interface details omit unavailable areas and describe transit and hosting routers without forcing LAN/WAN roles',()=>{
  const net=new Network(new LabSettings({details:{interfaces:true}}));
  for(const id of ['edge','hosting-router']){
    const interfaces=net.displayInterfaces(id);assert(interfaces.length>=2,id);
    assert(interfaces.every(i=>net.linkAvailable(net.links[i.link])),id);
  }
  assert(!net.displayInterfaces('edge').some(i=>net.links[i.link].medium==='backhaul'),'Disabled mobile interfaces stay hidden');
  assert(net.displayInterfaces('edge').every(i=>i.scope===null),'Transit links are not home LAN/WAN');
  assert.deepEqual(net.displayInterfaces('hosting-router').map(i=>i.scope).sort(),['LAN','WAN']);
  assert.deepEqual(net.displayInterfaces('laptop'),[],'Host addresses stay in the normal device presentation');
});

test('LAN/WAN presentation and NAT translation work in all four independent combinations',()=>{
  for(const interfaces of [false,true])for(const nat of [false,true]){
    const settings=new LabSettings({details:{interfaces,nat}}),net=new Network(settings),sim=new Simulation(net);
    assert.deepEqual(new LabSettings(settings.toJSON()).toJSON(),settings.toJSON());
    assert.equal(net.displayInterfaces('home').length,interfaces?2:0);
    assert.equal(net.displayIpLabel('home'),interfaces?'LAN 192.168.10.1':nat?'192.0.2.1':'192.168.10.1');
    const events=run(sim),request=[...sim.packets.values()].find(p=>p.kind==='http-request');
    assert.equal(net.server.lastRequest.sourceIp,nat?net.natAddress('home'):net.nodes.laptop.ip);
    assert.equal(request.natHistory.length,nat?1:0);
    assert.equal(net.nat.home.rows.length,nat?1:0);
    assert(events.some(e=>e.kind==='hop'&&e.link==='uplink'&&e.header.src===(nat?'192.0.2.1':'192.168.10.10')));
    assert.equal(net.browser.content,net.server.title);
    if(!nat)noNat(sim);
  }
});
test('Toggling only LAN/WAN preserves the network, active packets and NAT state',()=>{
  for(const nat of [false,true]){
    const settings=new LabSettings({details:{nat}}),shown=new LabSettings({details:{nat,interfaces:true}});
    assert(settings.sameNetwork(shown));assert(shown.sameNetwork(settings));
    const sim=new Simulation(new Network(settings));assert(sim.start('web'));
    for(let i=0;i<6;i++)sim.advanceFrame();
    const packets=sim.packets,rows=sim.net.nat.home.rows,routes=sim.net.nodes.home.routes;
    sim.net.settings=shown;
    assert.equal(sim.net.displayInterfaces('home').length,2);
    assert.strictEqual(sim.packets,packets);assert.strictEqual(sim.net.nat.home.rows,rows);assert.strictEqual(sim.net.nodes.home.routes,routes);
    finish(sim);assert.equal(sim.net.browser.content,sim.net.server.title);
    if(!nat)noNat(sim);
  }
});
