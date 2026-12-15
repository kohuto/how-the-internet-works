import '../scripts/network.js';
import '../scripts/map.js';
import '../scripts/tutorial.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const {TutorialState,TutorialPanel,tutorialProgress}=globalThis.InternetLab;
const snapshot=(extra={})=>({run:0,status:'idle',playing:false,settingsOpen:false,monitorOpen:false,device:'laptop',app:'desktop',packetOpen:false,isLibrary:false,libraryReady:false,...extra});

test('One continuous tutorial moves from settings directly to the laptop',()=>{
  const t=new TutorialState();t.start();assert.equal(t.step,'welcome');t.go('map');
  t.observe(snapshot({monitorOpen:true,app:'web'}));assert.equal(t.step,'map');
  t.go('settings');t.observe(snapshot());assert.equal(t.step,'settings');
  t.observe(snapshot({settingsOpen:true}));assert.equal(t.step,'settings-open');
  t.observe(snapshot({settingsOpen:true,run:1}));assert.equal(t.step,'settings-open');
  t.observe(snapshot({run:1}));assert.equal(t.step,'laptop');assert.equal(t.run,null);
  t.end();assert.equal(t.step,'idle');assert.equal(t.run,null);
});

test('Practice follows the actual laptop, browser, request, step, packet and delivered page',()=>{
  const t=new TutorialState();t.go('laptop');t.observe(snapshot({monitorOpen:true,device:'friend'}));assert.equal(t.step,'laptop');
  t.observe(snapshot({monitorOpen:true}));assert.equal(t.step,'browser');
  t.observe(snapshot({monitorOpen:true,app:'web'}));assert.equal(t.step,'library');
  t.observe(snapshot({monitorOpen:true,app:'web',run:4,status:'running',isLibrary:true}));assert.equal(t.step,'controls');assert.equal(t.run,4);
  const running=snapshot({run:4,status:'running',isLibrary:true});t.observe(running);assert.equal(t.step,'controls');
  t.stepped();assert.equal(t.step,'packet');t.observe({...running,packetOpen:true});assert.equal(t.step,'packet-detail');
  t.observe({...running,packetOpen:true});assert.equal(t.step,'packet-detail');t.observe(running);assert.equal(t.step,'finish-transfer');
  t.observe({...running,playing:true});assert.equal(t.step,'waiting');t.observe({...running,status:'success',libraryReady:true});assert.equal(t.step,'waiting');
  t.observe({...running,status:'success',libraryReady:true,monitorOpen:true});assert.equal(t.step,'result');
});

test('Closing the monitor or browser returns to the appropriate instruction without changing the model',()=>{
  const t=new TutorialState();t.go('library');t.observe(snapshot({monitorOpen:true}));assert.equal(t.step,'browser');
  t.observe(snapshot());assert.equal(t.step,'laptop');assert.equal(t.run,null);
});

test('An unrelated transfer never becomes the tutorial transfer and stale results never complete it',()=>{
  const t=new TutorialState();t.go('library');t.observe(snapshot({monitorOpen:true,app:'web',run:3,status:'running'}));assert.equal(t.step,'library');assert.equal(t.run,null);
  t.observe(snapshot({monitorOpen:true,app:'web',run:4,status:'running',isLibrary:true}));assert.equal(t.run,4);
  t.observe(snapshot({run:5,status:'success',libraryReady:true,monitorOpen:true}));assert.equal(t.step,'error');assert(t.error.includes('jiný přenos'));
});

test('Interrupted, failed and cancelled practice stays skippable and can be restarted',()=>{
  for(const status of ['failed','waiting','cancelled']){
    const t=new TutorialState();t.go('library');t.observe(snapshot({monitorOpen:true,app:'web',run:2,status:'running',isLibrary:true}));
    t.observe(snapshot({run:2,status,error:'Server je vypnutý.'}));assert.equal(t.step,'error');assert.equal(t.error,'Server je vypnutý.');
    t.end();assert.equal(t.step,'idle');t.start();assert.equal(t.step,'welcome');assert.equal(t.run,null);assert.equal(t.error,'');
  }
});

test('Letting the real transfer finish early shows its result rather than trapping the user in an obsolete step',()=>{
  for(const step of ['controls','packet','finish-transfer','waiting']){
    const t=new TutorialState();t.go(step);t.run=1;
    t.observe(snapshot({run:1,status:'success',libraryReady:true,monitorOpen:true}));assert.equal(t.step,'result');
  }
  assert.equal(tutorialProgress('map'),'Krok 1 z 8');assert.equal(tutorialProgress('settings-open'),'Krok 2 z 8');assert.equal(tutorialProgress('packet-detail'),'Krok 7 z 8');assert.equal(tutorialProgress('result'),'Krok 8 z 8');
});

