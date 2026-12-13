/* In-memory model checkpoints. Restore existing objects to preserve references and private brands.
   Forward history reuses recorded states: it never resends a message or repeats a crypto task. */
(() => {
  'use strict';
  const ignored=(key,value)=>typeof value==='function'||['openDevice','chatOpen'].includes(key);
  const equalList=(a,b)=>a===b||a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  function same(a,b){
    return !!a&&a.kind===b.kind&&equalList(a.values,b.values)&&equalList(a.private,b.private);
  }
  function capture(roots,previous=new Map()){
    const graph=new Map();
    function visit(object){
      if(!object||typeof object!=='object'||graph.has(object))return;
      graph.set(object,null);
      const old=previous.get(object);
      let kind='object',values;
      if(ArrayBuffer.isView(object)){kind='bytes';const bytes=new Uint8Array(object.buffer,object.byteOffset,object.byteLength);values=old?.kind===kind&&equalList(old.values,bytes)?old.values:bytes.slice();}
      else if(object instanceof ArrayBuffer){kind='buffer';const bytes=new Uint8Array(object);values=old?.kind===kind&&equalList(old.values,bytes)?old.values:bytes.slice();}
      else if(object instanceof Map){kind='map';values=[...object].flat();}
      else if(object instanceof Set){kind='set';values=[...object];}
      else if(object instanceof Date){kind='date';values=[object.getTime()];}
      else values=Object.entries(object).filter(([k,v])=>!ignored(k,v)).flat();
      const state=typeof object.historyState==='function'?object.historyState():null,privateValues=state?Object.entries(state).flat():[];
      let record={kind,values,private:privateValues};
      if(same(old,record))record=old;
      graph.set(object,record);
      if(!['bytes','buffer','date'].includes(kind))for(const value of values)visit(value);
      for(let i=1;i<privateValues.length;i+=2)visit(privateValues[i]);
    }
    roots.forEach(visit);return graph;
  }
  function difference(before,after){
    const changes=new Map();
    for(const [object,next] of after){const prev=before.get(object);if(!same(prev,next))changes.set(object,{before:prev,after:next});}
    // A removed object may have changed before losing its last reference.
    for(const [object,prev] of before)if(!after.has(object))changes.set(object,{before:prev,after:undefined});
    return changes;
  }
  function restore(changes,side){
    for(const [object,change] of changes){
      const r=change[side];if(!r)continue;
      if(r.kind==='bytes')new Uint8Array(object.buffer,object.byteOffset,object.byteLength).set(r.values);
      else if(r.kind==='buffer')new Uint8Array(object).set(r.values);
      else if(r.kind==='map'){object.clear();for(let i=0;i<r.values.length;i+=2)object.set(r.values[i],r.values[i+1]);}
      else if(r.kind==='set'){object.clear();for(const value of r.values)object.add(value);}
      else if(r.kind==='date')object.setTime(r.values[0]);
      else{
        const keys=new Set(r.values.filter((_,i)=>i%2===0));
        for(const key of Object.keys(object))if(!keys.has(key)&&!ignored(key,object[key]))delete object[key];
        if(Array.isArray(object))object.length=0;
        for(let i=0;i<r.values.length;i+=2)object[r.values[i]]=r.values[i+1];
      }
      if(typeof object.restoreHistory==='function')object.restoreHistory(Object.fromEntries(Array.from({length:r.private.length/2},(_,i)=>[r.private[i*2],r.private[i*2+1]])));
    }
  }
  class TransferHistory {
    #past=[];#future=[];#base=new Map();#pending=null;#recent=null;#presenting=false;#run=-1;#version=-1;
    constructor(sim,{extraRoots=()=>[],limit=1024,step=()=>sim.advanceFrame()}={}){this.sim=sim;this.extraRoots=extraRoots;this.limit=limit;this.advanceModel=step;}
    get working(){return this.sim.auth.working||this.sim.whatsapp?.working;}
    get canBack(){return this.valid&&!this.working&&!this.#pending&&this.#past.length>0&&this.sim.status!=='cancelled';}
    get inPast(){return this.valid&&this.#future.length>0;}
    get size(){return this.#past.length;}
    get valid(){return this.#run===this.sim.run&&this.#version===this.sim.net.version;}
    roots(){return [this.sim,...this.extraRoots()];}
    sync(){
      if(!this.valid||this.sim.status==='cancelled')this.reset();
      else if(!this.#presenting&&!this.#pending&&!this.working&&difference(this.#base,capture(this.roots(),this.#base)).size)this.reset();
    }
    reset(){this.#past=[];this.#future=[];this.#pending=null;this.#recent=null;this.#presenting=false;this.#run=this.sim.run;this.#version=this.sim.net.version;this.#base=capture(this.roots());}
    commit(before){
      const after=capture(this.roots(),before),changes=difference(before,after);this.#base=after;
      if(!changes.size)return;
      const entry={changes};this.#past.push(entry);this.#future=[];this.#recent=entry;this.#presenting=true;
      if(this.#past.length>this.limit)this.#past.shift();
    }
    settle(){if(this.#pending&&!this.working){const before=this.#pending;this.#pending=null;this.commit(before);}}
    presented(){
      if(!this.#presenting||this.working)return;
      const after=capture(this.roots(),this.#base);
      if(this.#recent)for(const [object,change] of difference(this.#base,after)){
        const prior=this.#recent.changes.get(object);this.#recent.changes.set(object,{before:prior?prior.before:change.before,after:change.after});
      }
      this.#base=after;this.#presenting=false;this.#recent=null;
    }
    advance(){
      this.sync();this.settle();if(this.working)return null;
      const now=capture(this.roots(),this.#base);
      // Editing the model while reviewing starts a new timeline at that edited state.
      if(difference(this.#base,now).size)this.reset();
      if(this.#future.length){const entry=this.#future.pop();restore(entry.changes,'after');this.#past.push(entry);this.#base=capture(this.roots());this.#presenting=true;return this.sim.current;}
      const before=this.#base,result=this.advanceModel();
      if(this.working)this.#pending=before;else this.commit(before);
      return result;
    }
    back(){
      this.sync();this.settle();if(!this.canBack)return false;
      // Do not undo a separate user edit together with a network step.
      if(difference(this.#base,capture(this.roots(),this.#base)).size){this.reset();return false;}
      const entry=this.#past.pop();restore(entry.changes,'before');this.#future.push(entry);this.#base=capture(this.roots());this.#recent=null;this.#presenting=true;return true;
    }
  }
  Object.assign(globalThis.InternetLab,{TransferHistory});
})();
