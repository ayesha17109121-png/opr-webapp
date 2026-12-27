
const state = {bootstrap:null, stores:[], allStores:[], kpis:[], targets:{}, chart:null, indicatorChart:null, achievementColors:null, history:[], adminToken:sessionStorage.getItem('oprV2AdminToken')||'', currentEvidence:{}, currentReportLocked:false, editingStoreCode:'', selectedPage:'dashboard'};
const $ = id => document.getElementById(id);

let blocking=0,readCount=0,connectionReady=false,initBusy=false,eventsBound=false;
let generation=0;
const snapshots=new Map(),inflight=new Map();
function setLoading(show){
  blocking=Math.max(0,blocking+(show?1:-1));
  $('loadingOverlay').classList.toggle('show',blocking>0);
  if(!blocking&&!readCount&&connectionReady)connectionStatus('Terhubung');
}
function connectionStatus(label,kind='ready'){
  const e=$('connectionStatus');e.textContent=label;e.dataset.state=kind;
}
function invalidateSnapshots(){generation++;snapshots.clear();inflight.clear();}
const WRITES=new Set(['saveStoreActual','uploadEvidence','adminLogin','adminLogout','adminUpdateCredentials','adminSaveAchievementColors','adminSaveStore','adminSaveTargets','adminSetReportLock','adminBulkLockReportDate','adminBulkUnlockReportDate','adminDeleteReport','adminImportTargets','adminImportTargetsFromSpreadsheet']);
const CROSS_MUTATIONS=new Set([...WRITES].filter(n=>!['adminLogin','adminLogout','uploadEvidence'].includes(n)));
const libs={xlsx:['https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js','XLSX'],canvas:['https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js','html2canvas'],chart:['https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js','Chart']};
const loadingLibs=new Map();
function loadLib(name){
  const [url,global]=libs[name];if(window[global])return Promise.resolve(window[global]);
  if(loadingLibs.has(name))return loadingLibs.get(name);
  const promise=new Promise((resolve,reject)=>{
    const tag=document.createElement('script');tag.src=url;tag.async=true;
    const timer=setTimeout(()=>{tag.remove();loadingLibs.delete(name);reject(new Error('Komponen '+name+' belum termuat. Coba lagi.'));},25000);
    tag.onload=()=>{clearTimeout(timer);resolve(window[global]);};
    tag.onerror=()=>{clearTimeout(timer);tag.remove();loadingLibs.delete(name);reject(new Error('Komponen '+name+' gagal dimuat.'));};
    document.head.appendChild(tag);
  });loadingLibs.set(name,promise);return promise;
}
function invalidateAfterMutation(action){invalidateSnapshots();if(action!=='adminUpdateCredentials'&&action!=='adminSaveAchievementColors'){state.inputLoadedKey='';setInputDisabled(true);}}
function cacheSnapshot(data){snapshots.set(data.date,{data,expires:Date.now()+20000});}
async function dashboardSnapshot(date,force=false){
  const cached=snapshots.get(date);
  if(!force && cached && cached.expires>Date.now())return cached.data;
  if(inflight.has(date))return inflight.get(date);
  const epoch=generation;
  const req=api('getDashboardData',date,'NET_SALES').then(data=>{
    if(generation!==epoch)return dashboardSnapshot(date);
    cacheSnapshot(data);if(snapshots.size>16)snapshots.delete(snapshots.keys().next().value);
    return data;
  }).finally(()=>{if(inflight.get(date)===req)inflight.delete(date);});
  inflight.set(date,req);return req;
}
function selectDashboardKpi(data,code){
  if(data.selectedKpi.code===code)return data;
  const k=state.kpis.find(x=>x.code===code)||data.selectedKpi;
  const number=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))?null:Number(v);
  const stores=data.stores.map(t=>{
    const selectedTarget=number(t.targets[k.code]),selectedActual=number(t.actuals[k.code]);
    return {...t,selectedTarget,selectedActual,
      selectedAchievement:k.code==='KWH'?null:(selectedTarget&&selectedActual!==null?selectedActual/selectedTarget*100:null),
      selectedGap:k.code==='KWH'&&selectedTarget!==null&&selectedActual!==null?selectedActual-selectedTarget:null,rank:null};
  });
  const ranked=stores.filter(t=>t.selectedAchievement!==null).sort((a,b)=>b.selectedAchievement-a.selectedAchievement);
  ranked.forEach((r,i)=>r.rank=i+1);
  return {...data,selectedKpi:k,stores,ranking:ranked.map(r=>({code:r.code,name:r.name,achievement:r.selectedAchievement,actual:r.selectedActual,target:r.selectedTarget}))};
}
let dashboardSeq=0,monitorSeq=0,ppsaSeq=0,historySeq=0,inputSeq=0,adminTargetSeq=0,adminLockSeq=0;
function setInputDisabled(disabled){
  document.querySelectorAll('#inputKpiGrid input,#inputNotes').forEach(e=>e.disabled=disabled);
  $('saveReportButton').disabled=disabled;
}
function inputKey(){return $('inputDate').value+'|'+$('inputStore').value;}
state.inputLoadedKey='';state.savingReport=false;

