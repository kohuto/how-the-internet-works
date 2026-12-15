import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';import '../scripts/simulation.js';import '../scripts/browser-navigation.js';import '../scripts/map.js';import '../scripts/auth-ui.js';import '../scripts/privacy-ui.js';import '../scripts/browser-ui.js';import '../scripts/transfer-journey.js';import '../scripts/transfer-history.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,LabSettings,Simulation,BrowserNavigation,browserView,TransferFailureFeedback,TransferJourney,TransferHistory}=globalThis.InternetLab;
const create=(features=[])=>{const s=new Simulation(new Network(new LabSettings({features}))),nav=new BrowserNavigation(s.net);return {s,nav,ui:{browserNavigation:nav,address:'http://youtube.test/'}};};
const finish=t=>{for(let i=0;t.s.status==='running'&&i<8000;i++){t.s.advanceStep();t.nav.sync(t.s);}assert.notEqual(t.s.status,'running');};
const start=(t,address='http://youtube.test/')=>{assert(t.s.start('web',{address}));t.nav.sync(t.s);};
function clock(){
  let now=0,id=0;const tasks=new Map();
  const setTimer=(fn,ms)=>{tasks.set(++id,{at:now+ms,fn});return id;},clearTimer=id=>tasks.delete(id);
  return {tasks,options:{setTimer,clearTimer,now:()=>now},tick(ms){const end=now+ms;for(;;){const next=[...tasks].sort((a,b)=>a[1].at-b[1].at)[0];if(!next||next[1].at>end)break;tasks.delete(next[0]);now=next[1].at;next[1].fn();}now=end;}};
}
const view=(t,feedback)=>{t.ui.webFailureWait=feedback?.browserWait;return browserView(t.s.net,t.s,t.ui);};
const broken=()=>{const t=create();t.s.net.toggleNode('home');start(t);finish(t);assert.equal(t.s.status,'failed');return t;};

test('Four browser messages follow actual offline, lost-path, DNS and certificate failures',()=>{
  for(const [code,title,features,prepare,address] of [
    ['offline','Nejsi připojený k síti.',[],s=>s.net.setAccess('laptop','offline')],
    ['timeout','Server neodpověděl.',[],s=>s.net.toggleNode('home')],
    ['dns','Adresu webu se nepodařilo zjistit.',['dns'],s=>s.net.toggleNode('dns')],
    ['tls','Zabezpečené spojení se nepodařilo ověřit.',['tls'],s=>s.net.server.certificate.valid=false,'https://youtube.test/']
  ]){
    const t=create(features);prepare(t.s);start(t,address);finish(t);assert.equal(t.s.status,'failed');assert.equal(t.s.browser().errorCode,code);
    const html=view(t);assert(html.includes(`<h3>${title}</h3>`));assert(html.includes('Zkusit znovu'));assert(!html.includes(t.s.browser().error),'The browser must not expose the omniscient network diagnosis');
    if(code==='offline')assert.equal(t.s.packets.size,0);
    if(code==='tls'){assert([...t.s.packets.values()].every(p=>p.state!=='lost'));assert(![...t.s.packets.values()].some(p=>p.kind==='https-request'));}
  }
});

test('A silent firewall drop and a disconnected router produce a timeout rather than claiming the browser knows the failing device',()=>{
  for(const firewall of [false,true]){
    const t=create(firewall?['firewall']:[]);if(firewall)t.s.net.firewall.configure('http',true);else t.s.net.toggleNode('home');start(t);finish(t);
    assert.equal(t.s.browser().errorCode,'timeout');assert(t.s.current.packet.state==='lost');assert(view(t).includes('Vypršel časový limit připojení.'));assert(!view(t).includes('Firewall:'));assert(!view(t).includes('je vypnutý'));
  }
});

test('DNS inside a VPN keeps its DNS diagnosis, while a warmed DNS cache does not fabricate a new lookup',()=>{
  const t=create(['dns','vpn']);t.s.net.setVPN('laptop',true);t.s.net.toggleNode('dns');start(t);finish(t);assert.equal(t.s.browser().errorCode,'dns');
  const warm=create(['dns']);start(warm);finish(warm);assert.equal(warm.s.status,'success');warm.s.net.toggleNode('dns');warm.s.net.toggleNode('home');start(warm);finish(warm);
  assert.equal(warm.s.browser().errorCode,'timeout');assert(![...warm.s.packets.values()].some(p=>p.kind.startsWith('dns-')));
});

