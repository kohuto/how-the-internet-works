import '../js/network.js';
import '../js/map.js';
import '../js/tutorial.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const {TutorialState,TutorialPanel,tutorialProgress}=globalThis.InternetLab;
const snapshot=(extra={})=>({run:0,status:'idle',settingsOpen:false,monitorOpen:false,device:'laptop',app:'desktop',packetOpen:false,isLibrary:false,libraryReady:false,...extra});

test('Introduction visits settings before offering the optional first transfer',()=>{
  const t=new TutorialState();t.start();assert.equal(t.step,'welcome');t.go('map');
  t.observe(snapshot({monitorOpen:true,app:'web'}));assert.equal(t.step,'map');
  t.go('settings');t.observe(snapshot());assert.equal(t.step,'settings');
  t.observe(snapshot({settingsOpen:true}));assert.equal(t.step,'settings-open');
  t.observe(snapshot({settingsOpen:true,run:1}));assert.equal(t.step,'settings-open');
  t.observe(snapshot({run:1}));assert.equal(t.step,'offer');assert.equal(t.run,null);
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
  t.go('waiting');t.observe({...running,status:'success',libraryReady:true});assert.equal(t.step,'waiting');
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
  assert(tutorialProgress('settings-open').includes('2 ze 3'));assert(tutorialProgress('packet-detail').includes('4 z 5'));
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
