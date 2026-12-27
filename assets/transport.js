/* Transport GitHub Pages -> iframe GAS; API asli bekerja tanpa preflight CORS. */
(() => {
  'use strict';
  const channel='opr-github-rpc-v1';
  let readyPromise=null, peer=null, peerOrigin=null, frame=null, nonce=null, id=0;
  const pending=new Map();
  function validGoogleOrigin(origin) {
    try {
      const u=new URL(origin);
      return u.protocol==='https:' && (u.hostname==='script.google.com' ||
        u.hostname==='script.googleusercontent.com' || /^[a-z0-9-]+-script\.googleusercontent\.com$/i.test(u.hostname));
    } catch (_) { return false; }
  }
  function connected() {
    if (peer) return Promise.resolve();
    if (readyPromise) return readyPromise;
    const config=window.OPR_CONFIG||{};
    let url;
    try {
      url=new URL(config.GAS_WEB_APP_URL);
      if (url.origin!=='https://script.google.com' || !/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname) ||
          /GANTI_DENGAN/.test(url.pathname) || location.protocol!=='https:') throw new Error();
    } catch (_) { return Promise.reject(new Error('Isi GAS_WEB_APP_URL di config.js dengan URL Web App /exec dan buka situs melalui HTTPS.')); }
    nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');
    const n=nonce;
    readyPromise=new Promise((resolve,reject)=>{
      const onReady=event=>{
        const d=event.data;
        if(!d || d.channel!==channel || d.nonce!==n || d.type!=='ready' || !validGoogleOrigin(event.origin) || !event.source) return;
        // Frame GAS bersarang dapat mengirim dari iframe sandbox Google.
        peer=event.source;peerOrigin=event.origin;
        clearTimeout(timer);window.removeEventListener('message',onReady);resolve();
      };
      const timer=setTimeout(()=>{
        window.removeEventListener('message',onReady);frame?.remove();frame=null;peer=null;peerOrigin=null;readyPromise=null;
        reject(new Error('Backend GAS belum merespons. Periksa deployment /exec, izin akses dan OPR_GITHUB_ORIGIN, atau kebijakan browser.'));
      },35000);
      window.addEventListener('message',onReady);
      url.searchParams.set('oprBridge','1');url.searchParams.set('origin',location.origin);url.searchParams.set('nonce',n);
      frame=document.createElement('iframe');frame.title='Koneksi backend OPR';frame.setAttribute('aria-hidden','true');
      frame.tabIndex=-1;frame.style.cssText='position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;border:0;left:-9999px;';
      frame.src=url.href;document.body.appendChild(frame);
    });
    return readyPromise;
  }
  window.addEventListener('message',event=>{
    if(event.source!==peer || event.origin!==peerOrigin)return;
    const d=event.data;
    if(!d || d.channel!==channel || d.nonce!==nonce || d.type!=='response')return;
    const p=pending.get(d.id);if(!p)return;
    pending.delete(d.id);clearTimeout(p.timer);
    if(d.error)p.reject(new Error(d.error));else p.resolve(d.result);
  });
  async function call(action,...args) {
    await connected();
    return new Promise((resolve,reject)=>{
      const requestId='r'+(++id);
      const timer=setTimeout(()=>{
        pending.delete(requestId);
        reject(new Error('Waktu tunggu server habis. Untuk penyimpanan, cek ulang status laporan sebelum mencoba lagi.'));
      },120000);
      pending.set(requestId,{resolve,reject,timer});
      try {peer.postMessage({channel,nonce,type:'request',id:requestId,action,args},peerOrigin);}
      catch(error){clearTimeout(timer);pending.delete(requestId);reject(error);}
    });
  }
  window.OPRTransport=Object.freeze({call,connected});
})();
