import '../scripts/network.js';
import '../scripts/settings.js';
import '../scripts/cloud.js';
import '../scripts/media.js';
import '../scripts/web.js';
import '../scripts/privacy.js';
import '../scripts/auth.js';
import '../scripts/vpn.js';
import '../scripts/phishing.js';
import '../scripts/mitm.js';
import '../scripts/mail.js';
import '../scripts/ads.js';
import '../scripts/simulation.js';
import '../scripts/map.js';
import '../scripts/packet-ui.js';
import '../scripts/firewall-ui.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const {Network,LabSettings,Simulation,firewallPanel,packetView}=globalThis.InternetLab;
const create=(features=['firewall'],nat=false)=>new Simulation(new Network(new LabSettings({features,details:{nat}})));
function finish(s,status='success') {
  const events=[];
  for(let n=0;s.status==='running'&&n<15000;n++){s.advanceFrame();events.push(...s.frame);}
  assert.equal(s.status,status,s.current?.description);return events;
}
function web(s,address='http://youtube.test/',status='success',device='laptop') {
  assert(s.start('web',{address,device}));return finish(s,status);
}
const outgoing=(extra={})=>({id:'probe',protocol:'TCP',src:'192.168.10.10',sport:51000,dst:'203.0.113.11',dport:443,...extra});
const reverse=p=>({...p,src:p.dst,sport:p.dport,dst:p.src,dport:p.sport});

test('Firewall is optional, independent and leaves the base topology and transfers unchanged',()=>{
  const s=create([]);assert(!s.net.firewall.available());assert(!s.net.firewall.configure('http',true));
  web(s);assert.equal(s.net.firewall.logs.length,0);
  const enabled=new LabSettings().toggle('firewall',true);assert(enabled.has('firewall'));assert.equal(enabled.enabled.size,1);
  assert(new LabSettings(enabled.toJSON()).has('firewall'));assert(!enabled.toggle('firewall',false).has('firewall'));
  assert.deepEqual(create().net.visibleNodes().map(n=>n.id),s.net.visibleNodes().map(n=>n.id));
});

test('Blocked HTTP stops at the actual router before NAT, server processing or a reply',()=>{
  const s=create(['firewall'],true);s.net.firewall.configure('http',true);web(s,undefined,'failed');
  const p=[...s.packets.values()][0];assert.equal(p.state,'lost');assert.equal(p.location,'home');assert.equal(p.firewall.rule,'http');
  assert.equal(s.packets.size,1);assert.equal(s.net.server.lastRequest,null);assert.equal(s.net.nat.home.rows.length,0);
  assert.equal(s.net.browser.state,'error');assert.match(s.current.description,/Firewall.*HTTP/);assert.equal(s.current.title,'Firewall zablokoval paket');
  assert.match(packetView(s.net,p),/Zablokováno firewallem/);assert.equal(s.net.nodes.home.lastDecision.kind,'firewall-drop');
});

test('HTTP can be blocked while HTTPS and its stateful replies work, with DNS, NAT and detailed TLS independently',()=>{
  for(const nat of [false,true])for(const detail of [false,true]) {
    const s=create(['firewall','dns',detail?'tls':'https'],nat);s.net.firewall.configure('http',true);
    web(s,'http://youtube.test/','failed');web(s,'https://youtube.test/');
    assert(s.net.browser.loadedSecure);assert(s.net.firewall.logs.some(d=>d.direction==='in'&&d.rule==='established'));
    assert(s.net.firewall.logs.some(d=>d.header.protocol==='UDP'&&d.header.dport===53));
    assert.equal(s.net.firewall.blocked,1);assert.equal(s.net.firewall.last.action,'allow');
    if(nat){assert(s.net.nat.home.rows.length>0);assert(s.net.firewall.logs.filter(d=>d.direction==='in').every(d=>d.header.dst==='192.168.10.10'));}
  }
});

test('Library IP rule blocks both HTTP and HTTPS and leaves another web server reachable',()=>{
  const s=create(['firewall','https','ads']);s.net.firewall.configure('library',true);
  for(const protocol of ['http','https']){web(s,`${protocol}://youtube.test/`,'failed');assert.equal(s.net.firewall.last.rule,'library');}
  web(s,'https://obchod.test/');assert.equal(s.net.firewall.last.action,'allow');
  s.net.firewall.configure('library',false);web(s,'https://youtube.test/');
});

