import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, createUserWithEmailAndPassword, EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js';
import { getFirestore, collection, doc, getDoc, getDocs, query, where, runTransaction, writeBatch, setDoc, onSnapshot } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const firebase = initializeApp(firebaseConfig);
const auth = getAuth(firebase), db = getFirestore(firebase);
const passwordResetEnabled = false;
const root = document.querySelector('#app'), account = document.querySelector('#account');
const notice = document.querySelector('#notice');
let profile = null, data = {}, page = 'dashboard', noticeTimer, dailyStatus = new Set(), stopStatus;
let checklistFilter = {search:'',status:'all',block:'all',type:'all'};
let dailyIssues = new Set();
let thumbnailObserver;
const thumbnailCache = new Map();
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = () => { const d=new Date(); return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); };
const now = () => new Date().toISOString();
const isAdmin = () => profile?.role === 'admin';
const ref = (table, id) => doc(db, 'pemadam_' + table, String(id));
const meta = () => ref('meta', 'state');
const eye = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const field = (label, name, type='text', value='', extra='') => {
  const input='<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+extra+'>';
  return '<label>'+esc(label)+(type==='password'?'<span class="password-field">'+input+'<button type="button" class="toggle-password" aria-label="Papar kata laluan" aria-pressed="false">'+eye+'</button></span>':input)+'</label>';
};
const select = (label, name, options) => '<label>' + esc(label) + '<select name="' + name + '">' + options.map(x => '<option value="' + esc(x[0]) + '">' + esc(x[1]) + '</option>').join('') + '</select></label>';
const choiceField = (label,name,options) => '<fieldset class="choice-field"><legend>'+esc(label)+'</legend><div class="choice-options">'+
  options.map(([value,text],i)=>'<label><input type="radio" name="'+name+'" value="'+esc(value)+'" '+(i===0?'checked':'')+'><span>'+esc(text)+'</span></label>').join('')+'</div></fieldset>';