test('Welcome is offered on every load without reading a previous opt-out or accessing browser storage',()=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),panel=Object.create(TutorialPanel.prototype);
  let starts=0,reads=0;panel.start=()=>starts++;
  try{
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem(){reads++;return '1';}}});
    panel.boot();panel.boot();assert.equal(starts,2);assert.equal(reads,0);
    Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw Error('Storage blocked');}});
    assert.doesNotThrow(()=>panel.boot());assert.equal(starts,3);
  }finally{if(saved)Object.defineProperty(globalThis,'localStorage',saved);else delete globalThis.localStorage;}
});

test('Guide buttons cannot open settings, devices, browser or packet or operate the transfer in place of real controls',()=>{
  const panel=Object.create(TutorialPanel.prototype);panel.state=new TutorialState();
  panel.actions=new Proxy({},{get(){throw Error('An application action was called by guide navigation');}});
  panel.sync=()=>{throw Error('An instructional step unexpectedly advanced');};
  for(const step of ['settings','settings-open','laptop','browser','library','controls','packet','packet-detail','finish-transfer','waiting']){
    panel.state.go(step);assert.doesNotThrow(()=>panel.act('next'));assert.equal(panel.state.step,step);
  }
});

test('Highlight follows an animated packet through its final position and stops tracking after it settles or the guide closes',t=>{
  const saved=new Map(['document','innerWidth','innerHeight','requestAnimationFrame','cancelAnimationFrame'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  t.after(()=>{for(const [key,descriptor] of saved)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];});
  const frames=new Map(),properties=new Map(),animation={playState:'running'};let frameId=0,visible=true;
  let rect={left:100,top:200,right:150,bottom:230,width:50,height:30};
  const target={getBoundingClientRect:()=>rect,getAnimations:()=>[animation]};
  Object.assign(globalThis,{
    innerWidth:975,innerHeight:860,
    requestAnimationFrame:callback=>{frames.set(++frameId,callback);return frameId;},cancelAnimationFrame:id=>frames.delete(id),
    document:{
      body:{classList:{add(){},toggle(){},remove(){}},append(){}},
      documentElement:{style:{getPropertyValue:key=>properties.get(key),setProperty:(key,value)=>properties.set(key,value),removeProperty:key=>properties.delete(key)}},
      querySelector:selector=>selector==='#packet-layer [data-map-kind="packet"]'&&visible?target:null
    }
  });
  const panel=Object.create(TutorialPanel.prototype);
  Object.assign(panel,{state:new TutorialState(),positionFrame:null,root:{hidden:false,offsetHeight:160,style:{removeProperty(){}}},ring:{hidden:true,style:{}},actions:{end(){}},modal:{close(){}}});
  const nextFrame=()=>{const [id,callback]=frames.entries().next().value;frames.delete(id);callback();};
  panel.state.go('packet');panel.position();panel.position();assert.equal(frames.size,1);assert.equal(panel.ring.style.left,'94px');
  rect={...rect,left:220,right:270,top:240,bottom:270};nextFrame();assert.equal(panel.ring.style.left,'214px');assert.equal(panel.ring.style.top,'234px');
  rect={...rect,left:340,right:390,top:280,bottom:310};animation.playState='finished';nextFrame();
  assert.deepEqual(panel.ring.style,{left:'334px',top:'274px',width:'62px',height:'42px'});assert.equal(frames.size,0);
  animation.playState='running';panel.position();visible=false;nextFrame();assert(panel.ring.hidden);assert.equal(frames.size,0);
  visible=true;panel.position();assert.equal(frames.size,1);panel.end();assert.equal(frames.size,0);assert(panel.ring.hidden);assert(panel.root.hidden);
});

test('Waiting and the completed tutorial clear the previous highlight without targeting the returning monitor',t=>{
  const saved=new Map(['document','cancelAnimationFrame'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])),cancelled=[];
  t.after(()=>{for(const [key,descriptor] of saved)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];});
  Object.assign(globalThis,{
    cancelAnimationFrame:id=>cancelled.push(id),
    document:{body:{classList:{add(){},toggle(){}}},documentElement:{style:{getPropertyValue:()=> '160px'}},querySelector(){throw Error('A step with no click required must not target page content');}}
  });
  const panel=Object.create(TutorialPanel.prototype);
  Object.assign(panel,{state:new TutorialState(),positionFrame:null,root:{hidden:false,offsetHeight:160,style:{removeProperty(){}}},ring:{hidden:false}});
  panel.state.go('finish-transfer');panel.state.run=4;
  panel.state.observe(snapshot({run:4,status:'running',playing:true}));assert.equal(panel.state.step,'waiting');
  panel.positionFrame=11;panel.position();assert(panel.ring.hidden);assert.equal(panel.positionFrame,null);
  panel.state.observe(snapshot({run:4,status:'success',monitorOpen:true,libraryReady:true}));assert.equal(panel.state.step,'result');
  panel.ring.hidden=false;panel.positionFrame=12;panel.position();assert(panel.ring.hidden);assert.equal(panel.positionFrame,null);
  assert.deepEqual(cancelled,[11,12]);
});