test('Stateful return matching uses the protocol and both endpoint addresses and ports',()=>{
  const fw=create().net.firewall,p=outgoing(),reply=reverse(p);
  assert.equal(fw.inspect('home',reply,'uplink','switch-home').rule,'incoming');
  assert.equal(fw.inspect('home',p,'switch-home','uplink').action,'allow');
  assert.equal(fw.inspect('home',reply,'uplink','switch-home').rule,'established');
  for(const altered of [{src:'203.0.113.12'},{sport:80},{dport:51001},{dst:'192.168.10.30'},{protocol:'UDP'}]) {
    assert.equal(fw.inspect('home',{...reply,...altered},'uplink','switch-home').action,'block');
  }
});

test('Rules use visible headers rather than labels or hidden application contents',()=>{
  const fw=create().net.firewall;fw.configure('http',true);
  assert.equal(fw.inspect('home',outgoing({label:'HTTP',payload:{text:'GET'},dport:443}),'switch-home','uplink').action,'allow');
  assert.equal(fw.inspect('home',outgoing({label:'HTTPS',dport:80}),'switch-home','uplink').rule,'http');
  assert.equal(fw.inspect('home',outgoing({protocol:'UDP',dport:80}),'switch-home','uplink').action,'allow');
  assert.equal(fw.inspect('friend-home',outgoing(),'friend-switch-home','friend-uplink'),null);
  assert.equal(fw.inspect('home',outgoing(),'switch-home','switch-home'),null);
});

test('A VPN tunnel is filtered by its outer IP/UDP header without leaking its encrypted library request',()=>{
  for(const nat of [false,true]) {
    const s=create(['firewall','vpn'],nat);s.net.firewall.configure('http',true);s.net.firewall.configure('library',true);
    assert(s.net.setVPN('laptop',true));web(s);
    assert.equal(s.net.firewall.blocked,0);assert(s.net.firewall.allowed>0);
    assert(s.net.firewall.logs.every(d=>d.header.protocol==='UDP'));
    assert(s.net.firewall.logs.every(d=>[d.header.src,d.header.dst].includes(s.net.nodes.vpn.ip)));
  }
});

test('The home firewall does not filter local printing, another home or mobile access',()=>{
  const s=create(['firewall','printer','friend','mobile']);s.net.firewall.configure('http',true);s.net.firewall.configure('library',true);
  assert(s.start('print',{document:'Místní tisk'}));finish(s);
  web(s,undefined,'success','friend');web(s,undefined,'success','phone');assert.equal(s.net.firewall.logs.length,0);
});

test('Turning the firewall off bypasses rules; enabling or changing policy clears remembered connections',()=>{
  const s=create();const fw=s.net.firewall,p=outgoing();fw.inspect('home',p,'switch-home','uplink');assert.equal(fw.connections.size,1);
  assert(fw.configure('http',true));assert.equal(fw.connections.size,0);web(s,undefined,'failed');
  assert(fw.configure('enabled',false));const count=fw.logs.length;web(s);assert.equal(fw.logs.length,count);assert(fw.rules.http);
  assert(fw.configure('enabled',true));web(s,undefined,'failed');assert.equal(fw.blocked,2);
  assert(!fw.configure('http','false'));assert(!fw.configure('unknown',true));
});

test('Router or client power loss removes connection state while preserving configured rules',()=>{
  const s=create(),fw=s.net.firewall,p=outgoing();fw.configure('http',true);fw.inspect('home',p,'switch-home','uplink');
  s.net.toggleNode('home');assert.equal(fw.connections.size,0);assert(fw.rules.http);s.net.toggleNode('home');
  fw.inspect('home',p,'switch-home','uplink');assert.equal(fw.connections.size,1);
  s.net.toggleNode('laptop');assert.equal(fw.connections.size,0);assert(fw.rules.http);
});

test('Logs are bounded snapshots, and UI controls are unavailable during a transfer with escaped reasons',()=>{
  const s=create(),fw=s.net.firewall,p=outgoing();for(let i=0;i<30;i++)fw.inspect('home',{...p,id:`packet-${i}`},'switch-home','uplink');
  assert.equal(fw.logs.length,24);assert.equal(fw.allowed,30);p.src='changed';assert.equal(fw.last.header.src,'192.168.10.10');
  fw.last.reason='<img src=x onerror=alert(1)>';const html=firewallPanel(s.net,s,s.net.nodes.home);
  assert(!html.includes('<img'));assert(html.includes('&lt;img'));assert.equal(firewallPanel(s.net,s,s.net.nodes['friend-home']),'');
  s.status='running';const busy=firewallPanel(s.net,s,s.net.nodes.home);assert.match(busy,/data-firewall-control="enabled"[^>]*disabled/);assert.equal((busy.match(/<select[^>]*disabled/g)||[]).length,2);
  assert.equal(firewallPanel(create([]).net,s,s.net.nodes.home),'');
});
