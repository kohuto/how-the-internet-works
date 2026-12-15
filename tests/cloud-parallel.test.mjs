import '../scripts/network.js';import '../scripts/settings.js';import '../scripts/cloud.js';import '../scripts/media.js';import '../scripts/web.js';import '../scripts/privacy.js';import '../scripts/auth.js';import '../scripts/vpn.js';import '../scripts/phishing.js';import '../scripts/mitm.js';import '../scripts/mail.js';import '../scripts/ads.js';import '../scripts/whatsapp.js';import '../scripts/simulation.js';import '../scripts/transfer-history.js';
import test from 'node:test';import assert from 'node:assert/strict';
const {Network,LabSettings,Simulation,TransferHistory}=globalThis.InternetLab;
const create=(features=[],details={})=>new Simulation(new Network(new LabSettings({features:['cloud',...features],details})));
const packets=s=>[...s.packets.values()];
const until=(s,predicate)=>{for(let i=0;s.status==='running'&&!predicate()&&i<8000;i++)s.advanceFrame();assert(predicate(),s.current?.description);};
const finish=s=>{for(let i=0;s.status==='running'&&i<8000;i++)s.advanceFrame();assert.notEqual(s.status,'running');};
const upload=(s,content='Souběžná data 🙂 '.repeat(50),device='laptop')=>{assert(s.start('cloud',{device,request:{op:'upload',name:'Souběžně.txt',content}}));};

test('A committed cloud write sends response and backup packets together across client networks and VPN/NAT',()=>{
  for(const [device,features,vpn] of [['laptop',[],false],['friend',[],false],['phone',['mobile'],false],['cabin',['satellite'],false],['laptop',['vpn'],true]]){
    const s=create(features,{nat:true,pat:true}),storage=s.net.cloud,content='Přesné bajty 🙂 '.repeat(60);if(vpn)s.net.setVPN(device,true);upload(s,content,device);
    until(s,()=>packets(s).some(p=>p.kind==='cloud-replica'&&p.state==='transit')&&packets(s).some(p=>s.vpn.logical(p).kind==='cloud-response'&&p.state==='transit'));
    assert.equal(storage.clients[device].state,'sending');assert(s.foregroundRunning);assert(s.replicaActive);assert.equal(storage.clients[device].catalog.length,0);assert(!storage.replicaCurrent());
    finish(s);assert.equal(s.status,'success',device);assert.equal(storage.clients[device].state,'ready');assert.equal(storage.files.size,1);assert.equal([...storage.files.values()][0].content,content);assert.deepEqual(storage.replica.files,storage.files);assert(!s.replicaActive);
  }
});

test('A fast backup cannot finish the client transfer or publish an undelivered acknowledgement',()=>{
  const s=create(),storage=s.net.cloud;upload(s,'Krátká data');until(s,()=>storage.replicaCurrent()&&storage.files.size===1);
  assert.equal(s.status,'running');assert(s.foregroundRunning);assert(!s.replicaActive);assert.equal(s.replicaResult,null);assert.equal(storage.clients.laptop.state,'sending');assert.equal(storage.clients.laptop.catalog.length,0);
  assert(s.queue.some(e=>e.packet?.kind==='cloud-response'));assert(!s.queue.some(e=>s.replicaEvent(e)));finish(s);assert.equal(s.status,'success');assert.equal(storage.clients.laptop.catalog.length,1);
});

test('A fast client response unlocks Cloud and leaves only the unfinished backup in flight',()=>{
  const s=create(),storage=s.net.cloud;upload(s,'Delší soubor 🙂 '.repeat(70));until(s,()=>storage.clients.laptop.state==='ready');
  assert(s.replicaActive);assert.equal(s.replicaResult.status,'success');assert(!s.foregroundRunning);assert.equal(s.status,'running');assert(!storage.replicaCurrent());assert(s.queue.length);assert(s.queue.every(e=>s.replicaEvent(e)));
  const resultSerial=storage.clients.laptop.resultSerial;finish(s);assert.equal(s.status,'success');assert.equal(storage.clients.laptop.resultSerial,resultSerial);assert(storage.replicaCurrent());
});