const choices = arr => arr.map(x => [x,x]);
const months = ['Januari','Februari','Mac','April','Mei','Jun','Julai','Ogos','September','Oktober','November','Disember'];
function expiryPicker() {
  const year=new Date().getFullYear();
  const options=(values)=>'<option value="">Pilih</option>'+values.map(([v,t])=>'<option value="'+v+'">'+esc(t)+'</option>').join('');
  const numbers=(start,end)=>Array.from({length:end-start+1},(_,i)=>[String(start+i).padStart(2,'0'),String(start+i)]);
  return '<fieldset class="expiry-picker"><legend>Tarikh luput</legend><p class="muted">Pilih hari, bulan dan tahun pada label pemadam api.</p><div class="expiry-parts">'+
    '<label>Hari<select name="expiry_day" required>'+options(numbers(1,31))+'</select></label>'+
    '<label>Bulan<select name="expiry_month" required>'+options(months.map((m,i)=>[String(i+1).padStart(2,'0'),m]))+'</select></label>'+
    '<label>Tahun<select name="expiry_year" required>'+options(Array.from({length:61},(_,i)=>[String(year-20+i),String(year-20+i)]))+'</select></label></div></fieldset>';
}
function updateExpiryDays(form) {
  const day=form.elements.expiry_day, month=Number(form.elements.expiry_month.value), year=Number(form.elements.expiry_year.value);
  const max=month && year ? new Date(year,month,0).getDate() : 31;
  for(const option of day.options) option.disabled=Boolean(option.value && Number(option.value)>max);
  if(Number(day.value)>max) day.value='';
}
function fillExpiry(form, value) {
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  const year=form.elements.expiry_year;
  if(match && ![...year.options].some(o=>o.value===match[1])) year.add(new Option(match[1],match[1]));
  year.value=match?.[1] || '';
  form.elements.expiry_month.value=match?.[2] || '';
  form.elements.expiry_day.value=match?.[3] || '';
  updateExpiryDays(form);
}
function manufacturePicker() {
  const year=new Date().getFullYear();
  const options=Array.from({length:61},(_,i)=>[String(year-i),String(year-i)]);
  return '<label class="manufacture-picker">Tahun pembuatan tong<select name="manufacture_year" required><option value="">Pilih tahun</option>'+
    options.map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('')+'</select></label>';
}
function fillManufacture(form, asset) {
  const selectEl=form.elements.manufacture_year;
  const previous=data.inspections.filter(i=>i.extinguisher_id===asset?.id && !i.reset_at && i.manufacture_year)
    .sort((a,b)=>b.id-a.id)[0]?.manufacture_year;
  const year=String(previous || asset?.manufacturer_date?.slice(0,4) || '');
  if(/^\d{4}$/.test(year) && ![...selectEl.options].some(o=>o.value===year)) selectEl.add(new Option(year,year));
  selectEl.value=year;
}
const submit = text => '<button class="submit" type="submit">' + esc(text) + '</button>';
const card = html => '<section class="card">' + html + '</section>';
const btn = (action, id, label, cls='secondary') => '<button class="' + cls + '" data-action="' + action + '" data-id="' + esc(id) + '">' + esc(label) + '</button>';
function message(s) { notice.textContent = s; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => notice.textContent = '', 4500); }
function error(e) {
  console.error(e);
  const messages = {
    'auth/invalid-credential':'ID, emel atau kata laluan tidak sepadan.',
    'auth/invalid-email':'Format ID atau emel tidak sah.',
    'auth/user-disabled':'Akaun ini telah dinyahaktifkan.',
    'auth/too-many-requests':'Terlalu banyak percubaan. Sila cuba semula kemudian.',
    'auth/network-request-failed':'Sambungan ke Firebase gagal. Semak Internet.',
    'auth/unauthorized-domain':'Domain laman ini belum dibenarkan dalam Firebase.',
    'permission-denied':'Akses data Firebase ditolak.'
  };
  message(messages[e?.code] || e?.message || 'Operasi gagal.');
}
function table(headers, rows) {
  return '<div class="scroll"><table><thead><tr>' + headers.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' +
    (rows.length ? rows.map(r => '<tr>' + r.map((c,i) => '<td data-label="' + esc(headers[i] || 'Tindakan') + '">' + c + '</td>').join('') + '</tr>').join('') : '<tr><td class="empty" colspan="' + headers.length + '">Tiada rekod.</td></tr>') + '</tbody></table></div>';
}
async function read(table, condition) {
  const col = collection(db, 'pemadam_' + table);
  const snapshot = await getDocs(condition ? query(col, where(condition[0], '==', condition[1])) : col);
  return snapshot.docs.map(d => ({...d.data(), id: Number(d.id)})).sort((a,b) => b.id-a.id);
}
async function load() {
  const [extinguishers, inspections, users, audit_logs] = await Promise.all([
    read('extinguishers'), read('inspections', isAdmin() ? null : ['user_id',profile.id]),
    isAdmin() ? read('users') : [],
    isAdmin() ? read('audit_logs') : []
  ]);
  data = {extinguishers, inspections, users, audit_logs};
}
function assetName(id) { const a = data.extinguishers.find(x => x.id === Number(id)); return a ? a.serial_number + ' · ' + a.location : '#' + id; }
function userName(id) { return data.users.find(x => x.id === Number(id))?.full_name || (profile.id === Number(id) ? profile.username : '#' + id); }
function loginView() {
  account.innerHTML = '';
  root.innerHTML = '<section class="card login"><h1>Log masuk</h1><p class="muted">Gunakan ID admin atau pemeriksa dan kata laluan.</p><form id="login">' +
    field('ID atau emel','username','text','','required autocomplete="username"') +
    field('Kata laluan','password','password','','required autocomplete="current-password"') + submit('Log masuk') + '</form></section>';
}
const pages = [['dashboard','Ringkasan'],['assets','Aset'],['inspect','Pemeriksaan'],['history','Sejarah'],['reports','Laporan'],['users','Pengguna'],['audit','Audit'],['account','Akaun saya']];
const icons = {
  dashboard:'<path d="M3 3h8v8H3zM15 3h6v8h-6zM3 15h8v6H3zM15 15h6v6h-6z"/>',
  assets:'<path d="M4 7h16v14H4zM8 7V3h8v4M8 12h8"/>',
  inspect:'<path d="M8 4h8v4H8zM6 6H4v15h16V6h-2M8 14l3 3 5-6"/>',
  history:'<path d="M3 12a9 9 0 1 0 3-7L3 8m0-5v5h5M12 7v5l3 2"/>',
  reports:'<path d="M4 20V4m0 16h17M8 16v-5m5 5V7m5 9v-8"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8m8 3a4 4 0 0 1 4 4v3"/>',
  audit:'<path d="M12 3l8 3v6c0 5-4 8-8 10-4-2-8-5-8-10V6zM9 12l2 2 4-5"/>',
  account:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8"/>'
};
function icon(name) { return '<svg class="nav-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]||'')+'</svg>'; }
function render() {
  if (!profile) return loginView();
  account.innerHTML = '<div class="row"><span>' + esc(profile.username) + '</span>' + btn('logout','','Log keluar') + '</div>';
  const allowed = pages.filter(([p]) => isAdmin() || !['users','audit'].includes(p));
  const current=allowed.find(([p])=>p===page) || allowed[0];
  const sidebar='<nav class="sidebar-nav" aria-label="Navigasi desktop"><div class="sidebar-title">MENU UTAMA</div>'+
    allowed.map(([p,label])=>'<button aria-current="'+(p===page?'page':'false')+'" class="'+(p===page?'active':'')+'" data-action="page" data-id="'+p+'">'+icon(p)+esc(label)+'</button>').join('')+'</nav>';
  root.innerHTML = sidebar + '<nav class="dropdown-nav" aria-label="Menu utama"><details><summary>'+icon(current[0])+'<span>'+esc(current[1])+'</span><span class="chevron" aria-hidden="true">▾</span></summary><div class="dropdown-items">' +
    allowed.map(([p,label]) => '<button aria-current="'+(p===page?'page':'false')+'" class="' + (p===page?'active':'') + '" data-action="page" data-id="' + p + '">' + icon(p) + label + '</button>').join('') + '</div></details></nav><div id="view"></div>';
  const view = document.querySelector('#view');
  if (page === 'dashboard') {
    const active=data.extinguishers.filter(a=>a.status==='Aktif');
    const done=active.filter(a=>checkedToday(a.id));
    const percent=active.length ? Math.round(done.length/active.length*100) : 0;
    view.innerHTML = '<section class="hero"><div class="eyebrow">PUSAT PENGURUSAN</div><h1>Ringkasan pemeriksaan</h1><p>Pantau status aset dan kemajuan semakan harian.</p><div class="hero-progress"><span>Semakan hari ini</span><strong>'+percent+'%</strong><div class="track"><i style="width:'+percent+'%"></i></div></div></section><div class="grid metrics">' + [['Jumlah aset aktif',active.length,'assets'],['Selesai hari ini',done.length,'inspect'],['Belum diperiksa',active.length-done.length,'history'],['Bermasalah hari ini',active.filter(a=>issueToday(a.id)).length,'audit']].map(([t,n,i])=>card('<div class="metric-icon">'+icon(i)+'</div><div class="muted">'+t+'</div><div class="metric">'+n+'</div>')).join('') + '</div>' + dueAlerts(active) + card('<h2>Senarai semakan hari ini</h2>'+checklist(active)) + card('<h2>Pemeriksaan terkini</h2>'+inspectionTable(data.inspections.filter(i=>!i.reset_at).slice(0,10)));
    view.querySelector('.hero').insertAdjacentHTML('beforeend','<div class="hero-footer"><span>'+esc(new Date().toLocaleDateString('ms-MY',{weekday:'long',day:'numeric',month:'long',year:'numeric'}))+'</span>'+btn('page','inspect','Buka pemeriksaan →','hero-action')+'</div>');
  } else if (page === 'assets') {
    const form = isAdmin() ? card('<h2>Daftar aset</h2><form id="asset">' + field('Nombor siri','serial_number','text','','required') + field('Lokasi','location','text','','required') + select('Jenis','type',choices(['ABC Powder','CO2','Foam','Water'])) + field('Tarikh pengilangan','manufacturer_date','date',today(),'required') + field('Jangka hayat (tahun)','lifespan','number','10','min="1" max="100" required') + submit('Simpan aset') + '</form>') : '';
    const groups = new Map();
    const sorted = [...data.extinguishers].sort((a,b)=>String(a.location).localeCompare(String(b.location),'ms',{numeric:true}));
    for (const a of sorted) {
      const m=String(a.location).match(/^Perumahan (Pekerja|Staff) ([A-Z])\d/i);
        const staff=String(a.location).match(/^Perumahan Staff\s*-?\s*([A-Z])/i);
        const group=staff ? 'Perumahan Staff · '+staff[1].toUpperCase() :
          m ? 'Perumahan '+m[1]+' · Blok '+m[2].toUpperCase() : 'Lokasi lain';
      if (!groups.has(group)) groups.set(group,[]);
      groups.get(group).push(a);
    }
    view.innerHTML = '<h1>Aset</h1>' + [...groups].map(([group,items])=>card('<h2>'+esc(group)+'</h2>'+table(['Siri','Lokasi','Jenis','Luput','Status',''],items.map(a=>[esc(a.serial_number),esc(a.location),esc(a.type),esc(a.expiry_date || 'Belum diisi'),esc(a.status),isAdmin()?btn('editAsset',a.id,'Edit')+' '+btn('deleteAsset',a.id,'Padam','danger'):''])))).join('') + form;
  } else if (page === 'inspect') {
    view.innerHTML = '<h1>Pemeriksaan</h1>' + card('<div class="inspection-heading"><span class="inspection-kicker">BORANG SEMAKAN</span><h2>Buat pemeriksaan</h2><p class="muted">Lokasi yang selesai dikunci untuk tarikh yang sama.</p></div><form id="inspection">' +
      '<section class="inspection-section"><h3><span>1</span> Maklumat lokasi</h3><div class="inspection-location">' + inspectionSelect(today()) + field('Tarikh pemeriksaan','inspection_date','date',today(),'required') + manufacturePicker() + '</div>' + expiryPicker() + '</section>' +
      '<section class="inspection-section"><h3><span>2</span> Keadaan pemadam api</h3><div class="inspection-checks">' +
      choiceField('Tekanan','pressure_status',[['green','Normal'],['red_low','Rendah'],['red_high','Tinggi']]) +
      choiceField('Keadaan fizikal','physical_condition',[['ok','Baik'],['damaged','Rosak'],['rust_bottom','Karat bahagian bawah']]) +
      choiceField('Pin dan seal','pin_seal',[['ok','Baik'],['broken','Rosak']]) +
      choiceField('Hos dan nozel','hose_nozzle',[['ok','Baik'],['damaged','Rosak']]) +
      choiceField('Label','label_status',[['clear','Jelas'],['unclear','Tidak jelas']]) + '</div></section>' +
      '<section class="inspection-section"><h3><span>3</span> Foto dan catatan</h3><label>Catatan<textarea name="remarks" placeholder="Masukkan catatan jika perlu" rows="3"></textarea></label>' +
        '<fieldset class="photo-picker"><legend>Foto pemeriksaan</legend><p class="muted">JPEG, PNG atau WebP · maksimum 4 MB</p>'+
        '<label>Ambil foto dengan kamera<input type="file" name="camera" accept="image/*" capture="environment"></label>'+
        '<label>Pilih dari galeri<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>'+
        '<div class="photo-preview" hidden><img alt="Pratonton foto"><button type="button" class="secondary" data-action="clearPhoto">Buang pilihan</button></div></fieldset></section>' +
        '<div class="inspection-submit">' + submit('Simpan pemeriksaan') + '</div></form>');
  } else if (page === 'history') {
    view.innerHTML = '<h1>Sejarah pemeriksaan</h1>' + card(inspectionTable(data.inspections.filter(i=>!i.reset_at))) +
      (isAdmin()?card('<h2>Reset pemeriksaan</h2><p class="muted">Buka semula lokasi untuk pemeriksaan. Rekod asal kekal dalam sejarah audit.</p>'+
        '<label>Tarikh<input type="date" id="resetDate" value="'+today()+'"></label><div id="resetList">'+resetList(today())+'</div>'):'');
  } else if (page === 'reports') {
    view.innerHTML = '<h1>Laporan</h1>' + card('<h2>Laporan bulanan</h2><label>Bulan<input type="month" id="month" value="'+esc(today().slice(0,7))+'"></label><div id="reportRows"></div><label><input class="check" type="checkbox" id="includePhotos"> Sertakan foto dalam PDF</label><div class="row">'+btn('printReport','','Cetak / PDF','')+btn('excelReport','','Muat turun Excel')+btn('export','','CSV')+'</div>') +
      card('<h2>Jangka hayat aset</h2>'+table(
        isAdmin()?['Siri','Lokasi','Tahun pembuatan tong','Tarikh luput','Jangka hayat']:['Siri','Lokasi','Tarikh luput'],
        data.extinguishers.map(a=>isAdmin()?
          [esc(a.serial_number),esc(a.location),esc(assetManufactureYear(a) || 'Belum diisi'),esc(a.expiry_date || 'Belum diisi'),esc(a.lifespan ? a.lifespan+' tahun' : 'Belum diisi')]:
          [esc(a.serial_number),esc(a.location),esc(a.expiry_date || 'Belum diisi')])) );
    reportRows();
  } else if (page === 'users' && isAdmin()) {
    view.innerHTML = '<h1>Pengguna</h1>' + card(table(['Nama','ID','Peranan',''],data.users.map(u=>[esc(u.full_name),esc(u.username),esc(u.role),u.id!==profile.id && u.firebase_uid?btn('deleteUser',u.id,'Tarik akses','danger'):'']))) +
      card('<h2>Daftar pengguna</h2><p class="muted">ID digunakan untuk log masuk. Kata laluan minimum 6 aksara.</p><form id="user">' +
      field('Nama penuh','full_name','text','','required') + field('ID pengguna','username','text','','required pattern="[a-zA-Z0-9._-]+"') +
      field('Kata laluan awal','password','password','','required minlength="6" autocomplete="new-password"') +
        select('Peranan','role',[['user','Pemeriksa'],['admin','Pentadbir']]) + submit('Daftar') + '</form>') +
      (passwordResetEnabled ? card('<h2>Tetapkan semula kata laluan pemeriksa</h2><form id="resetPassword">' +
        select('Pemeriksa','target',data.users.filter(u=>u.role==='user' && u.firebase_uid).map(u=>[u.id,u.full_name+' · '+u.username])) +
        field('Kata laluan baharu pemeriksa','newPassword','password','','required minlength="6" maxlength="128" autocomplete="new-password"') +
        field('Kata laluan admin semasa','currentPassword','password','','required autocomplete="current-password"') + submit('Tetapkan semula') + '</form>') :
        card('<h2>Kata laluan pemeriksa</h2><p class="muted">Pemeriksa boleh menukar kata laluan melalui Akaun saya. Tetapan semula oleh admin belum diaktifkan.</p>'));
  } else if (page === 'account') {
    view.innerHTML = '<h1>Akaun saya</h1>' + card('<h2>Tukar kata laluan</h2><form id="ownPassword">' +
      field('Kata laluan semasa','currentPassword','password','','required autocomplete="current-password"') +
      field('Kata laluan baharu','newPassword','password','','required minlength="6" maxlength="128" autocomplete="new-password"') +
      field('Sahkan kata laluan baharu','confirmPassword','password','','required autocomplete="new-password"') + submit('Tukar kata laluan') + '</form>');
  } else if (page === 'audit' && isAdmin()) {
    view.innerHTML = '<h1>Audit</h1>' + card(table(['Tarikh','Pengguna','Tindakan','Butiran'],data.audit_logs.map(a=>[esc(a.created_at),esc(userName(a.user_id)),esc(a.action),esc(a.details)])));
  }
  if(page==='inspect') syncInspectionOptions().catch(error);
  hydrateThumbnails();
}
function checkedToday(id) {
  return dailyStatus.has(Number(id));
}
function inspectionSelect(date) {
  return '<label>Lokasi / aset<select name="extinguisher_id" required><option value="">Pilih lokasi</option>'+
    data.extinguishers.filter(a=>a.status==='Aktif').sort((a,b)=>String(a.serial_number).localeCompare(String(b.serial_number),'ms',{numeric:true}) || a.id-b.id).map(a=>'<option value="'+a.id+'" '+(date===today() && checkedToday(a.id)?'disabled':'')+'>'+
      esc(inspectionAssetName(a.id))+(date===today() && checkedToday(a.id)?' · Selesai':'')+'</option>').join('')+'</select></label>';
}
function inspectionAssetName(id) {
  const asset=data.extinguishers.find(a=>a.id===Number(id));
  return asset ? assetName(id)+' · '+asset.type : assetName(id);
}
function assetManufactureYear(asset) {
  const latest=data.inspections.filter(i=>Number(i.extinguisher_id)===asset.id && !i.reset_at && i.manufacture_year)
    .sort((a,b)=>b.id-a.id)[0];
  return latest?.manufacture_year || asset.manufacturer_date?.slice(0,4) || '';
}
async function syncInspectionOptions() {
  const form=document.querySelector('#inspection'); if(!form) return;
  const date=form.elements.inspection_date.value, selectEl=form.elements.extinguisher_id;
  if(!date) return;
  const snapshot=await getDocs(query(collection(db,'pemadam_daily_status'),where('date','==',date)));
  if(!form.isConnected || form.elements.inspection_date.value!==date) return;
  const previous=selectEl.value;
  const completed=new Set(snapshot.docs.map(d=>Number(d.data().asset_id)));
  for(const option of selectEl.options) {
    if(!option.value) continue;
    const id=Number(option.value); option.disabled=completed.has(id);
    option.textContent=inspectionAssetName(id)+(option.disabled?' · Selesai':'');
  }
  selectEl.value=completed.has(Number(previous))?'':previous;
  form.querySelector('[type=submit]').disabled=![...selectEl.options].some(o=>o.value && !o.disabled);
}
function resetList(date) {
  const rows=data.inspections.filter(i=>i.inspection_date===date && !i.reset_at);
  const pending=data.inspections.filter(i=>i.inspection_date===date && i.reset_at && i.photo_path);
  const retry=pending.map(i=>'<div class="reset-item">'+esc(assetName(i.extinguisher_id))+btn('purgePhoto',i.id,'Padam foto kekal','danger')+'</div>').join('');
  if(!rows.length) return '<p>Tiada pemeriksaan aktif untuk tarikh ini.</p>'+retry;
  return '<div class="reset-actions row">'+btn('resetSelected','','Reset dipilih','')+btn('resetAll','','Reset semua pada tarikh ini','danger')+'</div>'+
    '<div class="reset-items">'+rows.map(i=>'<div class="reset-item"><label><input type="checkbox" class="check reset-check" value="'+i.id+'"> '+
      esc(assetName(i.extinguisher_id))+' · '+esc(userName(i.user_id))+'</label>'+btn('resetOne',i.id,'Reset','secondary')+'</div>').join('')+'</div>'+retry;
}
async function resetInspections(ids) {
  if(!isAdmin()) throw new Error('Akses admin diperlukan.');
  const rows=data.inspections.filter(i=>ids.includes(i.id) && !i.reset_at);
  if(!rows.length) throw new Error('Pilih pemeriksaan dahulu.');
  if(!confirm('Reset '+rows.length+' pemeriksaan dan padam foto berkaitan secara kekal? Foto tidak boleh dipulihkan. Rekod pemeriksaan kekal untuk audit.')) return;
  for(let offset=0;offset<rows.length;offset+=100) {
  const batch=rows.slice(offset,offset+100);
  await change(async tx=>{
    const keys=[...new Set(batch.map(i=>i.inspection_date+'_'+i.extinguisher_id))];
    const statuses=await Promise.all(keys.map(k=>tx.get(ref('daily_status',k))));
    for(const i of batch) tx.update(ref('inspections',i.id),{reset_at:now(),reset_by:profile.id});
    statuses.forEach((s,n)=>{if(s.exists() && batch.some(i=>i.id===s.data().inspection_id)) tx.delete(ref('daily_status',keys[n]));});
  },'RESET_PEMERIKSAAN');
  for(const i of batch.filter(i=>i.photo_path)) {
    try { await purgeResetPhoto(i.id); }
    catch(e) { error(e); message('Reset selesai. Ada foto gagal dipadam; cuba semula di Sejarah.'); }
  }
  await load(); render();
  }
}
async function purgeResetPhoto(id) {
  if(!isAdmin()) throw new Error('Akses admin diperlukan.');
  const i=data.inspections.find(x=>x.id===Number(id));
  if(!i?.reset_at || !i.photo_path) throw new Error('Foto reset tidak dijumpai.');
  const path=i.photo_path, batch=writeBatch(db);
  const shared=data.inspections.some(x=>x.id!==i.id && !x.reset_at && x.photo_path===path);
  if(!shared) {
    if(path.startsWith('webphoto:')) {
      const [,uid,key]=path.split(':');
      if(!/^[a-zA-Z0-9_-]+$/.test(uid||'') || !/^[a-f0-9-]{36}$/.test(key||'')) throw new Error('Format foto tidak sah.');
      const partRef=p=>doc(db,'pemadam_web_photos',uid,'parts',p);
      const meta=await getDoc(partRef(key));
      const count=meta.exists()?Number(meta.data().parts):0;
      if(!Number.isInteger(count) || count<0 || count>20) throw new Error('Metadata foto tidak sah.');
      for(let n=0;n<count;n++) batch.delete(partRef(key+'_'+n));
      batch.delete(partRef(key));
    } else if(/^auth\/photo\.php\?id=[a-f0-9]{32}$/.test(path)) {
      const key=path.split('=')[1], meta=await getDoc(ref('photos',key));
      const count=meta.exists()?Number(meta.data().parts):0;
      if(!Number.isInteger(count) || count<0 || count>12) throw new Error('Metadata foto tidak sah.');
      for(let n=0;n<count;n++) batch.delete(ref('photos',key+'_'+n));
      batch.delete(ref('photos',key));
    } else if(path.startsWith('uploads/inspections/')) {
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(path.split('/').pop()));
      const key=[...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
      batch.delete(ref('legacy_photos',key));
    } else throw new Error('Format foto tidak dikenali.');
  }
  batch.update(ref('inspections',i.id),{photo_path:''});
  await batch.commit();
  thumbnailCache.delete(i.id);
}
function dueAlerts(assets) {
  const current=today();
  const boundary=monthsAhead=>{
    const d=new Date(current+'T12:00:00');
    const day=d.getDate();
    d.setDate(1); d.setMonth(d.getMonth()+monthsAhead);
    d.setDate(Math.min(day,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()));
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  };
  const limits=[boundary(3),boundary(6),boundary(9)];
  const groups=[[],[],[],[]];
  let unknown=0;
  for(const a of assets) {
    const date=a.expiry_date;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || Number.isNaN(new Date(date+'T12:00:00').getTime())) { unknown++; continue; }
    const group=date<current?0:limits.findIndex(limit=>date<=limit)+1;
    if(date<current || group>0) groups[group].push(a);
  }
  const labels=['Sudah luput','Dalam 3 bulan','Lebih 3 hingga 6 bulan','Lebih 6 hingga 9 bulan'];
  return card('<h2>Peringatan luput</h2><p class="muted">Semakan sehingga 3, 6 dan 9 bulan ke hadapan.</p>'+
    groups.map((rows,i)=>'<details class="expiry-alert-group" '+(i===0 && rows.length?'open':'')+'><summary>'+
      '<span>'+labels[i]+'</span><span class="pill '+(i===0?'issue':'pending')+'">'+rows.length+' aset</span></summary>'+
      (rows.length?table(['Lokasi / siri','Tarikh luput'],rows.sort((a,b)=>a.expiry_date.localeCompare(b.expiry_date)).map(a=>[esc(assetName(a.id)),esc(a.expiry_date)])):'<p class="muted">Tiada aset dalam tempoh ini.</p>')+'</details>').join('')+
    (unknown?'<p class="muted">'+unknown+' aset belum mempunyai tarikh luput.</p>':''));
}
function inspectionIssue(i) {
  return (i.pressure_status && i.pressure_status!=='green') ||
    (i.physical_condition && i.physical_condition!=='ok') ||
    (i.pin_seal && i.pin_seal!=='ok') || (i.hose_nozzle && i.hose_nozzle!=='ok') ||
    (i.label_status && i.label_status!=='clear');
}
function issueToday(id) {
  return dailyIssues.has(Number(id));
}
function blockName(a) {
  const s=String(a.location);
  const m=s.match(/^Perumahan Pekerja\s+([A-Z])/i) || s.match(/^Perumahan Staff\s*-?\s*([A-Z])/i);
  return m ? (s.toLowerCase().includes('pekerja')?'Pekerja ':'Staff ')+m[1].toUpperCase() : 'Lokasi lain';
}
function statusPill(id) {
  return issueToday(id)?'<span class="pill issue">Selesai · Bermasalah</span>':checkedToday(id)?'<span class="pill done">Selesai</span>':'<span class="pill pending">Belum diperiksa</span>';
}
function checklist(assets) {
  const blocks=[...new Set(assets.map(blockName))].sort(), types=[...new Set(assets.map(a=>a.type))].sort();
  const filterSelect=(cls,key,label,options)=>'<label>'+label+'<select class="'+cls+'">'+[['all','Semua'],...options.map(v=>[v,v])].map(([v,t])=>'<option value="'+esc(v)+'" '+(checklistFilter[key]===v?'selected':'')+'>'+esc(t)+'</option>').join('')+'</select></label>';
  return '<div class="checklist-widget"><div class="checklist-filters"><label>Cari lokasi<input type="search" class="check-search" placeholder="Nama lokasi atau siri" value="'+esc(checklistFilter.search)+'"></label>'+
    '<label>Status<select class="check-filter">'+[['all','Semua'],['pending','Belum diperiksa'],['done','Selesai'],['issue','Bermasalah']].map(([v,t])=>'<option value="'+v+'" '+(v===checklistFilter.status?'selected':'')+'>'+t+'</option>').join('')+'</select></label>'+
    filterSelect('check-block','block','Blok',blocks)+filterSelect('check-type','type','Jenis',types)+'</div>'+
    '<div class="checklist-results">'+checklistRows(assets)+'</div></div>';
}
function checklistRows(assets) {
  const search=checklistFilter.search.trim().toLocaleLowerCase('ms');
  assets=assets.filter(a=>(!search || [a.location,a.serial_number,a.type].some(v=>String(v).toLocaleLowerCase('ms').includes(search))) &&
    (checklistFilter.block==='all' || blockName(a)===checklistFilter.block) &&
    (checklistFilter.type==='all' || a.type===checklistFilter.type) &&
    (checklistFilter.status==='all' || (checklistFilter.status==='issue'?issueToday(a.id):
      checklistFilter.status==='done'?checkedToday(a.id) && !issueToday(a.id):!checkedToday(a.id))));
  const sorted=[...assets].sort((a,b)=>String(a.location).localeCompare(String(b.location),'ms',{numeric:true}));
  if (!sorted.length) return '<p class="muted">Tiada lokasi sepadan dengan penapis.</p>';
  return '<ol class="field-checklist">'+sorted.map((a,index)=>'<li class="field-card">'+
    '<span class="field-number" aria-hidden="true">'+(index+1)+'</span>'+
    '<div class="field-details"><div class="field-location">'+esc(a.location)+'</div>'+
    '<div class="field-type">'+esc(a.type)+' · '+esc(a.serial_number)+'</div>'+
    '<div class="field-status">'+statusPill(a.id)+'</div>'+
    '<div class="field-action">'+(checkedToday(a.id)?'<span class="field-complete">✓ Semakan direkod</span>':btn('startInspect',a.id,'Buat pemeriksaan →',''))+'</div></div>'+
    '<div class="field-photo">'+thumbnail(a)+'</div></li>').join('')+'</ol>';
}
function thumbnail(asset) {
  const inspection=data.inspections.find(i=>Number(i.extinguisher_id)===asset.id && i.inspection_date===today() && !i.reset_at && i.photo_path);
  if(!inspection) return '<span class="thumb-empty" aria-label="Tiada pratonton foto">Foto</span>';
  return '<button type="button" class="photo-thumb" data-action="photo" data-id="'+inspection.id+'" aria-label="Lihat foto pemeriksaan">'+
    '<img alt="Foto pemeriksaan" data-thumb-id="'+inspection.id+'" hidden><span>Foto</span></button>';
}
function hydrateThumbnails() {
  const images=document.querySelectorAll('img[data-thumb-id]');
  if(!images.length) return;
  const loadThumb=async image=>{
    const id=Number(image.dataset.thumbId), inspection=data.inspections?.find(i=>i.id===id);
    if(!inspection?.photo_path) return;
    try {
      if(!thumbnailCache.has(id)) thumbnailCache.set(id,(async()=>{
        const source=await photoData(inspection.photo_path), img=new Image(); img.src=source; await img.decode();
        const canvas=document.createElement('canvas'), scale=Math.min(1,160/Math.max(img.width,img.height));
        canvas.width=Math.max(1,Math.round(img.width*scale)); canvas.height=Math.max(1,Math.round(img.height*scale));
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
        return canvas.toDataURL('image/jpeg',0.8);
      })());
      image.src=await thumbnailCache.get(id); image.hidden=false;
      image.nextElementSibling.hidden=true;
    } catch { thumbnailCache.delete(id); }
  };
  if(!('IntersectionObserver' in window)) { images.forEach(loadThumb); return; }
  if(!thumbnailObserver) thumbnailObserver=new IntersectionObserver(entries=>{
    for(const entry of entries) if(entry.isIntersecting) {
      thumbnailObserver.unobserve(entry.target); loadThumb(entry.target.querySelector('img'));
    }
  },{rootMargin:'100px'});
  images.forEach(image=>thumbnailObserver.observe(image.parentElement));
}
function refreshChecklist() {
  document.querySelectorAll('.checklist-results').forEach(el=>{
    el.innerHTML=checklistRows(data.extinguishers.filter(a=>a.status==='Aktif'));
  });
  hydrateThumbnails();
}
function inspectionTable(rows) {
    const condition={ok:'Baik',damaged:'Rosak',rust_bottom:'Karat bahagian bawah'};
    return table(['Tarikh','Aset','Pemeriksa','Tahun pembuatan','Tekanan','Keadaan','Rekod','Foto'],rows.filter(i=>!i.reset_at).map(i=>[esc(i.inspection_date),esc(assetName(i.extinguisher_id)),esc(userName(i.user_id)),esc(i.manufacture_year || '—'),esc(i.pressure_status),esc(condition[i.physical_condition] || i.physical_condition),'Disimpan',i.photo_path?btn('photo',i.id,'Lihat'):'—']));
}
function reportRows() {
  const month = document.querySelector('#month')?.value;
  const target = document.querySelector('#reportRows');
  if (target) target.innerHTML = inspectionTable(monthInspections());
}
async function change(action, tables) {
  await runTransaction(db, async tx => {
    const state = await tx.get(meta());
    if (!state.exists()) throw new Error('Metadata Firebase belum disediakan.');
    const m = {...state.data()};
    const next = table => { const key = table + '_seq'; m[key] = Number(m[key] || 0) + 1; return m[key]; };
    await action(tx, next);
    const id = next('audit_logs');
    tx.set(ref('audit_logs',id), {id,user_id:profile.id,action:tables,details:'',ip_address:'',created_at:now()});
    delete m.revision;
    tx.set(meta(), {...m,revision:crypto.randomUUID()}, {merge:true});
  });
  await load(); render(); message('Rekod berjaya disimpan.');
}
async function uploadPhoto(file) {
  if (!file || !file.size) return '';
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 4*1024*1024) {
    const url=URL.createObjectURL(file);
    try {
      const image=new Image(); image.src=url; await image.decode();
      const scale=Math.min(1,1920/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext('2d'); ctx.fillStyle='#fff'; ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      let blob;
      for(const quality of [0.88,0.72,0.55,0.4]) {
        blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
        if(blob && blob.size<=4*1024*1024) break;
      }
      if(!blob || blob.size>4*1024*1024) throw new Error('Saiz foto terlalu besar.');
      file=new File([blob],'inspection.jpg',{type:'image/jpeg'});
    } catch { throw new Error('Foto tidak dapat diproses. Pilih foto JPEG, PNG atau WebP.'); }
    finally { URL.revokeObjectURL(url); }
  }
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 4*1024*1024) throw new Error('Foto mesti JPEG, PNG atau WebP dan tidak melebihi 4 MB.');
  const encoded = await new Promise((resolve,reject) => { const r = new FileReader(); r.onload=()=>resolve(String(r.result).split(',')[1]); r.onerror=reject; r.readAsDataURL(file); });
  const uid = auth.currentUser.uid, id = crypto.randomUUID(), batch = writeBatch(db);
  const chunks = encoded.match(/.{1,450000}/g) || [];
  const photoRef = part => doc(db,'pemadam_web_photos',uid,'parts',part);
  chunks.forEach((part,i)=>batch.set(photoRef(id+'_'+i),{data:part}));
  batch.set(photoRef(id),{mime:file.type,parts:chunks.length});
  await batch.commit();
  return 'webphoto:' + uid + ':' + id;
}
async function photoData(path) {
  let mime, encoded = '';
  if (path.startsWith('webphoto:')) {
    const [,uid,id] = path.split(':');
    const photoRef = part => doc(db,'pemadam_web_photos',uid,'parts',part);
    const info = (await getDoc(photoRef(id))).data();
    if (!info || info.parts > 20) throw new Error('Foto tidak tersedia.');
    mime = info.mime;
    for (let i=0;i<info.parts;i++) encoded += (await getDoc(photoRef(id+'_'+i))).data().data;
  } else if (/^auth\/photo\.php\?id=[a-f0-9]{32}$/.test(path)) {
    const id = path.split('=')[1], info = (await getDoc(ref('photos',id))).data();
    if (!info || info.parts > 12) throw new Error('Foto tidak tersedia.');
    mime = info.mime;
    for (let i=0;i<info.parts;i++) encoded += (await getDoc(ref('photos',id+'_'+i))).data().data;
  } else if (path.startsWith('uploads/inspections/')) {
    if (!isAdmin()) throw new Error('Foto lama hanya boleh dilihat oleh pentadbir.');
    const filename = path.split('/').pop();
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(filename));
    const hex = [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,'0')).join('');
    const info = (await getDoc(ref('legacy_photos',hex))).data();
    if (!info) throw new Error('Foto lama tidak dijumpai.');
    mime = info.mime; encoded = info.data;
  } else throw new Error('Format foto tidak dikenali.');
  if (!['image/jpeg','image/png','image/webp'].includes(mime)) throw new Error('Jenis foto tidak disokong.');
  return 'data:'+mime+';base64,'+encoded;
}
async function showPhoto(path) {
  const source=await photoData(path);
  const dialog = document.createElement('dialog');
  const image = document.createElement('img'); image.className='preview'; image.src=source;
  const close = document.createElement('button'); close.textContent='Tutup'; close.onclick=()=>dialog.close();
  dialog.append(image,document.createElement('br'),close); document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove()); dialog.showModal();
}
function addYears(date, years) { return String(Number(date.slice(0,4))+years) + date.slice(4); }
function formData(form) { return Object.fromEntries(new FormData(form).entries()); }
async function handleForm(form) {
  const f = formData(form);
  if (form.id === 'ownPassword' || form.id === 'resetPassword') {
    const user=auth.currentUser;
    if (!user?.email) throw new Error('Sila log masuk semula.');
    if (form.id==='ownPassword' && f.newPassword!==f.confirmPassword) throw new Error('Pengesahan kata laluan tidak sepadan.');
    if (form.id==='resetPassword' && !isAdmin()) throw new Error('Akses admin diperlukan.');
    await reauthenticateWithCredential(user,EmailAuthProvider.credential(user.email,f.currentPassword));
    if (form.id==='ownPassword') {
      await updatePassword(user,f.newPassword);
    } else {
      const target=data.users.find(u=>u.id===Number(f.target) && u.role==='user' && u.firebase_uid);
      if (!target) throw new Error('Pilih pemeriksa yang sah.');
      await httpsCallable(getFunctions(firebase,'asia-southeast1'),'resetInspectorPassword')({uid:target.firebase_uid,password:f.newPassword});
    }
    form.reset();
    message('Kata laluan berjaya ditukar.');
    return;
  }
  if (form.id === 'login') {
    let login = f.username.trim().toLowerCase();
    if (!login.includes('@')) login += '@' + firebaseConfig.projectId + '.example.com';
    await signInWithEmailAndPassword(auth,login,f.password); return;
  }
  if (form.id === 'asset') {
    if (data.extinguishers.some(a=>a.serial_number.toLowerCase()===f.serial_number.trim().toLowerCase())) throw new Error('Nombor siri telah digunakan.');
    await change(async (tx,next)=>{
      const id = next('extinguishers'), years = Number(f.lifespan);
      tx.set(ref('extinguishers',id),{id,serial_number:f.serial_number.trim(),location:f.location,type:f.type,manufacturer_date:f.manufacturer_date,lifespan:years,expiry_date:addYears(f.manufacturer_date,years),status:'Aktif',created_at:now()});
    },'TAMBAH_ASET');
  } else if (form.id === 'editAsset') {
    await change(async (tx)=>{
      const years = Number(f.lifespan);
      tx.update(ref('extinguishers',f.id),{location:f.location,type:f.type,manufacturer_date:f.manufacturer_date,lifespan:years,expiry_date:addYears(f.manufacturer_date,years),status:f.status});
    },'KEMAS_KINI_ASET');
  } else if (form.id === 'inspection') {
    const asset = data.extinguishers.find(a=>a.id===Number(f.extinguisher_id));
    if (!asset || asset.status !== 'Aktif') throw new Error('Pilih aset aktif.');
    const manufactureYear=Number(f.manufacture_year);
    if(!Number.isInteger(manufactureYear) || manufactureYear<1900 || manufactureYear>new Date().getFullYear()) throw new Error('Tahun pembuatan tidak sah.');
    const expiry=[f.expiry_year,f.expiry_month,f.expiry_day].join('-');
    const parsed=new Date(expiry+'T12:00:00');
    if(!f.expiry_year || !f.expiry_month || !f.expiry_day || Number.isNaN(parsed.getTime()) ||
      parsed.getFullYear()!==Number(f.expiry_year) || parsed.getMonth()+1!==Number(f.expiry_month) || parsed.getDate()!==Number(f.expiry_day)) throw new Error('Tarikh luput tidak sah.');
    const statusRef=ref('daily_status',f.inspection_date+'_'+asset.id);
    if((await getDoc(statusRef)).exists()) throw new Error('Lokasi ini sudah selesai pada tarikh tersebut.');
    const photo = await uploadPhoto(f.camera?.size ? f.camera : f.photo);
    await change(async (tx,next)=>{
      if((await tx.get(statusRef)).exists()) throw new Error('Lokasi ini sudah selesai pada tarikh tersebut.');
      const id=next('inspections');
        if(expiry!==asset.expiry_date) tx.update(ref('extinguishers',asset.id),{expiry_date:expiry});
        tx.set(ref('inspections',id),{id,extinguisher_id:asset.id,user_id:profile.id,inspection_date:f.inspection_date,manufacture_year:manufactureYear,expiry_date:expiry,pressure_status:f.pressure_status,physical_condition:f.physical_condition,pin_seal:f.pin_seal,hose_nozzle:f.hose_nozzle,label_status:f.label_status,remarks:f.remarks,photo_path:photo,photo_uploaded_at:photo?now():'',created_at:now()});
        tx.set(statusRef,{date:f.inspection_date,asset_id:asset.id,inspection_id:id,issue:Boolean(inspectionIssue(f))});
    },'REKOD_PEMERIKSAAN');
  } else if (form.id === 'user') {
    const username = f.username.trim().toLowerCase();
    if (data.users.some(u=>u.username.toLowerCase()===username)) throw new Error('ID telah digunakan.');
    const secondary = initializeApp(firebaseConfig,'provision-'+crypto.randomUUID());
    let uid;
    try {
      const result = await createUserWithEmailAndPassword(getAuth(secondary),username+'@'+firebaseConfig.projectId+'.example.com',f.password);
      uid = result.user.uid;
      await signOut(getAuth(secondary));
    } finally { await deleteApp(secondary); }
    try {
      await change(async (tx,next)=>{
        const id=next('users');
        tx.set(ref('users',id),{id,username,full_name:f.full_name,role:f.role,firebase_uid:uid,firebase_email:username+'@'+firebaseConfig.projectId+'.example.com',created_at:now()});
        tx.set(ref('access',uid),{id,username,role:f.role});
      },'TAMBAH_PENGGUNA');
    } catch (e) { throw new Error('Akaun Firebase Auth dicipta tetapi akses belum dipautkan. Hubungi pentadbir sistem. '+e.message); }
  }
}
function editAsset(id) {
  const a=data.extinguishers.find(x=>x.id===Number(id)); if (!a) return;
  const view=document.querySelector('#view');
  view.innerHTML='<h1>Edit aset</h1>'+card('<form id="editAsset"><input type="hidden" name="id" value="'+a.id+'">' +
    field('Lokasi','location','text',a.location,'required') + field('Jenis','type','text',a.type,'required') +
    field('Tarikh pengilangan','manufacturer_date','date',a.manufacturer_date,'required') + field('Jangka hayat','lifespan','number',a.lifespan||10,'min="1" max="100" required') +
    select('Status','status',choices([a.status,...['Aktif','Sedang Diselenggara','Rosak / Lupus'].filter(s=>s!==a.status)])) + submit('Simpan') + '</form>');
}
function exportReport() {
  const month=document.querySelector('#month').value;
  const rows=[['Tarikh','Siri / lokasi','Pemeriksa','Tahun pembuatan','Tarikh luput','Tekanan','Keadaan','Catatan'],...monthInspections().map(i=>[i.inspection_date,assetName(i.extinguisher_id),userName(i.user_id),i.manufacture_year,i.expiry_date,i.pressure_status,i.physical_condition,i.remarks])];
  const csv=rows.map(row=>row.map(v=>{let s=String(v??''); if (/^[=+@\-\t\r]/.test(s)) s="'"+s; return '"'+s.replace(/"/g,'""')+'"';}).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a'); a.href=url; a.download='laporan-'+month+'.csv'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function monthInspections() {
  const month=document.querySelector('#month')?.value;
  return data.inspections.filter(i=>!i.reset_at && String(i.inspection_date).startsWith(month || ''));
}
function excelReport() {
  const month=document.querySelector('#month').value;
  const rows=[['Tarikh','Lokasi / siri','Pemeriksa','Tahun pembuatan','Tarikh luput','Tekanan','Keadaan fizikal','Pin','Hos','Label','Catatan'],
    ...monthInspections().map(i=>[i.inspection_date,assetName(i.extinguisher_id),userName(i.user_id),i.manufacture_year,i.expiry_date,i.pressure_status,i.physical_condition,i.pin_seal,i.hose_nozzle,i.label_status,i.remarks])];
  const xml='<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>'+
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Laporan"><Table>'+
    rows.map(row=>'<Row>'+row.map(v=>'<Cell><Data ss:Type="String">'+esc(String(v??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,''))+'</Data></Cell>').join('')+'</Row>').join('')+
    '</Table></Worksheet></Workbook>';
  const url=URL.createObjectURL(new Blob([xml],{type:'application/vnd.ms-excel;charset=utf-8'}));
  const a=document.createElement('a'); a.href=url; a.download='laporan-'+month+'.xls'; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function printReport() {
  const month=document.querySelector('#month').value, photos=document.querySelector('#includePhotos').checked;
  document.querySelector('#print-report')?.remove();
  const report=document.createElement('section'); report.id='print-report';
  const assets=[...data.extinguishers].sort((a,b)=>String(a.location).localeCompare(String(b.location),'ms',{numeric:true}));
  report.innerHTML='<h1>Laporan pemeriksaan · '+esc(month)+'</h1>'+
    '<section class="print-lifespan"><h2>Jangka hayat aset</h2><table><thead><tr>'+
    ['Lokasi','Tahun pembuatan tong','Tarikh luput','Jangka hayat'].map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+
    '</tr></thead><tbody>'+assets.map(a=>'<tr>'+
      [a.location,assetManufactureYear(a) || 'Belum diisi',a.expiry_date || 'Belum diisi',a.lifespan ? a.lifespan+' tahun' : 'Belum diisi']
        .map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+
    '</tbody></table></section><h2>Rekod pemeriksaan</h2>';
  for(const i of monthInspections()) {
    const item=document.createElement('article');
    item.innerHTML='<h2>'+esc(assetName(i.extinguisher_id))+'</h2><p>'+esc(i.inspection_date)+' · '+esc(userName(i.user_id))+'</p>'+
      '<p>Tahun pembuatan: '+esc(i.manufacture_year || '—')+' · Tarikh luput: '+esc(i.expiry_date || '—')+'</p>'+
      '<p>Tekanan: '+esc(i.pressure_status)+' · Fizikal: '+esc(i.physical_condition)+' · Pin: '+esc(i.pin_seal)+' · Hos: '+esc(i.hose_nozzle)+' · Label: '+esc(i.label_status)+'</p><p>'+esc(i.remarks)+'</p>';
    if(photos && i.photo_path) {
      try {
        const image=document.createElement('img'); image.src=await photoData(i.photo_path);
        await image.decode(); item.append(image);
      } catch { const note=document.createElement('p'); note.textContent='Foto tidak tersedia untuk akses ini.'; item.append(note); }
    }
    report.append(item);
  }
  document.body.append(report);
  window.addEventListener('afterprint',()=>report.remove(),{once:true});
  window.print();
}
document.addEventListener('submit',async e=>{
  if (!(e.target instanceof HTMLFormElement)) return;
  e.preventDefault(); const button=e.target.querySelector('[type=submit]'); if (button) button.disabled=true;
  try { await handleForm(e.target); } catch(err) { error(err); } finally { if(button) button.disabled=false; }
});
document.addEventListener('input',e=>{
  if(e.target.matches('.check-search')) {
    checklistFilter.search=e.target.value;
    document.querySelectorAll('.check-search').forEach(el=>{if(el!==e.target) el.value=checklistFilter.search;});
    refreshChecklist();
  }
});
document.addEventListener('change',e=>{
  if(e.target.name==='inspection_date') syncInspectionOptions().catch(error);
  if(e.target.name==='extinguisher_id') {
    const form=e.target.closest('#inspection');
    if(form) {
      const asset=data.extinguishers.find(a=>a.id===Number(e.target.value));
      fillExpiry(form,asset?.expiry_date);
      fillManufacture(form,asset);
    }
  }
  if(['expiry_day','expiry_month','expiry_year'].includes(e.target.name)) updateExpiryDays(e.target.form);
  if(e.target.id==='resetDate') document.querySelector('#resetList').innerHTML=resetList(e.target.value);
  if(e.target.matches('.photo-picker input[type=file]')) {
    const picker=e.target.closest('.photo-picker'), file=e.target.files[0];
    if(file) {
      picker.querySelectorAll('input[type=file]').forEach(el=>{if(el!==e.target) el.value='';});
      const preview=picker.querySelector('.photo-preview'), image=preview.querySelector('img');
      if(image.dataset.url) URL.revokeObjectURL(image.dataset.url);
      image.dataset.url=URL.createObjectURL(file); image.src=image.dataset.url; preview.hidden=false;
    }
  }
  if(e.target.id==='month') reportRows();
  if(e.target.matches('.check-filter')) {
    checklistFilter.status=e.target.value;
    document.querySelectorAll('.check-filter').forEach(el=>el.value=checklistFilter.status);
    refreshChecklist();
  }
  for(const [selector,key] of [['.check-block','block'],['.check-type','type']]) {
    if(e.target.matches(selector)) {
      checklistFilter[key]=e.target.value;
      document.querySelectorAll(selector).forEach(el=>el.value=checklistFilter[key]);
      refreshChecklist();
    }
  }
});
document.addEventListener('click',e=>{
  const menu=document.querySelector('.dropdown-nav details');
  if(menu?.open && !menu.contains(e.target)) menu.open=false;
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape') {
    const menu=document.querySelector('.dropdown-nav details[open]');
    if(menu) { menu.open=false; menu.querySelector('summary').focus(); }
  }
});
document.addEventListener('click',async e=>{
  const toggle=e.target.closest('.toggle-password');
  if(toggle) {
    const input=toggle.parentElement.querySelector('input');
    const visible=input.type==='password';
    input.type=visible?'text':'password';
    toggle.setAttribute('aria-pressed',String(visible));
    toggle.setAttribute('aria-label',visible?'Sembunyikan kata laluan':'Papar kata laluan');
    return;
  }
  const b=e.target.closest('[data-action]'); if(!b) return;
  const {action,id}=b.dataset;
  try {
    if(action==='page') { page=id; render(); }
    else if(action==='startInspect') {
      if(checkedToday(id)) { message('Lokasi ini sudah selesai.'); return; }
      page='inspect'; render();
      const form=document.querySelector('#inspection');
      form.elements.extinguisher_id.value=id;
      form.scrollIntoView({behavior:'smooth',block:'start'});
    }
    else if(action==='resetOne') await resetInspections([Number(id)]);
    else if(action==='purgePhoto' && confirm('Padam foto ini secara kekal? Foto tidak boleh dipulihkan.')) {
      await purgeResetPhoto(Number(id)); await load(); render(); message('Foto dipadam secara kekal.');
    }
    else if(action==='resetSelected') await resetInspections([...document.querySelectorAll('.reset-check:checked')].map(el=>Number(el.value)));
    else if(action==='resetAll') {
      const date=document.querySelector('#resetDate').value;
      await resetInspections(data.inspections.filter(i=>i.inspection_date===date && !i.reset_at).map(i=>i.id));
    }
    else if(action==='clearPhoto') {
      const picker=b.closest('.photo-picker'), image=picker.querySelector('img');
      picker.querySelectorAll('input[type=file]').forEach(el=>el.value='');
      if(image.dataset.url) URL.revokeObjectURL(image.dataset.url);
      image.removeAttribute('src'); delete image.dataset.url; picker.querySelector('.photo-preview').hidden=true;
    }
    else if(action==='logout') await signOut(auth);
    else if(action==='editAsset') editAsset(id);
    else if(action==='photo') await showPhoto(data.inspections.find(i=>i.id===Number(id)).photo_path);
    else if(action==='export') exportReport();
    else if(action==='excelReport') excelReport();
    else if(action==='printReport') await printReport();
    else if(action==='deleteAsset' && confirm('Padam aset ini?')) await change(async tx=>tx.delete(ref('extinguishers',id)),'HAPUS_ASET');
    else if(action==='deleteUser' && confirm('Tarik akses pengguna ini? Sejarah akan dikekalkan.')) {
      const u=data.users.find(x=>x.id===Number(id));
      if (!u || u.id===profile.id) throw new Error('Pengguna tidak sah.');
      await change(async tx=>{tx.delete(ref('access',u.firebase_uid)); tx.update(ref('users',id),{firebase_uid:''});},'TARIK_AKSES');
    }
  } catch(err) { error(err); }
});
onAuthStateChanged(auth,async user=>{
  if(stopStatus) stopStatus();
  thumbnailCache.clear();
  profile=null; data={}; dailyStatus=new Set(); dailyIssues=new Set(); page='dashboard';
  if (!user) return loginView();
  try {
    const access=await getDoc(ref('access',user.uid));
    if(!access.exists()) throw new Error('Akaun belum diberi akses.');
    profile=access.data();
    if (!['admin','user'].includes(profile.role)) throw new Error('Peranan tidak sah.');
    await load(); render();
    stopStatus=onSnapshot(query(collection(db,'pemadam_daily_status'),where('date','==',today())),snapshot=>{
      dailyStatus=new Set(snapshot.docs.map(d=>Number(d.data().asset_id)));
      dailyIssues=new Set(snapshot.docs.filter(d=>d.data().issue===true).map(d=>Number(d.data().asset_id)));
      if(page==='dashboard') render();
      else if(page==='inspect') {
        syncInspectionOptions().catch(error);
      }
    },error);
  } catch(e) { profile=null; await signOut(auth); error(e); }
});