test('A lost packet is visible first, then disappears before the browser error and before automatic return',()=>{
  const t=broken(),c=clock();let changes=0,restored=0;
  const feedback=new TransferFailureFeedback({...c.options,onChange:()=>changes++}),journey=new TransferJourney({...c.options,onRestore:()=>restored++});
  journey.begin(t.s,{device:'laptop'});feedback.observe(t.s);journey.observe(t.s,{blocked:!!feedback.browserWait});
  const event=t.s.current,packet=event.packet,model={time:t.s.time,steps:t.s.steps,count:t.s.packets.size,error:t.s.browser().error};
  assert.equal(feedback.mapEvent(event).packet,packet);assert(view(t,feedback).includes('Načítání stránky…'));assert(!view(t,feedback).includes('<h3>Server neodpověděl.</h3>'));
  c.tick(599);assert.equal(feedback.mapEvent(event).packet,packet);assert.equal(restored,0);
  c.tick(1);assert.equal(feedback.mapEvent(event).packet,null);assert(feedback.browserWait);assert.equal(packet.state,'lost');
  c.tick(699);assert(feedback.browserWait);assert.equal(restored,0);c.tick(1);assert.equal(feedback.browserWait,null);assert(view(t,feedback).includes('<h3>Server neodpověděl.</h3>'));
  journey.observe(t.s);c.tick(700);assert.equal(restored,1);assert.equal(changes,2);assert.deepEqual({time:t.s.time,steps:t.s.steps,count:t.s.packets.size,error:t.s.browser().error},model,'Feedback cannot fabricate retransmissions, advance the model or alter its diagnosis');
});

test('Packet and settings inspection pause the feedback timer without restarting it on ordinary renders',()=>{
  const t=broken(),c=clock(),f=new TransferFailureFeedback(c.options);f.observe(t.s);c.tick(250);f.observe(t.s,{blocked:true});c.tick(5000);assert.equal(f.state.phase,'loss');assert.equal(c.tasks.size,0);
  f.observe(t.s);c.tick(349);f.observe(t.s);assert.equal(f.state.phase,'loss');assert.equal(c.tasks.size,1);c.tick(1);assert.equal(f.state.phase,'waiting');
  f.observe(t.s,{blocked:true});c.tick(5000);assert(f.browserWait);f.observe(t.s);c.tick(700);assert.equal(f.browserWait,null);
});

test('A new action, cancellation or model replacement invalidates pending feedback callbacks',()=>{
  const t=broken(),c=clock(),f=new TransferFailureFeedback(c.options);f.observe(t.s);assert(c.tasks.size);
  t.s.net.toggleNode('home');start(t);f.observe(t.s);assert.equal(f.state,null);assert.equal(c.tasks.size,0);assert.equal(t.s.browser().errorCode,null);finish(t);c.tick(5000);assert.equal(t.s.browser().state,'ready');
  t.s.net.toggleNode('home');start(t);finish(t);f.observe(t.s);assert(f.browserWait);start(t);assert(t.s.cancel());f.observe(t.s);assert.equal(c.tasks.size,0);assert.equal(f.state,null);
  const replacement=broken();f.observe(replacement.s);assert(c.tasks.size);f.observe(create().s);assert.equal(c.tasks.size,0);c.tick(5000);assert.equal(f.state,null);
});

test('Backward history clears a failed view and replaying the failure shows a fresh loss indicator',()=>{
  const t=create(),c=clock(),f=new TransferFailureFeedback(c.options),h=new TransferHistory(t.s,{step:()=>t.s.advanceStep()});t.s.net.toggleNode('home');start(t);
  while(t.s.status==='running'){h.advance();h.presented();}f.observe(t.s);c.tick(1300);assert.equal(f.state.phase,'ready');
  assert(h.back());h.presented();f.observe(t.s);assert.equal(f.state,null);h.advance();h.presented();f.observe(t.s);assert.equal(f.state.phase,'loss');assert(f.mapEvent(t.s.current).packet);c.tick(600);assert.equal(f.mapEvent(t.s.current).packet,null);
});

test('Errors on reloading preserve the delivered document and show the friendly message inside the browser',()=>{
  const t=create();t.ui.authDraft={laptop:{mode:'login',username:'ctenar1',password:'1234'}};start(t);finish(t);const document=t.s.browser().content;t.s.net.toggleNode('home');start(t);finish(t);
  const html=view(t);assert.equal(t.s.browser().content,document);assert(html.includes('browser-document-notice'));assert(html.includes('Vypršel časový limit připojení.'));assert(!html.includes(t.s.browser().error));
});