test('A failed backup before client delivery preserves the response and retries after the link recovers',()=>{
  const s=create(),storage=s.net.cloud,before=structuredClone(storage.replica.files);upload(s);until(s,()=>packets(s).some(p=>p.kind==='cloud-replica'&&p.state==='transit'));
  assert.equal(storage.clients.laptop.state,'sending');s.net.toggleLink('replica-server');finish(s);
  assert.equal(s.status,'success');assert.equal(storage.clients.laptop.state,'ready');assert.equal(storage.replica.state,'pending');assert.deepEqual(storage.replica.files,before);assert(!s.replicaActive);assert.equal(s.replicaStream,null);
  s.net.toggleLink('replica-server');assert(s.resumeReplication());finish(s);assert(storage.replicaCurrent());assert.deepEqual(storage.replica.files,storage.files);
});

test('A failed client response does not cancel the independently committed backup',()=>{
  const s=create(),storage=s.net.cloud;upload(s);until(s,()=>s.replicaActive);
  s.net.setAccess('laptop','offline');s.connectionChanged('laptop');assert.equal(s.replicaResult.status,'failed');assert.equal(s.status,'running');assert(s.queue.every(e=>s.replicaEvent(e)));finish(s);
  assert.equal(s.status,'failed');assert.equal(storage.clients.laptop.state,'error');assert.equal(storage.clients.laptop.catalog.length,0);assert(storage.replicaCurrent());assert.deepEqual(storage.replica.files,storage.files);
});

test('Cancelling overlapping response and backup leaves the primary commit intact and no late work',()=>{
  const s=create(),storage=s.net.cloud,before=structuredClone(storage.replica.files);upload(s);until(s,()=>packets(s).some(p=>p.kind==='cloud-replica'&&p.state==='transit'));
  assert(s.foregroundRunning);assert(s.cancel());assert.equal(s.status,'cancelled');assert.equal(s.queue.length,0);assert(!s.replicaActive);assert.equal(s.replicaStream,null);assert.equal(s.replicaResult,null);assert.equal(storage.files.size,1);assert.deepEqual(storage.replica.files,before);assert.equal(storage.replica.state,'pending');assert.equal(s.advanceFrame(),null);
  assert(s.start('cloud',{device:'laptop',request:{op:'list'}}));finish(s);assert.equal(storage.clients.laptop.catalog.length,1);assert(storage.replicaCurrent());
});

test('Backward and forward stepping restore both partial TCP streams and can continue from their real buffers',()=>{
  const s=create(),h=new TransferHistory(s,{step:()=>s.advanceStep()}),storage=s.net.cloud;upload(s);
  const step=()=>{h.advance();h.presented();};
  for(let i=0;s.status==='running'&&!(s.tcpStream?.received>0&&s.replicaStream?.received>0)&&i<8000;i++)step();
  assert(s.tcpStream?.received>0);assert(s.replicaStream?.received>0);assert.notEqual(s.tcpStream,s.replicaStream);
  const state=()=>structuredClone({time:s.time,client:s.tcpStream?.bytes,clientCount:s.tcpStream?.received,backup:s.replicaStream?.bytes,backupCount:s.replicaStream?.received,replica:storage.replica,files:storage.files});
  const before=state();step();const after=state();assert(h.back());h.presented();assert.deepEqual(state(),before);step();assert.deepEqual(state(),after);assert(h.back());h.presented();h.reset();
  for(let i=0;s.status==='running'&&i<8000;i++)step();assert.equal(s.status,'success');assert.equal(storage.files.size,1);assert.deepEqual(storage.replica.files,storage.files);assert.equal(storage.clients.laptop.resultSerial,1);
});