function toast(message,type='success'){
  const el=document.createElement('div');el.className='toast-item'+(type==='error'?' error':'');el.textContent=message;$('toastRegion').appendChild(el);setTimeout(()=>el.remove(),4200);
}
function callServer(name,...args){return window.OPRTransport.call(name,...args)}
async function api(name,...args){
  const write=WRITES.has(name);
  if(write)setLoading(true);else readCount++;
  connectionStatus(write?'Menyimpan…':'Memuat…','busy');
  let failed=false,reached=false;
  try{
    const result=await callServer(name,...args);reached=true;
    if(!result||!result.success)throw new Error(result&&result.message?result.message:'Terjadi kesalahan pada server.');
    if(CROSS_MUTATIONS.has(name))invalidateAfterMutation(name);
    return result.data;
  }catch(err){
    failed=!reached;toast(err.message||String(err),'error');
    if(String(err.message||err).includes('Sesi admin berakhir')){
      state.adminToken='';sessionStorage.removeItem('oprV2AdminToken');setAdminMode(false);
      if(state.selectedPage==='admin')setPage('dashboard');
    }
    throw err;
  }finally{
    if(write)setLoading(false);else readCount--;
    if(!readCount&&!blocking)connectionStatus(failed?'Periksa koneksi':'Terhubung',failed?'error':'ready');
  }
}
function escapeHtml(value){return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))}
function formatNumber(value,digits=0){if(value===null||value===undefined||value==='')return '—';return new Intl.NumberFormat('id-ID',{maximumFractionDigits:digits}).format(Number(value))}
function formatRupiah(value){return value===null||value===undefined||value===''?'—':'Rp '+formatNumber(value)}
function formatPercent(value){return value===null||value===undefined||!Number.isFinite(Number(value))?'—':formatNumber(value,1)+'%'}
function animateCount(el,target,duration=230){
  if(!el)return;
  const end=Number(target);
  if(!Number.isFinite(end)){el.textContent=target;return}
  const start=performance.now();
  const ticket=(Number(el.dataset.animTicket)||0)+1;el.dataset.animTicket=ticket;
  const from=Number(String(el.textContent).replace(/[^0-9-]/g,''))||0;
  if(from===end||window.matchMedia('(prefers-reduced-motion: reduce)').matches){el.textContent=formatNumber(end);return;}
  const tick=now=>{
    if(Number(el.dataset.animTicket)!==ticket)return;
    const progress=Math.min(1,(now-start)/duration);
    const eased=1-Math.pow(1-progress,3);
    el.textContent=new Intl.NumberFormat('id-ID',{maximumFractionDigits:0}).format(Math.round(from+(end-from)*eased));
    if(progress<1)requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function formatIdNumberInput(value,allowDecimal=false){
  if(value===null||value===undefined||value==='')return '';
  const number=Number(value);
  if(!Number.isFinite(number))return '';
  return new Intl.NumberFormat('id-ID',{useGrouping:true,maximumFractionDigits:allowDecimal?6:0}).format(number);
}
function groupIdIntegerDigits(digits){return String(digits||'').replace(/\B(?=(\d{3})+(?!\d))/g,'.')}
function normalizeIdNumberInput(value,allowDecimal=false){
  const source=String(value??'').replace(/[^0-9.,]/g,'');
  if(!allowDecimal)return groupIdIntegerDigits(source.replace(/\D/g,''));
  let integerDigits='',decimalDigits='',hasDecimal=false;
  if(source.includes(',')){
    const comma=source.indexOf(',');
    integerDigits=source.slice(0,comma).replace(/\D/g,'');
    decimalDigits=source.slice(comma+1).replace(/\D/g,'').slice(0,6);
    hasDecimal=true;
  }else{
    const dotCount=(source.match(/\./g)||[]).length;
    if(dotCount===1&&(source.endsWith('.')||/\.\d{1,2}$/.test(source))){
      const dot=source.indexOf('.');
      integerDigits=source.slice(0,dot).replace(/\D/g,'');
      decimalDigits=source.slice(dot+1).replace(/\D/g,'').slice(0,6);
      hasDecimal=true;
    }else integerDigits=source.replace(/\D/g,'');
  }
  return groupIdIntegerDigits(integerDigits)+(hasDecimal?','+decimalDigits:'');
}
function formatActualNumberInput(input){
  if(!input)return;
  const oldValue=input.value;
  const cursor=input.selectionStart===null?oldValue.length:input.selectionStart;
  const allowDecimal=input.dataset.allowDecimal==='true';
  const digitsBefore=(oldValue.slice(0,cursor).match(/\d/g)||[]).length;
  const decimalBefore=oldValue.slice(0,cursor).includes(',')||(allowDecimal&&oldValue.slice(0,cursor).includes('.')&&normalizeIdNumberInput(oldValue,allowDecimal).includes(','));
  const formatted=normalizeIdNumberInput(oldValue,allowDecimal);
  if(formatted===oldValue)return;
  input.value=formatted;
  let position=0,digitsSeen=0;
  while(position<formatted.length&&digitsSeen<digitsBefore){if(/\d/.test(formatted.charAt(position)))digitsSeen++;position++}
  if(decimalBefore&&formatted.charAt(position)===',')position++;
  try{input.setSelectionRange(position,position)}catch(_){}
}
function parseIdNumberInput(value){
  const text=String(value??'').trim();
  if(!text)return NaN;
  const normalized=text.replace(/\./g,'').replace(',','.');
  return Number(normalized);
}
function setActualNumberInput(id,value,allowDecimal=false){
  const input=$(id);
  if(input)input.value=value===null||value===undefined||value===''?'':formatIdNumberInput(value,allowDecimal);
}
function kpiMeta(code){return state.kpis.find(k=>k.code===code)||{code,name:code,type:'count'}}
function formatKpiValue(code,value){if(value===null||value===undefined||value==='')return '—';const k=kpiMeta(code);if(k.type==='currency')return formatRupiah(value);if(k.type==='percent')return formatPercent(Number(value)*100);if(k.type==='kwh')return formatNumber(value,1)+' kWh';if(k.type==='average')return formatNumber(value,2);return formatNumber(value)}
function todayLocal(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
function setTheme(theme){document.documentElement.setAttribute('data-theme',theme);localStorage.setItem('opr-v2-theme',theme);$('themeToggle').innerHTML=theme==='dark'?'<i class="fa-solid fa-sun"></i>':'<i class="fa-solid fa-moon"></i>'}
function toggleTheme(){setTheme(document.documentElement.getAttribute('data-theme')==='dark'?'light':'dark')}
function setPage(page){if(!connectionReady||state.savingReport)return;state.selectedPage=page;document.querySelectorAll('.page-section').forEach(el=>el.classList.add('d-none'));const target=$('page-'+page);if(!target){toast('Menu tidak ditemukan.','error');return}target.classList.remove('d-none');document.querySelectorAll('.tab-button').forEach(el=>{const active=el.dataset.page===page;el.classList.toggle('active',active);if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current')});if(page==='dashboard')loadDashboard();if(page==='input'&&$('inputStore').value&&state.inputLoadedKey!==inputKey())loadInputForm();if(page==='monitoring')loadMonitoring();if(page==='ppsa')loadPPSA();if(page==='progress')loadPPSASimulation();if(page==='history')loadHistory();if(page==='admin')loadAdminData();}
function fillSelect(selectId,options,placeholder){const el=$(selectId);if(!el)return;const previous=el.value;el.innerHTML='';if(placeholder){const op=document.createElement('option');op.value='';op.textContent=placeholder;el.appendChild(op)}options.forEach(item=>{const op=document.createElement('option');op.value=item.code;op.textContent=item.code+' · '+item.name+(item.status==='NONAKTIF'?' (NONAKTIF)':'');el.appendChild(op)});if(options.some(item=>item.code===previous))el.value=previous}
function renderKpiSelect(){const el=$('dashboardKpi');el.innerHTML='';state.kpis.forEach(k=>{const op=document.createElement('option');op.value=k.code;op.textContent=k.name;el.appendChild(op)});el.value='NET_SALES'}
function renderInputFields(){
  const inputIcons=['fa-chart-line','fa-bag-shopping','fa-users','fa-user-plus','fa-gauge-high','fa-boxes-stacked','fa-mug-hot','fa-bolt','fa-list-check','fa-handshake','fa-percent','fa-plug'];
  const inputTones=['tone-coral','tone-blue','tone-teal','tone-purple','tone-amber','tone-green','tone-indigo','tone-pink','tone-cyan','tone-orange','tone-violet','tone-slate'];
  $('inputKpiGrid').innerHTML=state.kpis.map((k,i)=>{
    const allowDecimal=k.type==='percent'||k.type==='kwh'||k.type==='average';
    const dailyField=`<div class="kpi-input-row"><input id="actual-${k.code}" type="text" inputmode="${allowDecimal?'decimal':'numeric'}" data-actual-number="true" data-allow-decimal="${allowDecimal?'true':'false'}" required aria-required="true" autocomplete="off" spellcheck="false" class="form-control actual-number-input" placeholder="Masukkan aktual harian ${escapeHtml(k.name)}"><label class="photo-control"><i class="fa-solid fa-camera"></i> Foto<input id="photo-${k.code}" type="file" accept="image/*"></label></div>`;
    const netSalesSdField=k.code==='NET_SALES'?`<div class="net-sales-sd-field"><label for="actual-NET_SALES_SD">ACTUAL SD SEKARANG <span>*</span></label><input id="actual-NET_SALES_SD" type="text" inputmode="numeric" data-actual-number="true" data-allow-decimal="false" required aria-required="true" autocomplete="off" spellcheck="false" class="form-control actual-number-input" placeholder="Masukkan akumulasi Net Sales s/d sekarang"><small>Akumulasi Net Sales sejak awal bulan sampai tanggal laporan terpilih.</small></div>`:'';
    const spdMtdField=k.code==='SPD'?`<div class="mtd-actual-field"><label for="actual-SPD_MTD">ACTUAL MTD SPD S/D SEKARANG <span>*</span></label><input id="actual-SPD_MTD" type="text" inputmode="numeric" data-actual-number="true" data-allow-decimal="false" required aria-required="true" autocomplete="off" spellcheck="false" class="form-control actual-number-input" placeholder="Masukkan Actual MTD SPD s/d sekarang"><small>Masukkan nilai SPD MTD berjalan sejak awal bulan sampai tanggal laporan terpilih.</small></div>`:'';
    const stdMtdField=k.code==='STD'?`<div class="mtd-actual-field"><label for="actual-STD_MTD">AVG MTD STD <span>*</span></label><input id="actual-STD_MTD" type="text" inputmode="decimal" data-actual-number="true" data-allow-decimal="true" required aria-required="true" autocomplete="off" spellcheck="false" class="form-control actual-number-input" placeholder="Masukkan rata-rata MTD STD"><small>Masukkan rata-rata STD harian sejak awal bulan sampai tanggal laporan terpilih.</small></div>`:'';
    return `<div class="kpi-input-card ${inputTones[i%inputTones.length]}"><div class="kpi-input-head"><span class="kpi-input-icon"><i class="fa-solid ${inputIcons[i%inputIcons.length]}"></i></span><div class="kpi-input-title"><strong>${escapeHtml(k.name)}</strong><small>Indikator ${String(i+1).padStart(2,'0')}</small></div><span class="kpi-order"><i class="fa-solid fa-pen"></i></span></div><div class="kpi-target"><span class="kpi-target-label"><i class="fa-solid fa-bullseye"></i> TARGET / REFERENSI</span><strong id="target-${k.code}">Pilih toko terlebih dahulu</strong></div><div class="kpi-entry-label">AKTUAL HARIAN <span>*</span></div>${dailyField}${netSalesSdField}${spdMtdField}${stdMtdField}<small class="photo-status" id="photo-status-${k.code}"><i class="fa-regular fa-image"></i> Foto bukti opsional</small></div>`;
  }).join('');
}
function renderAdminTargetFields(){
  const icons=['fa-chart-line','fa-bag-shopping','fa-users','fa-user-plus','fa-gauge-high','fa-boxes-stacked','fa-mug-hot','fa-bolt','fa-list-check','fa-handshake','fa-percent','fa-plug'];
  $('adminTargetGrid').innerHTML=state.kpis.map((k,i)=>`<div class="admin-target-item"><label for="admin-target-${k.code}"><i class="fa-solid ${icons[i%icons.length]} admin-target-icon"></i>${escapeHtml(k.name)}${k.type==='percent'?' (%)':''}</label><input id="admin-target-${k.code}" type="number" min="0" step="${k.type==='percent'||k.type==='average'?'0.01':'any'}" class="form-control" placeholder="Target ${escapeHtml(k.name)}"></div>`).join('');
}
function showAdminLogin(){ $('adminLoginModal').classList.remove('d-none');$('adminPassword').value='';$('adminUsername').value='admin';$('adminUsername').focus() }
function closeAdminLogin(){ $('adminLoginModal').classList.add('d-none') }
function setAdminMode(active){
  $('adminTabButton').classList.toggle('d-none',!active);
  $('adminButton').innerHTML=active?'<i class="fa-solid fa-user-shield"></i><span>Admin Aktif</span>':'<i class="fa-solid fa-shield-halved"></i><span>Admin</span>';
}
function closeAdminSession(){const token=state.adminToken;state.adminToken='';sessionStorage.removeItem('oprV2AdminToken');setAdminMode(false);if(token)callServer('adminLogout',token).catch(()=>{});setPage('dashboard');toast('Sesi admin telah ditutup.')}

async function init(){
  if(initBusy||connectionReady)return;
  initBusy=true;
  $('connectionError').classList.add('d-none');
  connectionStatus('Menghubungkan…','busy');
  try{
    setTheme(localStorage.getItem('opr-v2-theme')||'light');
    const initial=await api('getInitialData');
    const boot=initial.bootstrap;cacheSnapshot(initial.dashboard);state.bootstrap=boot;state.allStores=boot.stores||[];state.stores=boot.activeStores||boot.stores||[];state.kpis=boot.kpis;state.targets=boot.targets;
    $('todayLabel').textContent=new Date(boot.today+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'});
    const countLabel=$('sidebarStoreCount');if(countLabel)countLabel.textContent=state.stores.length+' TOKO AKTIF';const storeTag=$('storeCountTag');if(storeTag)storeTag.textContent=state.stores.length+' TOKO AKTIF';
    $('versionLabel').textContent='Versi '+boot.appVersion;
    $('dashboardDate').value=boot.today;$('inputDate').value=boot.today;$('monitoringDate').value=boot.today;$('historyDate').value=boot.today;$('lockDate').value=boot.today;$('ppsaSimDate').value=boot.today;$('ppsaDate').value=boot.today;
    fillSelect('inputStore',state.stores,'Pilih toko');fillSelect('historyStore',state.allStores,'Semua toko');fillSelect('adminStore',state.allStores,'Pilih toko');fillSelect('ppsaSimStore',state.stores,'Pilih toko');if(state.stores.length&&!$('ppsaSimStore').value)$('ppsaSimStore').value=state.stores[0].code;
    renderKpiSelect();renderInputFields();renderAdminTargetFields();
    const theme=localStorage.getItem('opr-v2-theme')||'light';setTheme(theme);
    if(state.adminToken){setAdminMode(true)}
    if(!eventsBound){bindEvents();eventsBound=true;}
    setInputDisabled(true);
    connectionReady=true;
    connectionStatus('Terhubung');
    loadDashboard();
  }catch(err){
    connectionStatus('Belum terhubung','error');
    $('connectionErrorMessage').textContent=err.message||String(err);
    $('connectionError').classList.remove('d-none');
  }finally{initBusy=false;}
}
function bindEvents(){
  document.querySelectorAll('.tab-button').forEach(btn=>btn.addEventListener('click',()=>setPage(btn.dataset.page)));
  document.querySelectorAll('.shortcut-item[data-page]').forEach(btn=>btn.addEventListener('click',()=>setPage(btn.dataset.page)));
  $('themeToggle').addEventListener('click',toggleTheme);
  $('adminButton').addEventListener('click',()=>{if(state.adminToken){setPage('admin')}else showAdminLogin()});
  document.querySelectorAll('[data-close-admin]').forEach(el=>el.addEventListener('click',closeAdminLogin));
  $('adminLoginForm').addEventListener('submit',handleAdminLogin);
  $('refreshDashboard').addEventListener('click',()=>loadDashboard(true));
  $('dashboardDate').addEventListener('change',loadDashboard);$('dashboardKpi').addEventListener('change',loadDashboard);
  $('refreshMonitoring').addEventListener('click',()=>loadMonitoring(true));$('monitoringDate').addEventListener('change',loadMonitoring);$('refreshPPSA').addEventListener('click',()=>loadPPSA(true));$('ppsaDate').addEventListener('change',loadPPSA);
  $('refreshPPSASimulation').addEventListener('click',loadPPSASimulation);$('ppsaSimDate').addEventListener('change',loadPPSASimulation);$('ppsaSimStore').addEventListener('change',loadPPSASimulation);$('resetPPSASimulation').addEventListener('click',resetPPSASimulation);$('ppsaSimTableBody').addEventListener('input',handlePPSASimulationInput);
  document.querySelectorAll('[data-export-block][data-export-format]').forEach(button=>button.addEventListener('click',()=>exportMonitoringImage(button.dataset.exportBlock,button.dataset.exportFormat,button)));
  $('bulkUnlockReportDateButton').addEventListener('click',bulkUnlockReportDate);$('bulkLockReportDateButton').addEventListener('click',bulkLockReportDate);
  $('inputStore').addEventListener('change',loadInputForm);$('inputDate').addEventListener('change',loadInputForm);$('refreshInputForm').addEventListener('click',()=>{if(!state.savingReport)loadInputForm()});
  $('saveReportButton').addEventListener('click',saveReport);
  $('inputKpiGrid').addEventListener('input',event=>{if(event.target.matches('[data-actual-number]')){formatActualNumberInput(event.target);event.target.classList.remove('is-invalid')}});
  $('loadHistory').addEventListener('click',loadHistory);$('historyDate').addEventListener('change',loadHistory);$('historyStore').addEventListener('change',loadHistory);
  $('exportCsv').addEventListener('click',exportHistoryCsv);$('printHistory').addEventListener('click',()=>window.print());
  $('historyTableBody').addEventListener('click',handleHistoryAction);
  $('adminStore').addEventListener('change',loadAdminTargetForm);$('saveTargetsButton').addEventListener('click',saveTargets);$('saveAchievementColorsButton').addEventListener('click',saveAchievementColors);
  $('storeManagerSelect').addEventListener('change',loadStoreManagerForm);$('newStoreButton').addEventListener('click',startNewStore);$('saveStoreButton').addEventListener('click',saveStoreManagement);
  $('downloadTargetTemplate').addEventListener('click',downloadTargetTemplate);$('importTargetExcelButton').addEventListener('click',importTargetsFromExcel);$('importTargetSheetButton').addEventListener('click',importTargetsFromSheet);
  $('checkReportLockButton').addEventListener('click',loadAdminReportLock);$('lockStore').addEventListener('change',loadAdminReportLock);$('lockDate').addEventListener('change',loadAdminReportLock);$('unlockReportDateButton').addEventListener('click',()=>setAdminReportLock(true));$('lockReportDateButton').addEventListener('click',()=>setAdminReportLock(false));
  $('adminLogout').addEventListener('click',closeAdminSession);$('refreshAudit').addEventListener('click',loadAudit);
  $('changePasswordForm').addEventListener('submit',changeAdminPassword);
}

async function loadDashboard(force=false){
  const date=$('dashboardDate').value,code=$('dashboardKpi').value||'NET_SALES';
  if(!date)return;
  const seq=++dashboardSeq;
  try{
    const snapshot=await dashboardSnapshot(date,force===true);
    if(seq!==dashboardSeq||date!==$('dashboardDate').value||code!==($('dashboardKpi').value||'NET_SALES'))return;
    const data=selectDashboardKpi(snapshot,code);
    if(data.achievementSettings){state.achievementColors={...DEFAULT_ACHIEVEMENT_SETTINGS,...data.achievementSettings};applyAchievementTheme(state.achievementColors);}
    const s=data.summary;animateCount($('summaryStores'),s.totalStores);animateCount($('summarySubmitted'),s.submittedStores);animateCount($('summaryPending'),s.pendingStores);$('summaryAchievement').textContent=formatPercent(s.netSalesAchievement);
    renderStoreTable(data);
  }catch(err){console.error(err)}
}

const DEFAULT_ACHIEVEMENT_SETTINGS={
  dailyBelow:30,dailyAchieved:31,mtdBelow:99,mtdAchieved:100,
  dailyBelowColor:'#ff5d5d',dailyAchievedColor:'#25a55b',
  mtdBelowColor:'#ff5d5d',mtdAchievedColor:'#25a55b'
};
function validHexColor(value,fallback){return /^#[0-9a-fA-F]{6}$/.test(String(value||''))?String(value):fallback}
function readAchievementSettingsFromForm(){
  const settings={
    dailyBelow:Number($('dailyBelowThreshold')?.value),
    dailyAchieved:Number($('dailyAchievedThreshold')?.value),
    mtdBelow:Number($('mtdBelowThreshold')?.value),
    mtdAchieved:Number($('mtdAchievedThreshold')?.value),
    dailyBelowColor:validHexColor($('dailyBelowColor')?.value,DEFAULT_ACHIEVEMENT_SETTINGS.dailyBelowColor),
    dailyAchievedColor:validHexColor($('dailyAchievedColor')?.value,DEFAULT_ACHIEVEMENT_SETTINGS.dailyAchievedColor),
    mtdBelowColor:validHexColor($('mtdBelowColor')?.value,DEFAULT_ACHIEVEMENT_SETTINGS.mtdBelowColor),
    mtdAchievedColor:validHexColor($('mtdAchievedColor')?.value,DEFAULT_ACHIEVEMENT_SETTINGS.mtdAchievedColor)
  };
  ['dailyBelow','dailyAchieved','mtdBelow','mtdAchieved'].forEach(key=>{
    if(!Number.isFinite(settings[key])||settings[key]<0||settings[key]>1000)throw new Error('Batas persentase harus diisi angka 0 sampai 1000%.');
  });
  if(settings.dailyBelow>=settings.dailyAchieved)throw new Error('Batas merah Aktual Harian harus lebih kecil dari batas hijau.');
  if(settings.mtdBelow>=settings.mtdAchieved)throw new Error('Batas merah Aktual MTD harus lebih kecil dari batas hijau.');
  return settings;
}
async function loadAchievementColors(){
  if(!state.adminToken)return;
  try{
    const settings=await api('adminGetAchievementColors',state.adminToken);
    state.achievementColors={...DEFAULT_ACHIEVEMENT_SETTINGS,...(settings||{})};applyAchievementTheme(state.achievementColors);
    $('dailyBelowThreshold').value=state.achievementColors.dailyBelow;
    $('dailyAchievedThreshold').value=state.achievementColors.dailyAchieved;
    $('mtdBelowThreshold').value=state.achievementColors.mtdBelow;
    $('mtdAchievedThreshold').value=state.achievementColors.mtdAchieved;
    $('dailyBelowColor').value=state.achievementColors.dailyBelowColor;
    $('dailyAchievedColor').value=state.achievementColors.dailyAchievedColor;
    $('mtdBelowColor').value=state.achievementColors.mtdBelowColor;
    $('mtdAchievedColor').value=state.achievementColors.mtdAchievedColor;
  }catch(err){console.error(err)}
}
async function saveAchievementColors(){
  try{
    const settings=readAchievementSettingsFromForm();
    await api('adminSaveAchievementColors',state.adminToken,settings);
    state.achievementColors=settings;applyAchievementTheme(settings);
    toast('Pengaturan achievement seluruh toko berhasil disimpan.');
    if(state.bootstrap&&$('dashboardDate')?.value)await loadDashboard();
  }catch(err){toast(err.message||'Gagal menyimpan pengaturan achievement.','error')}
}
function blendColor(hex,alpha=0.22){
  const n=parseInt(String(hex).replace('#',''),16);
  const r=(n>>16)&255,g=(n>>8)&255,b=n&255;
  return `rgba(${r},${g},${b},${alpha})`;
}
function applyAchievementTheme(settings){
  const s={...DEFAULT_ACHIEVEMENT_SETTINGS,...(settings||{})};
  const root=document.documentElement.style;
  root.setProperty('--daily-achieved-color',s.dailyAchievedColor);
  root.setProperty('--daily-achieved-bg',blendColor(s.dailyAchievedColor,.14));
  root.setProperty('--daily-achieved-border',blendColor(s.dailyAchievedColor,.34));
  root.setProperty('--daily-below-color',s.dailyBelowColor);
  root.setProperty('--daily-below-bg',blendColor(s.dailyBelowColor,.14));
  root.setProperty('--daily-below-border',blendColor(s.dailyBelowColor,.34));
  root.setProperty('--mtd-achieved-color',s.mtdAchievedColor);
  root.setProperty('--mtd-achieved-bg',blendColor(s.mtdAchievedColor,.14));
  root.setProperty('--mtd-achieved-border',blendColor(s.mtdAchievedColor,.34));
  root.setProperty('--mtd-below-color',s.mtdBelowColor);
  root.setProperty('--mtd-below-bg',blendColor(s.mtdBelowColor,.14));
  root.setProperty('--mtd-below-border',blendColor(s.mtdBelowColor,.34));
}

async function renderSalesChart(summary){
  const ctx=$('salesChart');if(!ctx)return;try{await loadLib('chart')}catch(err){toast(err.message,'error');return;}if(state.chart)state.chart.destroy();
  state.chart=new Chart(ctx,{type:'bar',data:{labels:['Net Sales'],datasets:[{label:'Target',data:[summary.netSalesTarget],backgroundColor:'#91a9d6',borderRadius:7,maxBarThickness:48},{label:'Aktual',data:[summary.netSalesActual],backgroundColor:'#2e68a8',borderRadius:7,maxBarThickness:48}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'bottom',labels:{boxWidth:9,boxHeight:9,font:{size:10}}},tooltip:{callbacks:{label:c=>c.dataset.label+': '+formatRupiah(c.raw)}}},scales:{y:{beginAtZero:true,ticks:{font:{size:9},callback:v=>new Intl.NumberFormat('id-ID',{notation:'compact',maximumFractionDigits:1}).format(v)},grid:{color:'rgba(120,140,160,.13)'}},x:{grid:{display:false},ticks:{font:{size:10}}}}}});
}
function renderStoreTable(data){
  const k=data.selectedKpi;
  const isKwh=k.code==='KWH';
  $('selectedKpiTag').textContent=k.name;
  $('storeTableSubtitle').textContent=isKwh
    ?'Menampilkan target, aktual, dan gap pemakaian listrik. Gap positif berarti pemakaian aktual melampaui target.'
    :'Peringkat mengikuti achievement indikator terpilih. Merah berarti aktual di bawah target, hijau berarti aktual mencapai atau melampaui target.';
  $('storeTableHead').innerHTML=`
    <tr>
      <th class="identity-head" rowspan="2">RANK</th>
      <th class="identity-head" rowspan="2">IDENTITAS TOKO</th>
      <th colspan="3">${escapeHtml(k.name)}</th>
      <th rowspan="2">STATUS LAPORAN</th>
      <th rowspan="2">UPDATE TERAKHIR</th>
    </tr>
    <tr>
      <th>TARGET</th><th>AKTUAL</th><th>${isKwh?'GAP':'ACHIEVEMENT'}</th>
    </tr>`;
  let rows=[...data.stores];
  if(!isKwh)rows.sort((a,b)=>(b.selectedAchievement??-1)-(a.selectedAchievement??-1));
  $('storeTableBody').innerHTML=rows.map((s,i)=>{
    const metric=isKwh
      ?(s.selectedGap===null?'—':formatNumber(s.selectedGap,1)+' kWh')
      :formatPercent(s.selectedAchievement);
    const actualNumber=Number(s.selectedActual);
    const targetNumber=Number(s.selectedTarget);
    const hasComparableValues=!isKwh&&s.selectedActual!==null&&s.selectedActual!==undefined&&s.selectedActual!==''&&s.selectedTarget!==null&&s.selectedTarget!==undefined&&s.selectedTarget!==''&&Number.isFinite(actualNumber)&&Number.isFinite(targetNumber)&&targetNumber>0;
    const achievementSettings={...DEFAULT_ACHIEVEMENT_SETTINGS,...(state.achievementColors||{})};
    const actualAcv=hasComparableValues?(actualNumber/targetNumber*100):null;
    const isAcvAchieved=actualAcv!==null&&actualAcv>=achievementSettings.dailyAchieved;
    const isAcvBelow=actualAcv!==null&&actualAcv<=achievementSettings.dailyBelow;
    const metricClass=isKwh?'gap-cell':(hasComparableValues?(isAcvAchieved?'achievement-cell is-achieved':(isAcvBelow?'achievement-cell is-below-target':'achievement-cell')):'achievement-cell');
    const achievementColor=actualAcv===null?'':(isAcvAchieved?achievementSettings.dailyAchievedColor:(isAcvBelow?achievementSettings.dailyBelowColor:''));
    const achievementStyle=achievementColor?` style="background:${blendColor(achievementColor,.20)};color:${achievementColor};border-color:${blendColor(achievementColor,.42)}"`:'';
    const rank=!isKwh&&s.selectedAchievement!==null?i+1:'—';
    return `<tr>
      <td>${rank}</td>
      <td class="identity-cell"><strong>${escapeHtml(s.name)}</strong><small>${escapeHtml(s.code)}</small></td>
      <td class="target-cell">${formatKpiValue(k.code,s.selectedTarget)}</td>
      <td class="actual-cell">${formatKpiValue(k.code,s.selectedActual)}</td>
      <td class="${metricClass}"${achievementStyle}>${metric}</td>
      <td><span class="status-chip ${s.hasReport?'done':'pending'}"><i class="fa-solid ${s.hasReport?'fa-check':'fa-minus'}"></i>${s.hasReport?'Sudah input':'Belum input'}</span></td>
      <td>${escapeHtml(s.updatedAt||'—')}</td>
    </tr>`;
  }).join('');
}

async function loadInputForm(){
  const storeCode=$('inputStore').value,date=$('inputDate').value,key=inputKey();
  const seq=++inputSeq;
  state.inputLoadedKey='';setInputDisabled(true);
  const grid=$('inputKpiGrid');
  const info=$('existingReportNotice');
  if(!storeCode||!date){grid.removeAttribute('aria-busy');info.className='notice notice-info';info.textContent='Pilih tanggal dan toko terlebih dahulu.';return}
  grid.setAttribute('aria-busy','true');
  info.className='notice notice-info';info.textContent='Memeriksa status dan data toko…';
  
  document.querySelectorAll('#inputKpiGrid .is-invalid').forEach(el=>el.classList.remove('is-invalid'));
  try{
    const data=await api('getStoreFormData',date,storeCode);if(seq!==inputSeq||key!==inputKey())return;state.currentEvidence=data.record?data.record.evidence||{}:{};state.currentReportLocked=!!data.isLocked;
    const notice=$('existingReportNotice');
    notice.className='notice d-none';
    if(data.record){
      notice.className='notice '+(state.currentReportLocked?'notice-locked':'notice-info');
      notice.innerHTML=state.currentReportLocked
        ?'<i class="fa-solid fa-lock"></i><span>Laporan untuk tanggal dan toko ini sudah tersimpan serta terkunci. Hubungi Admin untuk membuka akses edit.</span>'
        :'<i class="fa-solid fa-unlock-keyhole"></i><span>Admin telah membuka akses edit untuk laporan ini. Setelah perubahan disimpan, sistem akan mengunci tanggal kembali.</span>';
    }else if(state.currentReportLocked){
      notice.className='notice notice-locked';
      notice.innerHTML='<i class="fa-solid fa-lock"></i><span>Tanggal ini dikunci Admin untuk seluruh toko. Input baru tidak dapat dikirim sebelum Admin membuka akses.</span>';
    }
    state.kpis.forEach(k=>{
      const target=data.targets[k.code];$('target-'+k.code).textContent=formatKpiValue(k.code,target);
      const actual=data.record?data.record.actuals[k.code]:null;
      setActualNumberInput('actual-'+k.code,actual===null||actual===undefined?'':(k.code==='CONTR_MEMBER'?Number(actual)*100:actual),k.type==='percent'||k.type==='kwh'||k.type==='average');
      if(k.code==='NET_SALES'){
        const netSalesSd=data.record?data.record.actuals.NET_SALES_SD:null;
        setActualNumberInput('actual-NET_SALES_SD',netSalesSd,false);
      }
      $('photo-status-'+k.code).textContent=state.currentEvidence[k.code]?'Foto bukti tersimpan. Pilih foto baru jika ingin mengganti.':'Foto bukti opsional';
      $('photo-'+k.code).value='';
      $('actual-'+k.code).disabled=state.currentReportLocked;
      $('photo-'+k.code).disabled=state.currentReportLocked;
    });
    $('actual-NET_SALES_SD').disabled=state.currentReportLocked;
    const spdMtdValue=data.record?data.record.actuals.SPD_MTD:null;
    setActualNumberInput('actual-SPD_MTD',spdMtdValue,false);
    $('actual-SPD_MTD').disabled=state.currentReportLocked;
    const stdMtdValue=data.record?data.record.actuals.STD_MTD:null;
    setActualNumberInput('actual-STD_MTD',stdMtdValue,true);
    $('actual-STD_MTD').disabled=state.currentReportLocked;
    $('inputNotes').value=data.record ? (data.record.notes || '') : '';
    $('inputNotes').disabled=state.currentReportLocked;
    state.inputLoadedKey=key;
    $('saveReportButton').disabled=state.currentReportLocked;
    $('saveReportButton').innerHTML=state.currentReportLocked?'<i class="fa-solid fa-lock me-2"></i>Tanggal Terkunci':(data.record?'<i class="fa-solid fa-floppy-disk me-2"></i>Simpan Perubahan':'<i class="fa-solid fa-floppy-disk me-2"></i>Simpan Laporan');
  }catch(err){
    if(seq===inputSeq){info.className='notice notice-info';info.textContent='Data belum berhasil dimuat. Pilih ulang toko/tanggal atau tekan Coba lagi. ';
      const retry=document.createElement('button');retry.type='button';retry.className='btn btn-sm btn-outline-primary';retry.textContent='Coba lagi';retry.onclick=loadInputForm;info.appendChild(retry);}
  }finally{if(seq===inputSeq)grid.removeAttribute('aria-busy');}
}

function fileToCompressedDataUrl(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onerror=()=>reject(new Error('Foto gagal dibaca.'));reader.onload=()=>{
      const img=new Image();img.onerror=()=>reject(new Error('File foto tidak dapat diproses.'));img.onload=()=>{
        const max=1280,scale=Math.min(1,max/Math.max(img.width,img.height));const canvas=document.createElement('canvas');canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);resolve(canvas.toDataURL('image/jpeg',.68));
      };img.src=reader.result;
    };reader.readAsDataURL(file);
  });
}
async function saveReport(){
  const date=$('inputDate').value,storeCode=$('inputStore').value;
  if(!date||!storeCode){toast('Pilih tanggal dan toko terlebih dahulu.','error');return}
  if(state.savingReport)return;
  if(state.inputLoadedKey!==inputKey()){toast('Tunggu pemeriksaan data toko selesai.','error');return;}
  if(state.currentReportLocked){toast('Tanggal ini terkunci. Hubungi Admin untuk membuka akses edit.','error');return}

  const requiredFields=state.kpis.map(k=>({id:'actual-'+k.code,label:k.name}));
  requiredFields.unshift({id:'actual-NET_SALES_SD',label:'NET SALES ACTUAL SD SEKARANG'});
  requiredFields.push({id:'actual-SPD_MTD',label:'SPD ACTUAL MTD SD SEKARANG'});
  requiredFields.push({id:'actual-STD_MTD',label:'AVG MTD STD'});
  document.querySelectorAll('#inputKpiGrid .is-invalid').forEach(el=>el.classList.remove('is-invalid'));
  const missing=requiredFields.filter(field=>{
    const el=$(field.id);
    return !el || el.value.trim()==='';
  });
  if(missing.length){
    missing.forEach(field=>{const el=$(field.id);if(el)el.classList.add('is-invalid')});
    const names=missing.map(field=>field.label).join(', ');
    toast('Tidak dapat menyimpan. Lengkapi '+missing.length+' kolom aktual yang masih kosong: '+names+'.','error');
    const first=$(missing[0].id);
    if(first){first.scrollIntoView({behavior:'smooth',block:'center'});first.focus({preventScroll:true})}
    return;
  }

  const actuals={NET_SALES_SD:parseIdNumberInput($('actual-NET_SALES_SD').value),SPD_MTD:parseIdNumberInput($('actual-SPD_MTD').value),STD_MTD:parseIdNumberInput($('actual-STD_MTD').value)};
  state.kpis.forEach(k=>{actuals[k.code]=parseIdNumberInput($('actual-'+k.code).value)});
  const evidence={...state.currentEvidence};
  const notes=$('inputNotes').value;
  const photos=state.kpis.map(k=>({k,input:$('photo-'+k.code)})).filter(x=>x.input.files?.[0]).map(x=>({...x,file:x.input.files[0]}));
  state.savingReport=true;setInputDisabled(true);$('refreshInputForm').disabled=true;$('inputDate').disabled=true;$('inputStore').disabled=true;
  setLoading(true);
  try{
    // Maksimal dua foto sekaligus supaya HP ringan dan tidak membanjiri GAS.
    for(let i=0;i<photos.length;i+=2){
      const result=await Promise.allSettled(photos.slice(i,i+2).map(async ({k,input,file})=>{
        $('photo-status-'+k.code).textContent='Mengunggah foto…';
        const dataUrl=await fileToCompressedDataUrl(file);
        const upload=await api('uploadEvidence',{date,storeCode,kpiCode:k.code,fileName:file.name,dataUrl});
        evidence[k.code]=upload.fileId;state.currentEvidence[k.code]=upload.fileId;
        input.value='';$('photo-status-'+k.code).textContent='Foto berhasil diunggah.';
      }));
      const error=result.find(x=>x.status==='rejected');if(error)throw error.reason;
    }
    const saved=await api('saveStoreActual',{date,storeCode,actuals,evidence,notes});
    state.currentEvidence=evidence;state.currentReportLocked=true;
    toast(saved.updated?'Laporan berhasil diperbarui.':'Laporan berhasil disimpan.');
    await loadInputForm(); // Hanya form aktif, menu lain mengambil data saat dibuka.
  }catch(err){
    console.error(err);
    if(String(err?.message||err).toLowerCase().includes('terkunci')){await loadInputForm();}
    else if(String(err?.message||err).includes('Waktu tunggu')){
      state.inputLoadedKey='';
      const notice=$('existingReportNotice');notice.className='notice notice-info';
      notice.textContent='Status simpan belum diketahui. Periksa laporan pada Riwayat sebelum mengirim ulang. ';
      const retry=document.createElement('button');retry.type='button';retry.className='btn btn-sm btn-outline-primary';retry.textContent='Periksa status';retry.onclick=loadInputForm;notice.appendChild(retry);
    }else toast(err.message||String(err),'error');
  }finally{
    state.savingReport=false;$('refreshInputForm').disabled=false;$('inputDate').disabled=false;$('inputStore').disabled=false;
    setInputDisabled(state.currentReportLocked||state.inputLoadedKey!==inputKey());setLoading(false);
  }
}



async function loadMonitoring(force=false){
  const date=$('monitoringDate').value;
  if(!date)return;
  const seq=++monitorSeq;
  try{
    const data=await dashboardSnapshot(date,force===true);
    if(seq!==monitorSeq||date!==$('monitoringDate').value)return;
    renderMonitoringTables(data);
  }catch(err){console.error(err)}
}
function ppsaMetricAggregate(stores,code){
  const pairs=(stores||[]).map(store=>({target:store.targets?store.targets[code]:null,actual:store.actuals?store.actuals[code]:null}))
    .filter(pair=>pair.target!==null&&pair.target!==undefined&&pair.target!==''&&pair.actual!==null&&pair.actual!==undefined&&pair.actual!==''&&Number.isFinite(Number(pair.target))&&Number.isFinite(Number(pair.actual)));
  if(!pairs.length)return {target:null,actual:null,achievement:null,coverage:0};
  const average=code==='APC';
  const target=pairs.reduce((sum,pair)=>sum+Number(pair.target),0)/(average?pairs.length:1);
  const actual=pairs.reduce((sum,pair)=>sum+Number(pair.actual),0)/(average?pairs.length:1);
  return {target:target,actual:actual,achievement:target>0?actual/target*100:null,coverage:pairs.length};
}
function renderPPSA(data){
  const stores=data.stores||[];
  const dateLabel=new Date(data.date+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'});
  $('ppsaStoreCount').textContent=stores.length+' TOKO · '+stores.filter(store=>store.hasReport).length+' LAPORAN';
  $('ppsaTableSubtitle').textContent='Target, aktual harian, dan achievement per toko · '+dateLabel+'.';
  const summary=[['PSM','ppsaPsmActual','ppsaPsmNote'],['PWP','ppsaPwpActual','ppsaPwpNote'],['SERTIS','ppsaSertisActual','ppsaSertisNote'],['APC','ppsaApcActual','ppsaApcNote']];
  summary.forEach(([code,valueId,noteId])=>{
    const metric=ppsaMetricAggregate(stores,code);
    $(valueId).textContent=formatKpiValue(code,metric.actual);
    $(noteId).textContent='Target '+formatKpiValue(code,metric.target)+' · ACHV '+formatPercent(metric.achievement)+' · '+metric.coverage+' toko';
  });
  $('ppsaTableHead').innerHTML='<tr><th class="identity-head" rowspan="2">KODE</th><th class="identity-head" rowspan="2">NAMA TOKO</th><th colspan="3">PSM</th><th colspan="3">PWP</th><th colspan="3">SERTIS</th><th colspan="3">APC (AVG)</th><th class="identity-head ppsa-acv-head" rowspan="2">INDIKATOR ACV</th></tr><tr><th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th></tr>';
  const codes=['PSM','PWP','SERTIS','APC'];
  const sortedStores=[...stores].sort((a,b)=>ppsaAcvCount(b)-ppsaAcvCount(a));
  const rows=sortedStores.map(store=>{
    const cells=codes.map(code=>{
      const target=store.targets?store.targets[code]:null;
      const actual=store.actuals?store.actuals[code]:null;
      const achievement=monitoringAchievement(store,code);
      return monitoringCell(formatKpiValue(code,target),'target-cell')+monitoringCell(formatKpiValue(code,actual),'actual-cell')+monitoringCell(formatPercent(achievement),achievementCellClass(code,achievement));
    }).join('');
    const acvCount=ppsaAcvCount(store);
    return '<tr><td class="identity-cell">'+escapeHtml(store.code)+'</td><td class="identity-cell">'+escapeHtml(store.name)+'</td>'+cells+'<td class="ppsa-acv-count">'+acvCount+'</td></tr>';
  }).join('');
  const totals=codes.map(code=>{
    const metric=ppsaMetricAggregate(stores,code);
    return monitoringCell(formatKpiValue(code,metric.target),'target-cell')+monitoringCell(formatKpiValue(code,metric.actual),'actual-cell')+monitoringCell(formatPercent(metric.achievement),achievementCellClass(code,metric.achievement));
  }).join('');
  const totalAcv=stores.reduce((sum,store)=>sum+ppsaAcvCount(store),0);
  $('ppsaTableBody').innerHTML=rows+'<tr class="total-row"><td colspan="2">TOTAL / RATA-RATA</td>'+totals+'<td class="ppsa-acv-count">'+totalAcv+'</td></tr>';
}
function ppsaAcvCount(store){
  return ['PSM','PWP','SERTIS','APC'].reduce((count,code)=>{
    const achievement=monitoringAchievement(store,code);
    return count+(achievement!==null&&Number.isFinite(Number(achievement))&&Number(achievement)>=100?1:0);
  },0);
}
async function loadPPSA(force=false){
  const date=$('ppsaDate').value;
  if(!date)return;
  const seq=++ppsaSeq;
  try{const data=await dashboardSnapshot(date,force===true);if(seq!==ppsaSeq||date!==$('ppsaDate').value)return;renderPPSA(data)}catch(err){console.error(err)}
}

function monitoringAchievement(store,code,period='HARIAN'){
  const target=store.targets?store.targets[code]:null;
  let actual=store.actuals?store.actuals[code]:null;
  if(code==='NET_SALES' && period==='MTD') actual=store.actuals?store.actuals.NET_SALES_SD:null;
  if(code==='SPD' && period==='MTD') actual=store.actuals?store.actuals.SPD_MTD:null;
  if(code==='STD' && period==='MTD') actual=store.actuals?store.actuals.STD_MTD:null;
  if(code==='KWH'||target===null||target===undefined||target===''||Number(target)===0||actual===null||actual===undefined||actual==='')return null;
  return Number(actual)/Number(target)*100;
}
function achievementCellClass(code,value,period='HARIAN'){
  if(value===null||value===undefined||!Number.isFinite(Number(value)))return 'achievement-cell';
  const settings={...DEFAULT_ACHIEVEMENT_SETTINGS,...(state.achievementColors||{})};
  const isMtd=String(period).toUpperCase()==='MTD';
  const below=isMtd?settings.mtdBelow:settings.dailyBelow;
  const achieved=isMtd?settings.mtdAchieved:settings.dailyAchieved;
  const suffix=isMtd?'achv-mtd':'achv-daily';
  if(Number(value)>=achieved)return `achievement-cell is-achieved ${suffix}`;
  if(Number(value)<=below)return `achievement-cell is-below-target ${suffix}`;
  return `achievement-cell is-neutral ${suffix}`;
}

function monitoringCell(value,cls=''){
  return `<td${cls?` class="${cls}"`:''}>${value===null||value===undefined||value===''?'—':value}</td>`;
}
function formatAvgMtdStd(value){return value===null||value===undefined||value===''?'—':formatNumber(value,1);}
function monitoringValue(store,field,kind='actual'){
  const raw=kind==='target'?(store.targets||{})[field]:(store.actuals||{})[field];
  return raw===null||raw===undefined||raw===''?'—':formatKpiValue(field,raw);
}
function monitoringSum(stores,code,kind){
  const key=kind==='target'?'targets':'actuals';
  const vals=stores.map(s=>s[key]&&s[key][code]).filter(v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))).map(Number);
  return vals.length?vals.reduce((a,b)=>a+b,0):null;
}
function monitoringAverage(stores,code,kind){
  const key=kind==='target'?'targets':'actuals';
  const vals=stores.map(s=>s[key]&&s[key][code]).filter(v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))).map(Number);
  return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;
}
function monitoringAggregate(stores,code,kind){
  if(kpiMeta(code).type==='average'){
    const values=(stores||[]).filter(store=>store.targets&&store.actuals&&store.targets[code]!==null&&store.targets[code]!==undefined&&store.targets[code]!==''&&store.actuals[code]!==null&&store.actuals[code]!==undefined&&store.actuals[code]!=='')
      .map(store=>Number((kind==='target'?store.targets:store.actuals)[code])).filter(Number.isFinite);
    return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:null;
  }
  return code==='CONTR_MEMBER'?monitoringAverage(stores,code,kind):monitoringSum(stores,code,kind);
}
function renderMonitoringTables(data){
  const stores=data.stores||[];
  $('monitoringTopHead').innerHTML=`
    <tr><th class="identity-head" rowspan="2">KODE</th><th class="identity-head" rowspan="2">NAMA TOKO</th>
      <th colspan="3">NET SALES</th><th colspan="2">ACHV</th><th colspan="3">STD</th><th colspan="2">ACHV</th>
      <th colspan="3">CONTR. MEMBER</th><th colspan="3">NEW MEMBER</th><th colspan="3">PWP SUEGERR</th></tr>
    <tr><th>TARGET</th><th>ACTUAL H</th><th>ACTUAL SD</th><th>HARIAN</th><th>MTD</th>
      <th>TARGET</th><th>HARIAN</th><th>MTD</th><th>HARIAN</th><th>MTD</th>
      <th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th></tr>`;
  $('monitoringBottomHead').innerHTML=`
    <tr><th class="identity-head" rowspan="2">KODE</th><th class="identity-head" rowspan="2">NAMA TOKO</th>
      <th colspan="3">SPD</th><th colspan="2">ACHV</th><th colspan="3">BEANSPOT</th><th colspan="3">PSM</th><th colspan="3">PWP</th><th colspan="3">SERTIS</th><th colspan="3">APC</th><th colspan="4">KWH LISTRIK</th></tr>
    <tr><th>TARGET</th><th>HARIAN</th><th>MTD SD</th><th>HARIAN</th><th>MTD</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th>
      <th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>TARGET</th><th>ACTUAL</th><th>ACHV</th><th>GAP</th></tr>`;
  const topRows=stores.map(s=>{
    const a=(code)=>monitoringAchievement(s,code);
    return `<tr><td class="identity-cell">${escapeHtml(s.code)}</td><td class="identity-cell">${escapeHtml(s.name)}</td>
      ${monitoringCell(monitoringValue(s,'NET_SALES','target'),'target-cell')}${monitoringCell(monitoringValue(s,'NET_SALES'),'actual-cell')}${monitoringCell(s.actuals&&s.actuals.NET_SALES_SD!==null&&s.actuals.NET_SALES_SD!==undefined?formatRupiah(s.actuals.NET_SALES_SD):'—','actual-cell')}
      ${monitoringCell(formatPercent(a('NET_SALES')) ,achievementCellClass('NET_SALES',a('NET_SALES')))}${monitoringCell(formatPercent(monitoringAchievement(s,'NET_SALES','MTD')),achievementCellClass('NET_SALES',monitoringAchievement(s,'NET_SALES','MTD'),'MTD'))}
      ${monitoringCell(monitoringValue(s,'STD','target'),'target-cell')}${monitoringCell(monitoringValue(s,'STD'),'actual-cell')}${monitoringCell(s.actuals&&s.actuals.STD_MTD!==null&&s.actuals.STD_MTD!==undefined?formatAvgMtdStd(s.actuals.STD_MTD):'—','actual-cell')}${monitoringCell(formatPercent(a('STD')),achievementCellClass('STD',a('STD')))}${monitoringCell(formatPercent(monitoringAchievement(s,'STD','MTD')),achievementCellClass('STD',monitoringAchievement(s,'STD','MTD'),'MTD'))}
      ${monitoringCell(monitoringValue(s,'CONTR_MEMBER','target'),'target-cell')}${monitoringCell(monitoringValue(s,'CONTR_MEMBER'),'actual-cell')}${monitoringCell(formatPercent(a('CONTR_MEMBER')),achievementCellClass('CONTR_MEMBER',a('CONTR_MEMBER')))}
      ${monitoringCell(monitoringValue(s,'NEW_MEMBER','target'),'target-cell')}${monitoringCell(monitoringValue(s,'NEW_MEMBER'),'actual-cell')}${monitoringCell(formatPercent(a('NEW_MEMBER')),achievementCellClass('NEW_MEMBER',a('NEW_MEMBER')))}
      ${monitoringCell(monitoringValue(s,'PWP_SUEGERR','target'),'target-cell')}${monitoringCell(monitoringValue(s,'PWP_SUEGERR'),'actual-cell')}${monitoringCell(formatPercent(a('PWP_SUEGERR')),achievementCellClass('PWP_SUEGERR',a('PWP_SUEGERR')))}</tr>`;
  }).join('');
  const netT=monitoringSum(stores,'NET_SALES','target'),netA=monitoringSum(stores,'NET_SALES','actual'),netSdA=monitoringSum(stores,'NET_SALES_SD','actual');
  const stdT=monitoringSum(stores,'STD','target'),stdA=monitoringSum(stores,'STD','actual'),stdMtdA=monitoringSum(stores,'STD_MTD','actual');
  const conT=monitoringAverage(stores,'CONTR_MEMBER','target'),conA=monitoringAverage(stores,'CONTR_MEMBER','actual');
  const newT=monitoringSum(stores,'NEW_MEMBER','target'),newA=monitoringSum(stores,'NEW_MEMBER','actual');
  const pwpST=monitoringSum(stores,'PWP_SUEGERR','target'),pwpSA=monitoringSum(stores,'PWP_SUEGERR','actual');
  const totalAch=(a,b)=>a!==null&&b!==null&&a!==0?formatPercent(b/a*100):'—';
  const topTotal=`<tr class="total-row"><td colspan="2">TOTAL / RATA-RATA</td>${monitoringCell(formatKpiValue('NET_SALES',netT))}${monitoringCell(formatKpiValue('NET_SALES',netA))}${monitoringCell(formatKpiValue('NET_SALES',netSdA),'actual-cell')}${monitoringCell(totalAch(netT,netA),achievementCellClass('NET_SALES',netT!==null&&netT>0&&netA!==null?netA/netT*100:null))}${monitoringCell(totalAch(netT,netSdA),achievementCellClass('NET_SALES',netT!==null&&netT>0&&netSdA!==null?netSdA/netT*100:null,'MTD'))}${monitoringCell(formatKpiValue('STD',stdT))}${monitoringCell(formatKpiValue('STD',stdA))}${monitoringCell(formatAvgMtdStd(stdMtdA),'actual-cell')}${monitoringCell(totalAch(stdT,stdA),achievementCellClass('STD',stdT!==null&&stdT>0&&stdA!==null?stdA/stdT*100:null))}${monitoringCell(totalAch(stdT,stdMtdA),achievementCellClass('STD',stdT!==null&&stdT>0&&stdMtdA!==null?stdMtdA/stdT*100:null,'MTD'))}${monitoringCell(formatKpiValue('CONTR_MEMBER',conT))}${monitoringCell(formatKpiValue('CONTR_MEMBER',conA))}${monitoringCell(totalAch(conT,conA),achievementCellClass('CONTR_MEMBER',conT!==null&&conT>0&&conA!==null?conA/conT*100:null))}${monitoringCell(formatKpiValue('NEW_MEMBER',newT))}${monitoringCell(formatKpiValue('NEW_MEMBER',newA))}${monitoringCell(totalAch(newT,newA),achievementCellClass('NEW_MEMBER',newT!==null&&newT>0&&newA!==null?newA/newT*100:null))}${monitoringCell(formatKpiValue('PWP_SUEGERR',pwpST))}${monitoringCell(formatKpiValue('PWP_SUEGERR',pwpSA))}${monitoringCell(totalAch(pwpST,pwpSA),achievementCellClass('PWP_SUEGERR',pwpST!==null&&pwpST>0&&pwpSA!==null?pwpSA/pwpST*100:null))}</tr>`;
  $('monitoringTopBody').innerHTML=topRows+topTotal;
  const codes=['SPD','BEANSPOT','PSM','PWP','SERTIS','APC'];
  const bottomRows=stores.map(s=>{
    const cols=[];
    const spdMtdValue=s.actuals&&s.actuals.SPD_MTD!==null&&s.actuals.SPD_MTD!==undefined?formatRupiah(s.actuals.SPD_MTD):'—';
    const spdMtdAch=monitoringAchievement(s,'SPD','MTD');
    cols.push(monitoringCell(monitoringValue(s,'SPD','target'),'target-cell'),monitoringCell(monitoringValue(s,'SPD'),'actual-cell'),monitoringCell(spdMtdValue,'actual-cell'),monitoringCell(formatPercent(monitoringAchievement(s,'SPD')),achievementCellClass('SPD',monitoringAchievement(s,'SPD'))),monitoringCell(formatPercent(spdMtdAch),achievementCellClass('SPD',spdMtdAch,'MTD')));
    codes.slice(1).forEach(code=>cols.push(monitoringCell(monitoringValue(s,code,'target'),'target-cell'),monitoringCell(monitoringValue(s,code),'actual-cell'),monitoringCell(formatPercent(monitoringAchievement(s,code)),achievementCellClass(code,monitoringAchievement(s,code)))));
    const kTarget=monitoringValue(s,'KWH','target'),kActual=monitoringValue(s,'KWH');
    const gap=(s.targets.KWH!==null&&s.targets.KWH!==undefined&&s.actuals.KWH!==null&&s.actuals.KWH!==undefined)?formatNumber(Number(s.actuals.KWH)-Number(s.targets.KWH),1)+' kWh':'—';
    cols.push(monitoringCell(kTarget,'target-cell'),monitoringCell(kActual,'actual-cell'),monitoringCell('—','achievement-cell'),monitoringCell(gap,'gap-cell'));
    return `<tr><td class="identity-cell">${escapeHtml(s.code)}</td><td class="identity-cell">${escapeHtml(s.name)}</td>${cols.join('')}</tr>`;
  }).join('');
  const bottomTotal=[];
  const spdT=monitoringSum(stores,'SPD','target'),spdA=monitoringSum(stores,'SPD','actual'),spdMtdA=monitoringSum(stores,'SPD_MTD','actual');
  bottomTotal.push(monitoringCell(formatKpiValue('SPD',spdT)),monitoringCell(formatKpiValue('SPD',spdA)),monitoringCell(formatKpiValue('SPD',spdMtdA),'actual-cell'),monitoringCell(totalAch(spdT,spdA),achievementCellClass('SPD',spdT!==null&&spdT>0&&spdA!==null?spdA/spdT*100:null)),monitoringCell(totalAch(spdT,spdMtdA),achievementCellClass('SPD',spdT!==null&&spdT>0&&spdMtdA!==null?spdMtdA/spdT*100:null,'MTD')));
  codes.slice(1).forEach(code=>{const t=monitoringAggregate(stores,code,'target'),a=monitoringAggregate(stores,code,'actual');bottomTotal.push(monitoringCell(formatKpiValue(code,t)),monitoringCell(formatKpiValue(code,a)),monitoringCell(totalAch(t,a),achievementCellClass(code,t!==null&&t>0&&a!==null?a/t*100:null)))});
  const kT=monitoringSum(stores,'KWH','target'),kA=monitoringSum(stores,'KWH','actual');
  bottomTotal.push(monitoringCell(formatKpiValue('KWH',kT)),monitoringCell(formatKpiValue('KWH',kA)),monitoringCell('—','achievement-cell'),monitoringCell(kT!==null&&kA!==null?formatNumber(kA-kT,1)+' kWh':'—','gap-cell'));
  $('monitoringBottomBody').innerHTML=bottomRows+`<tr class="total-row"><td colspan="2">TOTAL / RATA-RATA</td>${bottomTotal.join('')}</tr>`;
}


/**
 * Ekspor satu blok tabel monitoring menjadi PNG/JPG resolusi tinggi.
 * Tangkapan diperlebar ke scrollWidth tabel sehingga kolom yang tersembunyi
 * di layar HP tetap ikut masuk ke gambar.
 */
async function exportMonitoringImage(block, format, button){
  const config={
    dashboard:{id:'dashboardStoreTablePanel',name:'Dashboard_Monitoring_Seluruh_Toko',dateInput:'dashboardDate'},
    top:{id:'monitoringTopPanel',name:'Blok_1_Penjualan_Aktivasi',dateInput:'monitoringDate'},
    bottom:{id:'monitoringBottomPanel',name:'Blok_2_Produktivitas_Program_Utilitas',dateInput:'monitoringDate'},
    ppsa:{id:'ppsaTablePanel',name:'Monitoring_PPSA_Per_Toko',dateInput:'ppsaDate'}
  }[block];
  const type=String(format||'png').toLowerCase()==='jpg'?'jpg':'png';
  if(!config){toast('Blok monitoring tidak dikenali.','error');return}
  try{await loadLib('canvas');}catch(err){toast(err.message,'error');return;}
  const panel=$(config.id);
  const table=panel?panel.querySelector('.data-table'):null;
  const bodyRows=table&&table.tBodies.length?Array.from(table.tBodies[0].rows):[];
  if(!panel||!table||!bodyRows.length||(bodyRows.length===1&&bodyRows[0].querySelector('.empty-cell'))){
    toast('Data monitoring belum selesai dimuat. Tunggu sampai tabel tampil, lalu coba lagi.','error');return;
  }

  const originalButton=button?button.innerHTML:'';
  const siblingButtons=panel.querySelectorAll('[data-export-block]');
  siblingButtons.forEach(el=>el.disabled=true);
  if(button){button.innerHTML='<i class="fa-solid fa-spinner fa-spin"></i><span>Proses</span>';button.setAttribute('aria-busy','true')}

  try{
    const tableWidth=Math.ceil(Math.max(table.scrollWidth,table.offsetWidth,table.getBoundingClientRect().width));
    const panelStyle=getComputedStyle(panel);
    const paddingX=Math.max(36,Math.ceil(parseFloat(panelStyle.paddingLeft||0)+parseFloat(panelStyle.paddingRight||0)));
    const exportWidth=tableWidth+paddingX;
    const reportDate=$(config.dateInput).value||todayLocal();
    const dateLabel=new Date(reportDate+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'});
    const panelTitle=block==='dashboard'?'Dashboard · Monitoring Seluruh Toko':(block==='top'?'Blok 1 · Penjualan dan Aktivasi Pelanggan':(block==='bottom'?'Blok 2 · Produktivitas, Program, dan Utilitas':'Monitoring PPSA · Rekap per Toko'));

    const canvas=await window.html2canvas(panel,{
      backgroundColor:'#ffffff',
      scale:2,
      useCORS:true,
      allowTaint:false,
      logging:false,
      width:exportWidth,
      windowWidth:exportWidth+40,
      windowHeight:Math.max(window.innerHeight,panel.scrollHeight+140),
      scrollX:0,
      scrollY:0,
      onclone:(doc)=>{
        const clonedPanel=doc.getElementById(config.id);
        if(!clonedPanel)return;
        // Paksa palet laporan asli meskipun aplikasi sedang memakai tema gelap.
        doc.documentElement.removeAttribute('data-theme');
        doc.body.replaceChildren(clonedPanel);
        doc.body.style.cssText='margin:0;padding:0;width:'+exportWidth+'px;background:#ffffff;display:block;overflow:visible;';
        clonedPanel.classList.add('opr-export-capture');
        clonedPanel.style.cssText='display:block;position:static;width:'+exportWidth+'px;min-width:'+exportWidth+'px;max-width:none;margin:0;padding:22px;background:#ffffff;color:#26384f;border:1px solid #dfe5ed;border-radius:14px;box-shadow:none;box-sizing:border-box;overflow:visible;';
        const wrap=clonedPanel.querySelector('.monitoring-table-wrap');
        if(wrap)wrap.style.cssText='display:block;width:'+tableWidth+'px;min-width:'+tableWidth+'px;max-width:none;overflow:visible;border:1px solid #d5dce6;border-radius:9px;background:#fff;';
        const clonedTable=clonedPanel.querySelector('.data-table');
        if(clonedTable)clonedTable.style.cssText='display:table;width:'+tableWidth+'px;min-width:'+tableWidth+'px;max-width:none;table-layout:auto;border-collapse:collapse;white-space:nowrap;background:#fff;font-size:10px;';
        const controls=clonedPanel.querySelector('.monitoring-export-actions');
        if(controls)controls.remove();
        const dateMeta=doc.createElement('div');
        dateMeta.style.cssText='display:flex;justify-content:space-between;align-items:center;gap:20px;padding:0 0 14px;margin:0 0 15px;border-bottom:2px solid #e5ebf3;color:#284665;font-family:Arial,sans-serif;';
        const brand=doc.createElement('div');
        brand.style.cssText='display:flex;flex-direction:column;gap:3px;';
        const brandTitle=doc.createElement('strong');brandTitle.textContent='OPR GAS';brandTitle.style.cssText='font-size:20px;font-weight:800;letter-spacing:.7px;color:#183b68;';
        const brandSub=doc.createElement('span');brandSub.textContent='STORE PERFORMANCE REPORT · '+state.stores.length+' TOKO';brandSub.style.cssText='font-size:10px;font-weight:700;letter-spacing:1px;color:#718198;';
        brand.append(brandTitle,brandSub);
        const date=doc.createElement('div');date.textContent=panelTitle+' · Tanggal laporan: '+dateLabel;date.style.cssText='font-size:12px;font-weight:700;color:#405b7a;text-align:right;';
        dateMeta.append(brand,date);clonedPanel.insertBefore(dateMeta,clonedPanel.firstChild);
        const footer=doc.createElement('div');footer.textContent='Dihasilkan dari aplikasi OPR GAS · '+dateLabel;footer.style.cssText='padding-top:12px;margin-top:12px;border-top:1px solid #e5ebf3;text-align:right;color:#8794a5;font:10px Arial,sans-serif;';clonedPanel.appendChild(footer);
        const exportStyle=doc.createElement('style');
        exportStyle.textContent=`
          .opr-export-capture,.opr-export-capture *{font-family:Arial,sans-serif!important;box-sizing:border-box!important;}
          .opr-export-capture .panel-heading{display:flex!important;align-items:center!important;justify-content:space-between!important;margin-bottom:14px!important;}
          .opr-export-capture .panel-heading h3{font-size:16px!important;color:#263e5f!important;font-weight:800!important;}
          .opr-export-capture .panel-heading p{font-size:11px!important;color:#758397!important;}
          .opr-export-capture .panel-tag{background:#e5edf8!important;color:#315b8d!important;}
          .opr-export-capture .data-table thead th{background:#91a9d6!important;color:#142f53!important;border:1px solid #718ab7!important;padding:9px 8px!important;font-size:10px!important;}
          .opr-export-capture .data-table thead tr:first-child th{background:#7894c7!important;color:#102b4e!important;}
          .opr-export-capture .data-table thead th.identity-head{background:#d6d6d6!important;color:#30343a!important;}
          .opr-export-capture .data-table tbody td{background:#fff!important;color:#25364d!important;border:1px solid #e4e7ec!important;padding:9px 8px!important;font-size:10px!important;}
          .opr-export-capture .data-table tbody td.identity-cell{background:#f0f1f2!important;color:#333b45!important;font-weight:700!important;}
          .opr-export-capture .data-table tbody td.achievement-cell{background:#f5c7d0!important;color:#7c293d!important;font-weight:800!important;}
          .opr-export-capture .data-table tbody td.achievement-cell.is-achieved{background:#ffffff!important;color:#183b68!important;font-weight:900!important;}
          .opr-export-capture .data-table tbody tr.total-row td.achievement-cell.is-achieved{background:#fff16a!important;color:#333!important;}
          .opr-export-capture .data-table tbody td.gap-cell{background:#fff0a6!important;color:#735800!important;font-weight:800!important;}
          .opr-export-capture .data-table tbody tr.total-row td{background:#fff16a!important;color:#333!important;font-weight:900!important;border-top:2px solid #d8c94e!important;}
        `;
        doc.head.appendChild(exportStyle);
      }
    });

    const mime=type==='jpg'?'image/jpeg':'image/png';
    const blob=await new Promise((resolve,reject)=>{
      canvas.toBlob(result=>result?resolve(result):reject(new Error('Browser tidak berhasil membentuk file gambar.')),mime,type==='jpg'?0.94:undefined);
    });
    const fileName='OPR_GAS_'+config.name+'_'+reportDate+'.'+type;
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');link.href=url;link.download=fileName;link.style.display='none';
    document.body.appendChild(link);link.click();link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    toast('Gambar '+type.toUpperCase()+' berhasil dibuat. Periksa folder Download atau Galeri perangkat.');
  }catch(err){
    console.error('Export monitoring image failed:',err);
    toast('Gagal membuat gambar. Coba lagi atau pilih format lainnya.','error');
  }finally{
    siblingButtons.forEach(el=>el.disabled=false);
    if(button){button.innerHTML=originalButton;button.removeAttribute('aria-busy')}
  }
}

const PPSA_SIMULATION_WEIGHTS = [
  {code:'APC',label:'APC',weight:25},
  {code:'PWP',label:'PWP',weight:25},
  {code:'PSM',label:'PSM',weight:20},
  {code:'SERTIS',label:'SERTIS',weight:30}
];

function ppsaSimulationStorageKey(){
  const storeCode=$('ppsaSimStore').value||'NO_STORE';
  const date=$('ppsaSimDate').value||'NO_DATE';
  return 'opr-gas-ppsa-simulation-v1:'+storeCode+':'+date;
}

function readPPSASimulationDraft(){
  try{
    const raw=localStorage.getItem(ppsaSimulationStorageKey());
    return raw?JSON.parse(raw):{};
  }catch(err){console.warn('Tidak dapat membaca simpanan simulasi PPSA:',err);return {}}
}

function savePPSASimulationDraft(){
  const draft={};
  PPSA_SIMULATION_WEIGHTS.forEach(item=>{
    const targetInput=document.querySelector('[data-ppsa-sim-input="target"][data-code="'+item.code+'"]');
    const actualInput=document.querySelector('[data-ppsa-sim-input="actual"][data-code="'+item.code+'"]');
    draft[item.code]={
      target:targetInput&&targetInput.value.trim()!==''?parseIdNumberInput(targetInput.value):null,
      actual:actualInput&&actualInput.value.trim()!==''?parseIdNumberInput(actualInput.value):null
    };
  });
  try{
    localStorage.setItem(ppsaSimulationStorageKey(),JSON.stringify(draft));
    const status=$('ppsaSimSaveStatus');
    if(status)status.textContent='Tersimpan otomatis di perangkat ini.';
  }catch(err){
    console.warn('Tidak dapat menyimpan simulasi PPSA:',err);
    const status=$('ppsaSimSaveStatus');
    if(status)status.textContent='Penyimpanan browser tidak tersedia. Perhitungan tetap berjalan selama halaman terbuka.';
  }
}

function getPPSASimulationValue(type,code){
  const input=document.querySelector('[data-ppsa-sim-input="'+type+'"][data-code="'+code+'"]');
  if(!input||input.value.trim()==='')return null;
  const value=parseIdNumberInput(input.value);
  return Number.isFinite(value)&&value>=0?value:null;
}

function renderPPSASimulationEmpty(message){
  $('ppsaSimTableBody').innerHTML='<tr><td colspan="7" class="empty-cell">'+escapeHtml(message)+'</td></tr>';
  $('ppsaSimTableFoot').innerHTML='';
  $('ppsaSimActionSummary').className='ppsa-sim-action-summary';
  $('ppsaSimActionSummary').innerHTML='<strong>Analisis toko</strong><span>'+escapeHtml(message)+'</span>';
}

function renderPPSASimulation(){
  const storeCode=$('ppsaSimStore').value;
  const store=(state.stores||[]).find(item=>item.code===storeCode)||(state.allStores||[]).find(item=>item.code===storeCode);
  const date=$('ppsaSimDate').value;
  $('ppsaSimDateLabel').textContent=date?new Date(date+'T00:00:00').toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'}):'—';
  if(!store){renderPPSASimulationEmpty('Data toko tidak ditemukan. Pilih toko terlebih dahulu.');return;}
  state.ppsaSimCurrentStore=store;

  const draft=readPPSASimulationDraft();
  const rows=PPSA_SIMULATION_WEIGHTS.map(item=>{
    const values=draft[item.code]||{};
    const targetValue=values.target===null||values.target===undefined?'':formatIdNumberInput(values.target);
    const actualValue=values.actual===null||values.actual===undefined?'':formatIdNumberInput(values.actual);
    return '<tr data-ppsa-sim-row="'+item.code+'">'+
      '<td class="ppsa-sim-kpi">'+item.label+'</td>'+
      '<td class="ppsa-sim-weight">'+item.weight+'%</td>'+
      '<td><input class="form-control ppsa-sim-input" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" data-ppsa-sim-input="target" data-code="'+item.code+'" data-allow-decimal="false" aria-label="Target '+item.label+'" placeholder="Target" value="'+escapeHtml(targetValue)+'"></td>'+
      '<td><input class="form-control ppsa-sim-input" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" data-ppsa-sim-input="actual" data-code="'+item.code+'" data-allow-decimal="false" aria-label="Aktual '+item.label+'" placeholder="Aktual" value="'+escapeHtml(actualValue)+'"></td>'+
      '<td class="ppsa-sim-acv" data-ppsa-sim-output="acv" data-code="'+item.code+'">—</td>'+
      '<td class="ppsa-sim-score" data-ppsa-sim-output="score" data-code="'+item.code+'">—</td>'+
      '<td class="ppsa-sim-gap-neutral" data-ppsa-sim-output="gap" data-code="'+item.code+'">—</td>'+
      '</tr>';
  }).join('');
  $('ppsaSimTableBody').innerHTML=rows;
  calculatePPSASimulation();
  const status=$('ppsaSimSaveStatus');
  if(status)status.textContent='Angka simulasi tersimpan otomatis per toko dan tanggal di perangkat ini.';
}

function calculatePPSASimulation(){
  const store=state.ppsaSimCurrentStore;
  if(!store)return;
  let weightedTotal=0, completeCount=0;
  const shortfalls=[], achieved=[], missing=[];
  PPSA_SIMULATION_WEIGHTS.forEach(item=>{
    const target=getPPSASimulationValue('target',item.code);
    const actual=getPPSASimulationValue('actual',item.code);
    const hasTarget=target!==null&&target>0;
    const hasActual=actual!==null;
    const acv=hasTarget&&hasActual?actual/target*100:null;
    const score=acv===null?null:acv*item.weight/100;
    const gap=hasTarget&&hasActual?actual-target:null;
    const acvCell=document.querySelector('[data-ppsa-sim-output="acv"][data-code="'+item.code+'"]');
    const scoreCell=document.querySelector('[data-ppsa-sim-output="score"][data-code="'+item.code+'"]');
    const gapCell=document.querySelector('[data-ppsa-sim-output="gap"][data-code="'+item.code+'"]');
    if(acvCell)acvCell.textContent=acv===null?'—':formatNumber(acv,0)+'%';
    if(scoreCell)scoreCell.textContent=score===null?'—':formatNumber(score,0)+'%';
    if(gapCell){
      gapCell.textContent=gap===null?'—':formatNumber(gap);
      gapCell.className=gap===null?'ppsa-sim-gap-neutral':gap<0?'ppsa-sim-gap-negative':'ppsa-sim-gap-positive';
    }
    if(score!==null){weightedTotal+=score;completeCount++;}
    if(!hasTarget||!hasActual){missing.push(item.code);return;}
    if(gap<0)shortfalls.push({code:item.code,gap:Math.abs(gap)});
    else achieved.push(item.code);
  });

  const complete=completeCount===PPSA_SIMULATION_WEIGHTS.length;
  const totalScore=complete?formatNumber(weightedTotal,0)+'%':'Belum lengkap';
  $('ppsaSimTableFoot').innerHTML='<tr><td class="text-start">TOTAL</td><td>100%</td><td colspan="3">'+(complete?'SELURUH INDIKATOR TERISI':'LENGKAPI TARGET & AKTUAL')+'</td><td class="ppsa-sim-total-score">'+totalScore+'</td><td>—</td></tr>';

  let summary='';
  if(missing.length){
    summary='Lengkapi Target dan Aktual untuk '+missing.join(', ')+'. ';
    if(shortfalls.length)summary+='Saat ini masih perlu dikejar: '+shortfalls.map(item=>item.code+' kurang '+formatNumber(item.gap)).join('; ')+'. ';
    if(achieved.length)summary+='Target sementara tercapai pada '+achieved.join(', ')+'.';
  }else if(shortfalls.length){
    summary='Indikator yang perlu dikejar: '+shortfalls.map(item=>item.code+' kurang '+formatNumber(item.gap)).join('; ')+'.';
    if(achieved.length)summary+=' Target tercapai atau terlampaui pada '+achieved.join(', ')+'.';
  }else{
    summary='Seluruh indikator telah mencapai atau melampaui target. Pertahankan pencapaian ini.';
  }
  $('ppsaSimActionSummary').className='ppsa-sim-action-summary'+(shortfalls.length?' is-warning':complete?' is-success':'');
  $('ppsaSimActionSummary').innerHTML='<strong>Analisis '+escapeHtml(store.code)+' · '+escapeHtml(store.name)+'</strong><span>'+escapeHtml(summary)+'</span>';
}

function handlePPSASimulationInput(event){
  const input=event.target.closest('[data-ppsa-sim-input]');
  if(!input)return;
  formatActualNumberInput(input);
  calculatePPSASimulation();
  savePPSASimulationDraft();
}

function resetPPSASimulation(){
  const storeCode=$('ppsaSimStore').value;
  const date=$('ppsaSimDate').value;
  if(!storeCode||!date){renderPPSASimulationEmpty('Pilih toko dan tanggal simulasi terlebih dahulu.');return;}
  const store=(state.stores||[]).find(item=>item.code===storeCode)||(state.allStores||[]).find(item=>item.code===storeCode);
  const label=store?store.code+' · '+store.name:storeCode;
  if(!confirm('Kosongkan seluruh angka simulasi untuk '+label+' pada tanggal ini?'))return;
  try{localStorage.removeItem(ppsaSimulationStorageKey())}catch(err){console.warn(err)}
  renderPPSASimulation();
  toast('Angka simulasi berhasil dikosongkan.');
}

function loadPPSASimulation(){
  const date=$('ppsaSimDate').value;
  const storeCode=$('ppsaSimStore').value;
  if(!date){renderPPSASimulationEmpty('Pilih tanggal simulasi terlebih dahulu.');return;}
  if(!storeCode){renderPPSASimulationEmpty('Pilih toko terlebih dahulu.');return;}
  renderPPSASimulation();
}

async function loadHistory(){
  const seq=++historySeq,date=$('historyDate').value||'',storeCode=$('historyStore').value||'';
  try{
    const rows=await api('getReports',{date,storeCode});if(seq!==historySeq||date!==($('historyDate').value||'')||storeCode!==($('historyStore').value||''))return;state.history=rows;$('historyCount').textContent=rows.length+' laporan';
    if(!rows.length){$('historyTableBody').innerHTML='<tr><td colspan="12" class="empty-cell">Belum ada laporan pada filter ini.</td></tr>';return}
    $('historyTableBody').innerHTML=rows.map(r=>`<tr><td>${escapeHtml(r.date)}</td><td><strong>${escapeHtml(r.storeCode)}</strong></td><td>${escapeHtml(r.storeName)}</td><td>${formatKpiValue('NET_SALES',r.actuals.NET_SALES)}</td><td>${formatKpiValue('SPD',r.actuals.SPD)}</td><td>${formatKpiValue('SPD',r.actuals.SPD_MTD)}</td><td>${formatKpiValue('STD',r.actuals.STD)}</td><td>${formatAvgMtdStd(r.actuals.STD_MTD)}</td><td>${formatKpiValue('APC',r.actuals.APC)}</td><td>${Object.keys(r.evidence||{}).length?Object.keys(r.evidence||{}).length+' foto':'0 foto'}</td><td>${escapeHtml(r.updatedAt||'—')}</td><td>${r.isLocked?'<span class="status-chip pending"><i class="fa-solid fa-lock"></i>Terkunci</span>':'<button class="action-link" data-edit-id="'+escapeHtml(r.id)+'">Edit</button>'}${state.adminToken?`<button class="action-link danger" data-delete-id="${escapeHtml(r.id)}">Hapus</button>`:''}</td></tr>`).join('');
  }catch(err){console.error(err)}
}
async function handleHistoryAction(event){
  const edit=event.target.closest('[data-edit-id]');if(edit){const row=state.history.find(r=>r.id===edit.dataset.editId);if(!row)return;if(row.isLocked){toast('Laporan terkunci. Minta Admin membuka akses edit terlebih dahulu.','error');return}setPage('input');$('inputDate').value=row.date;$('inputStore').value=row.storeCode;await loadInputForm();return}
  const del=event.target.closest('[data-delete-id]');if(del){if(!confirm('Hapus laporan ini? Tindakan ini tidak dapat dibatalkan.'))return;try{await api('adminDeleteReport',state.adminToken,del.dataset.deleteId);toast('Laporan berhasil dihapus.');await loadHistory();await loadDashboard()}catch(err){console.error(err)}}
}
function exportHistoryCsv(){
  if(!state.history.length){toast('Tidak ada data untuk diekspor.','error');return}
  const columns=['Tanggal','Kode Toko','Nama Toko',...state.kpis.map(k=>'Actual '+k.name),'Actual MTD SPD s/d Sekarang','Actual Net Sales s/d Sekarang','AVG MTD STD','Catatan','Diperbarui'];
  const rows=state.history.map(r=>[r.date,r.storeCode,r.storeName,...state.kpis.map(k=>k.code==='CONTR_MEMBER'&&r.actuals[k.code]!==null?r.actuals[k.code]*100:(r.actuals[k.code]??'')),r.actuals.SPD_MTD??'',r.actuals.NET_SALES_SD??'',r.actuals.STD_MTD??'',r.notes,r.updatedAt]);
  const csv=[columns,...rows].map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
  const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='OPR_GAS_Riwayat_'+( $('historyDate').value||'semua-tanggal')+'.csv';a.click();URL.revokeObjectURL(url);
}

async function handleAdminLogin(event){
  event.preventDefault();if(blocking)return;try{const data=await api('adminLogin',$('adminUsername').value,$('adminPassword').value);state.adminToken=data.token;sessionStorage.setItem('oprV2AdminToken',data.token);setAdminMode(true);closeAdminLogin();setPage('admin');toast('Login admin berhasil.');if(data.mustChangePassword)toast('Segera ganti kata sandi sementara.','error')}catch(err){console.error(err)}
}
async function refreshAdminStoreLists(preferredCode){
  const all=await api('adminGetStores',state.adminToken);state.allStores=all;state.stores=all.filter(store=>store.status==='AKTIF');
  const selectedTarget=preferredCode||$('adminStore').value;
  fillSelect('adminStore',state.allStores,'Pilih toko');fillSelect('storeManagerSelect',state.allStores,'Pilih toko untuk diedit');fillSelect('lockStore',state.allStores,'Pilih toko');
  if(selectedTarget&&state.allStores.some(store=>store.code===selectedTarget))$('adminStore').value=selectedTarget;
  if(preferredCode&&state.allStores.some(store=>store.code===preferredCode))$('storeManagerSelect').value=preferredCode;
  fillSelect('inputStore',state.stores,'Pilih toko');fillSelect('historyStore',state.allStores,'Semua toko');fillSelect('ppsaSimStore',state.stores,'Pilih toko');if(state.stores.length&&!$('ppsaSimStore').value)$('ppsaSimStore').value=state.stores[0].code;
  const countLabel=$('sidebarStoreCount');if(countLabel)countLabel.textContent=state.stores.length+' TOKO AKTIF';const storeTag=$('storeCountTag');if(storeTag)storeTag.textContent=state.stores.length+' TOKO AKTIF';
}
async function loadAdminData(){
  if(!state.adminToken)return;
  try{
    await refreshAdminStoreLists();
    if(!$('adminStore').value&&state.allStores.length)$('adminStore').value=state.allStores[0].code;
    if(!$('lockStore').value&&state.allStores.length)$('lockStore').value=state.allStores[0].code;
    await Promise.allSettled([loadAdminTargetForm(),loadAchievementColors(),loadStoreManagerForm(),loadAdminReportLock(),loadAudit()]);
  }catch(err){console.error(err)}
}
async function loadAdminTargetForm(){
  if(!state.adminToken||!$('adminStore').value)return;
  const seq=++adminTargetSeq,code=$('adminStore').value,token=state.adminToken;
  $('saveTargetsButton').disabled=true;
  try{
    const targets=await api('adminGetTargets',token);
    if(seq!==adminTargetSeq||code!==$('adminStore').value||token!==state.adminToken)return;
    state.targets=targets;
    const row=targets[code]||{};
    state.kpis.forEach(k=>{const value=row[k.code];$('admin-target-'+k.code).value=value===null||value===undefined?'':(k.code==='CONTR_MEMBER'?Number(value)*100:value)});
    $('saveTargetsButton').disabled=false;
  }catch(err){console.error(err)}
}
async function saveTargets(){
  const storeCode=$('adminStore').value;if(!storeCode){toast('Pilih toko terlebih dahulu.','error');return}
  const targets={};state.kpis.forEach(k=>targets[k.code]=$('admin-target-'+k.code).value.trim()===''?'':Number($('admin-target-'+k.code).value));
  try{await api('adminSaveTargets',state.adminToken,{storeCode:storeCode,targets:targets});toast('Target toko berhasil diperbarui.');const boot=await api('getBootstrap');state.targets=boot.targets;await loadAdminTargetForm();await loadDashboard()}catch(err){console.error(err)}
}
async function loadStoreManagerForm(){
  const code=$('storeManagerSelect').value;const store=state.allStores.find(item=>item.code===code);
  state.editingStoreCode=store?store.code:'';
  $('managerStoreCode').value=store?store.code:'';$('managerStoreCode').readOnly=!!store;
  $('managerStoreName').value=store?store.name:'';$('managerStoreStatus').value=store?store.status:'AKTIF';
  $('saveStoreButton').innerHTML=store?'<i class="fa-solid fa-floppy-disk me-1"></i>Simpan Perubahan':'<i class="fa-solid fa-plus me-1"></i>Tambah Toko';
}
function startNewStore(){
  state.editingStoreCode='';$('storeManagerSelect').value='';$('managerStoreCode').value='';$('managerStoreCode').readOnly=false;$('managerStoreName').value='';$('managerStoreStatus').value='AKTIF';$('managerStoreCode').focus();$('saveStoreButton').innerHTML='<i class="fa-solid fa-plus me-1"></i>Tambah Toko';
}
async function saveStoreManagement(){
  const payload={originalCode:state.editingStoreCode,code:$('managerStoreCode').value.trim(),name:$('managerStoreName').value.trim(),status:$('managerStoreStatus').value};
  if(!payload.code||!payload.name){toast('Kode dan nama toko wajib diisi.','error');return}
  try{const result=await api('adminSaveStore',state.adminToken,payload);toast(result.status==='NONAKTIF'?'Data toko berhasil disimpan sebagai NONAKTIF.':'Data toko berhasil disimpan.');await refreshAdminStoreLists(result.code);$('adminStore').value=result.code;await loadAdminTargetForm();await loadStoreManagerForm();await loadDashboard();await loadMonitoring()}catch(err){console.error(err)}
}
async function downloadTargetTemplate(){
  try{await loadLib('xlsx');}catch(err){toast(err.message,'error');return;}
  const headers=['KODE_TOKO','NAMA_TOKO',...state.kpis.map(k=>'TARGET_'+k.code)];
  const rows=state.allStores.map(store=>[store.code,store.name,...state.kpis.map(k=>{const value=(state.targets[store.code]||{})[k.code];return value===null||value===undefined?'':value})]);
  const ws=XLSX.utils.aoa_to_sheet([headers,...rows]);
  state.kpis.forEach((k,index)=>{if(k.code==='CONTR_MEMBER'){for(let r=2;r<=rows.length+1;r++){const cell=ws[XLSX.utils.encode_cell({r:r-1,c:index+2})];if(cell)cell.z='0.0%'}}});
  ws['!cols']=[{wch:14},{wch:28},...state.kpis.map(()=>({wch:18}))];
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'TARGET_OPR');XLSX.writeFile(wb,'OPR_GAS_TEMPLATE_TARGET.xlsx');
}
async function importTargetsFromExcel(){
  const input=$('targetExcelFile');const file=input.files&&input.files[0];if(!file){toast('Pilih file Excel terlebih dahulu.','error');return}
  try{await loadLib('xlsx');}catch(err){toast(err.message,'error');return;}
  try{
    const buffer=await file.arrayBuffer();const workbook=XLSX.read(buffer,{type:'array',cellDates:false});
    const sheetName=workbook.SheetNames.includes('TARGET_OPR')?'TARGET_OPR':workbook.SheetNames[0];
    const matrix=XLSX.utils.sheet_to_json(workbook.Sheets[sheetName],{header:1,defval:'',raw:true});
    if(matrix.length<2)throw new Error('File Excel tidak memiliki baris target.');
    const headers=matrix[0].map(value=>String(value||''));const rows=matrix.slice(1).filter(row=>row.some(value=>String(value??'').trim()!==''));
    if(!confirm('Impor target dari '+file.name+'? Baris toko yang tercantum akan diperbarui. Sel target kosong akan mempertahankan nilai lama.'))return;
    const result=await api('adminImportTargets',state.adminToken,{headers:headers,rows:rows,source:file.name});
    toast(result.updatedStores+' toko berhasil diperbarui dari Excel.');input.value='';await refreshTargetCache();await loadAdminTargetForm();await loadDashboard();await loadMonitoring();await loadAudit();
  }catch(err){console.error(err)}
}
async function importTargetsFromSheet(){
  const url=$('targetSpreadsheetUrl').value.trim();if(!url){toast('Masukkan tautan Google Spreadsheet.','error');return}
  if(!confirm('Impor target dari Google Spreadsheet ini? Baris toko yang tercantum akan diperbarui. Sel target kosong akan mempertahankan nilai lama.'))return;
  try{const result=await api('adminImportTargetsFromSpreadsheet',state.adminToken,url);toast(result.updatedStores+' toko berhasil diperbarui dari Spreadsheet.');await refreshTargetCache();await loadAdminTargetForm();await loadDashboard();await loadMonitoring();await loadAudit()}catch(err){console.error(err)}
}
async function refreshTargetCache(){const boot=await api('getBootstrap');state.bootstrap=boot;state.targets=boot.targets;state.allStores=boot.stores||state.allStores;state.stores=boot.activeStores||state.stores;fillSelect('ppsaSimStore',state.stores,'Pilih toko');if(state.stores.length&&!$('ppsaSimStore').value)$('ppsaSimStore').value=state.stores[0].code}
async function loadAdminReportLock(){
  if(!state.adminToken||!$('lockStore').value||!$('lockDate').value)return;
  try{
    const data=await api('adminGetReportLock',state.adminToken,$('lockDate').value,$('lockStore').value);
    const status=$('reportLockStatus');
    if(!data.hasReport&&data.isLocked){status.className='notice notice-locked';status.innerHTML='<i class="fa-solid fa-lock"></i><span>Tanggal dikunci untuk toko ini, tetapi belum ada laporan. Admin dapat membuka akses agar toko dapat mengirim input.</span>';}
    else if(!data.hasReport){status.className='notice notice-info';status.innerHTML='<i class="fa-solid fa-circle-info"></i><span>Belum ada laporan pada tanggal dan toko yang dipilih.</span>';}
    else if(data.isLocked){status.className='notice notice-locked';status.innerHTML='<i class="fa-solid fa-lock"></i><span>Laporan terkunci. Terakhir diperbarui: '+escapeHtml(data.updatedAt||'—')+'. Admin dapat membuka akses edit.</span>';}
    else{status.className='notice notice-unlocked';status.innerHTML='<i class="fa-solid fa-unlock-keyhole"></i><span>Akses edit sedang terbuka. Simpan perubahan dari halaman Input Actual untuk mengunci kembali.</span>';}
    $('unlockReportDateButton').disabled=!data.isLocked;$('lockReportDateButton').disabled=!data.hasReport||data.isLocked;
  }catch(err){console.error(err)}
}
async function setAdminReportLock(unlock){
  const storeCode=$('lockStore').value,date=$('lockDate').value;if(!storeCode||!date){toast('Pilih toko dan tanggal terlebih dahulu.','error');return}
  const reason=$('lockReason').value.trim();
  const message=unlock?'Buka akses input atau edit untuk toko dan tanggal ini?':'Kunci kembali laporan untuk toko dan tanggal ini?';
  if(!confirm(message))return;
  try{await api('adminSetReportLock',state.adminToken,date,storeCode,unlock,reason);$('lockReason').value='';toast(unlock?'Tanggal berhasil dibuka.':'Tanggal berhasil dikunci kembali.');await loadAdminReportLock();await loadHistory();await loadAudit()}catch(err){console.error(err)}
}
async function bulkUnlockReportDate(){
  const date=$('lockDate').value;
  if(!date){toast('Pilih tanggal laporan terlebih dahulu.','error');return}
  const reason=$('lockReason').value.trim();
  if(!confirm('Buka akses input dan edit untuk SEMUA toko pada tanggal '+date+'? Toko yang belum mengirim laporan dapat membuat input baru, sedangkan toko yang sudah mengirim laporan dapat melakukan koreksi. Setelah koreksi disimpan, sistem akan mengunci kembali laporan tersebut.'))return;
  try{
    const result=await api('adminBulkUnlockReportDate',state.adminToken,date,reason);
    $('lockReason').value='';
    toast(result.totalStores===0?'Tidak ada toko untuk diproses.':result.unlockedCount+' toko baru dibuka; '+result.alreadyUnlockedCount+' sudah terbuka.');
    await loadAdminReportLock();
    await loadHistory();
    await loadDashboard();
    await loadAudit();
  }catch(err){console.error(err)}
}
async function bulkLockReportDate(){
  const date=$('lockDate').value;
  if(!date){toast('Pilih tanggal laporan terlebih dahulu.','error');return}
  const reason=$('lockReason').value.trim();
  if(!confirm('Kunci tanggal '+date+' untuk SEMUA toko, termasuk toko yang belum mengirim laporan? Setelah dikunci, toko yang belum input tidak dapat mengirim laporan sampai Admin membuka akses.'))return;
  try{
    const result=await api('adminBulkLockReportDate',state.adminToken,date,reason);
    $('lockReason').value='';
    toast(result.totalStores===0?'Tidak ada toko untuk diproses.':result.lockedCount+' toko baru dikunci; '+result.alreadyLockedCount+' sudah terkunci.');
    await loadAdminReportLock();
    await loadHistory();
    await loadDashboard();
    await loadAudit();
  }catch(err){console.error(err)}
}
async function loadAudit(){if(!state.adminToken)return;try{const rows=await api('adminGetAudit',state.adminToken);$('auditTableBody').innerHTML=rows.length?rows.map(r=>`<tr><td>${escapeHtml(r.createdAt)}</td><td>${escapeHtml(r.action)}</td><td>${escapeHtml(r.entity)}</td><td>${escapeHtml(r.details)}</td></tr>`).join(''):'<tr><td colspan="4" class="empty-cell">Belum ada aktivitas.</td></tr>'}catch(err){console.error(err)}}
async function changeAdminPassword(event){event.preventDefault();const u=$('newAdminUsername').value.trim(),a=$('newAdminPassword').value,b=$('confirmAdminPassword').value;const valid=/^[A-Za-z0-9]{6,40}$/.test(u)&&/^[A-Za-z0-9]{6,}$/.test(a);if(!valid){toast('Username dan kata sandi harus berupa huruf/angka, minimal 6 karakter.','error');return}if(a!==b){toast('Konfirmasi kata sandi belum sama.','error');return}try{const result=await api('adminUpdateCredentials',state.adminToken,u,a);state.adminToken=result.token||state.adminToken;sessionStorage.setItem('oprV2AdminToken',state.adminToken);$('newAdminUsername').value='';$('newAdminPassword').value='';$('confirmAdminPassword').value='';toast('Username dan kata sandi admin berhasil diperbarui.')}catch(err){console.error(err)}}


const adminPasswordToggle=document.getElementById('adminPasswordToggle');
if(adminPasswordToggle){
  adminPasswordToggle.addEventListener('click',()=>{
    const field=document.getElementById('adminPassword');
    if(!field)return;
    const visible=field.type==='password';
    field.type=visible?'text':'password';
    adminPasswordToggle.innerHTML=visible?'<i class="fa-regular fa-eye-slash"></i>':'<i class="fa-regular fa-eye"></i>';
    adminPasswordToggle.setAttribute('aria-label',visible?'Sembunyikan password':'Tampilkan password');
  });
}
const adminForgotPassword=document.getElementById('adminForgotPassword');
if(adminForgotPassword){
  adminForgotPassword.addEventListener('click',()=>{
    if(typeof toast==='function')toast('Silakan hubungi pengelola aplikasi untuk bantuan reset password.','info');
    else alert('Silakan hubungi pengelola aplikasi untuk bantuan reset password.');
  });
}

document.addEventListener('DOMContentLoaded',()=>{ $('retryConnection').addEventListener('click',init); init(); });
