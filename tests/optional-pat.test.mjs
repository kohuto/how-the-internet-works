import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';
import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/privacy.js';
import '../scripts/auth.js';import '../scripts/ads.js';import '../scripts/simulation.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,Simulation,LabSettings}=globalThis.InternetLab;
const create=(features=[],details={})=>new Simulation(new Network(new LabSettings({features,details})));
function finish(sim,expected='success') {
  for(let i=0;sim.status==='running'&&i<12000;i++)sim.advanceFrame();
  assert.equal(sim.status,expected,sim.current?.description);
}
function run(sim,type='web',payload={},expected='success'){assert(sim.start(type,payload));finish(sim,expected);}
const probe=(net,device,extra={})=>({id:'probe',protocol:'TCP',src:net.nodes[device].ip,sport:51000,dst:net.nodes.web.ip,dport:80,natHistory:[],...extra});
const reply=row=>({protocol:row.protocol,src:row.remoteIp,sport:row.remotePort,dst:row.outsideIp,dport:row.outsidePort,natHistory:[]});

test('PAT is opt-in, automatically enables NAT and prevents disabling its dependency',()=>{
  const base=new LabSettings();assert(!base.details.pat);assert(!base.details.nat);
  const pat=base.toggleDetail('pat',true);
  assert(pat.details.pat&&pat.details.nat);assert.deepEqual(pat.detailRequiredBy('nat').map(d=>d.id),['pat']);
  assert.strictEqual(pat.toggleDetail('nat',false),pat);
  assert(new LabSettings({details:{pat:true,nat:false}}).details.nat);
  assert.deepEqual(new LabSettings(pat.toJSON()).toJSON(),pat.toJSON());
  const nat=pat.toggleDetail('pat',false);assert(nat.details.nat&&!nat.details.pat);assert(!nat.detailRequiredBy('nat').length);
  assert(!nat.toggleDetail('nat',false).details.nat);
  assert(!nat.sameNetwork(pat),'Changing translation mode resets the network');
  assert(nat.sameNetwork(nat.toggleDetail('interfaces',true)),'Showing interfaces does not reset translations');
  assert(!new LabSettings().details.pat,'A fresh session clears PAT');
});
test('NAT alone preserves TCP and UDP ports; PAT changes them and both modes restore replies',()=>{
  for(const pat of [false,true]){
    const sim=create(['dns'],{nat:true,pat});run(sim);
    for(const kind of ['dns-query','http-request']){
      const p=[...sim.packets.values()].find(p=>p.kind===kind),trace=p.natHistory[0];assert(trace,kind);
      assert.equal(trace.before.src,'192.168.10.10');assert.equal(trace.after.src,'192.0.2.1');
      assert.equal(trace.before.dport,trace.after.dport);
      assert.equal(trace.before.sport===trace.after.sport,!pat,kind);
      const response=[...sim.packets.values()].find(p=>p.kind===(kind==='dns-query'?'dns-response':'http-response'));
      assert.equal(response.state,'delivered');assert.equal(response.dst,'192.168.10.10');assert.equal(response.dport,trace.before.sport);
    }
    assert(sim.net.nat.home.rows.every(r=>pat?r.outsidePort!==r.insidePort:r.outsidePort===r.insidePort));
    if(!pat)assert.equal(sim.net.nat.home.nextPort,40000,'No translated port is allocated');
  }
});
test('NAT-only collisions leave the first mapping and packet intact, rather than misdelivering replies',()=>{
  const sim=create(['phone'],{nat:true}),net=sim.net;
  const first=probe(net,'laptop');assert(!net.natOutgoing('home',first,'switch-home','uplink').blocked);
  const second=probe(net,'phone'),before=structuredClone(second),blocked=net.natOutgoing('home',second,'switch-home','uplink');
  assert(blocked.blocked);assert.match(blocked.reason,/PAT/);assert.deepEqual(second,before);assert.equal(net.nat.home.rows.length,1);
  const incoming=reply(net.nat.home.rows[0]);assert(!net.natIncoming('home',incoming,'uplink').blocked);
  assert.equal(incoming.dst,net.nodes.laptop.ip);assert.equal(incoming.dport,51000);
});
test('NAT-only allows distinct source ports, destination endpoints and TCP/UDP namespaces',()=>{
  const sim=create(['phone'],{nat:true}),net=sim.net;
  const packets=[probe(net,'laptop'),probe(net,'phone',{sport:51001}),probe(net,'phone',{dport:443}),probe(net,'phone',{protocol:'UDP'})];
  for(const p of packets){const sport=p.sport;assert(!net.natOutgoing('home',p,'switch-home','uplink').blocked);assert.equal(p.sport,sport);}
  for(const row of net.nat.home.rows){const incoming=reply(row);assert(!net.natIncoming('home',incoming,'uplink').blocked);assert.equal(incoming.dst,row.insideIp);assert.equal(incoming.dport,row.insidePort);}
});
test('PAT resolves identical source ports for multiple clients with distinct return mappings',()=>{
  const sim=create(['phone'],{pat:true}),net=sim.net;
  for(const device of ['laptop','phone'])assert(!net.natOutgoing('home',probe(net,device),'switch-home','uplink').blocked);
  const rows=net.nat.home.rows;assert.equal(rows.length,2);assert.notEqual(rows[0].outsidePort,rows[1].outsidePort);
  for(const row of rows){const incoming=reply(row);assert(!net.natIncoming('home',incoming,'uplink').blocked);assert.equal(incoming.dst,row.insideIp);assert.equal(incoming.dport,51000);}
});
test('NAT-only web works over home Wi-Fi, Matej, satellite and cafe without changing ports',()=>{
  for(const [device,mode] of [['laptop','wifi'],['friend','wifi'],['cabin','wifi'],['cafe','trusted']]){
    const sim=create(['friend','satellite','wifi','mitm','dns'],{nat:true});
    if(device==='cafe')assert(sim.net.setCafeHotspot('trusted',sim.net.cafeWifi.password));
    else if(sim.net.access[device].mode!==mode)assert(sim.net.setAccess(device,mode));
    run(sim,'web',{device});assert.equal(sim.net.browserFor(device).content,sim.net.server.title);
    const rows=sim.net.nat[sim.net.natRouterFor(device)].rows;assert(rows.length);assert(rows.every(r=>r.insidePort===r.outsidePort));
  }
});
test('NAT-only mail, cloud and Instagram retain delivery and read receipts',()=>{
  const sim=create(['mail','cloud','instagram'],{nat:true});
  run(sim,'mail-send',{device:'laptop',target:'friend',subject:'Bez PAT',body:'Stejný port'});run(sim,'mail-check',{device:'friend'});
  assert.equal(sim.net.phishing.clients.friend.inbox.body,'Stejný port');
  run(sim,'cloud',{device:'laptop',request:{op:'list'}});assert.equal(sim.net.cloud.clients.laptop.state,'ready');
  run(sim,'message',{device:'laptop',text:'Bez překladu portů'});assert.equal(sim.net.friend.text,'Bez překladu portů');
  assert(sim.markRead());finish(sim);assert.equal(sim.net.sender.state,'read');
  assert(Object.values(sim.net.nat).flatMap(n=>n.rows).every(r=>r.insidePort===r.outsidePort));
});
test('VPN preserves ports at the home and exit NAT without PAT and translates both with PAT',()=>{
  for(const pat of [false,true]){
    const sim=create(['vpn','dns'],{nat:true,pat});sim.net.setVPN('laptop',true);run(sim);
    assert(sim.net.vpnPeerValid('laptop'));assert.equal(sim.net.browser.content,sim.net.server.title);
    for(const rows of [sim.net.nat.home.rows,sim.net.vpn.rows]){assert(rows.length);assert(rows.every(r=>pat?r.insidePort!==r.outsidePort:r.insidePort===r.outsidePort));}
    if(!pat)assert.equal(sim.net.vpn.nextPort,55000,'The exit allocator is unused without PAT');
  }
});
test('VPN exit rejects ambiguous NAT-only bindings and PAT allows both clients',()=>{
  for(const pat of [false,true]){
    const sim=create(['vpn','mobile'],{nat:true,pat});sim.net.setVPN('laptop',true);sim.net.setVPN('phone',true);
    run(sim);run(sim,'web',{device:'phone'},pat?'success':'failed');
    if(pat)assert.equal(sim.net.phoneBrowser.content,sim.net.server.title);
    else{assert.match(sim.current.description,/PAT/);assert.equal(sim.net.phoneBrowser.content,null);assert.equal(sim.net.vpn.rows.filter(r=>r.protocol==='TCP').length,1);}
  }
});
