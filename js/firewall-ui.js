(() => {
  'use strict';
  const {esc}=globalThis.InternetLab;
  function firewallPanel(net,sim,node) {
    const fw=net.firewall;
    if(node.id!=='home'||!fw.available())return '';
    const busy=sim.status==='running',disabled=busy||!fw.enabled?'disabled':'';
    const row=(key,title,description)=>`<label class="firewall-rule"><span><strong>${title}</strong><small>${description}</small></span><select data-firewall-control="${key}" aria-label="${title}" ${disabled}><option value="allow" ${fw.rules[key]?'':'selected'}>Povolit</option><option value="block" ${fw.rules[key]?'selected':''}>Blokovat</option></select></label>`;
    return `<section class="firewall-panel" aria-label="Firewall"><header class="firewall-heading"><div><span class="section-label">OCHRANA DOMÁCÍ SÍTĚ</span><h3>Firewall</h3></div><label class="firewall-toggle"><input type="checkbox" data-firewall-control="enabled" ${fw.enabled?'checked':''} ${busy?'disabled':''}><span>${fw.enabled?'Zapnutý':'Vypnutý'}</span></label></header>
      <div class="firewall-rules">${row('http','HTTP','TCP · port 80')}${row('library','Server knihovny',`knihovna.test · ${esc(net.nodes.web.ip)}`)}</div>
      <div class="firewall-counts"><span>Povoleno <b>${fw.allowed}</b></span><span>Zablokováno <b>${fw.blocked}</b></span></div>
      <details data-detail-key="firewall-log"><summary>Poslední kontroly</summary><div class="firewall-log">${fw.logs.length?[...fw.logs].reverse().map(d=>`<article class="firewall-log-entry ${d.action}"><strong>${d.action==='block'?'Zablokováno':'Povoleno'} · ${d.direction==='out'?'do internetu':'z internetu'}</strong><code>${esc(d.header.src)}:${d.header.sport} → ${esc(d.header.dst)}:${d.header.dport} · ${esc(d.header.protocol)}</code><p>${esc(d.reason)}</p></article>`).join(''):'<p class="empty-table">Zatím žádná kontrola. Načti web na počítači připojeném k domácí síti.</p>'}</div></details>
    </section>`;
  }
  Object.assign(globalThis.InternetLab,{firewallPanel});
})();
