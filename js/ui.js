// ══════════════════════════════════════════════════════
//  STATE — Biến toàn cục dùng chung
// ══════════════════════════════════════════════════════
var D = null;           // cache dữ liệu hiện tại
var splitMode = 'even';
var _searchPC='', _searchNQ='', _searchCQ='', _searchTT='', _searchXOA='';
var _dbAnimated = false;
var _sbAnimated = false;
var _bootPending = true;  // true cho tới khi màn khởi động (loader → sơn → menu) chạy xong phần hiện nội dung
var currentPayerID = '';
var currentUploadNvID = '';
var currentQRNvID = '';
var ttPending = { traID:'', nhanID:'', soTien:0 };

// ══════════════════════════════════════════════════════
//  RENDER HELPERS
// ══════════════════════════════════════════════════════
const BG_COLORS = ['#2d6a4f','#1e3a5f','#6b2d0e','#3d2b6b','#7a4100','#1a4a3a','#4a1942','#0d3d56'];
function bgForId(id){ let n=0; for(const c of (id||'')) n+=c.charCodeAt(0); return BG_COLORS[n%BG_COLORS.length]; }
function initial(name){ return (name||'?').trim().split(' ').pop().charAt(0).toUpperCase(); }
function fVND(n){ return new Intl.NumberFormat('vi-VN').format(n||0)+' ₫'; }

function avatarHtml(nv, size, withUpload) {
  const s=size||42, fid=nv.avatarFileID||'';
  const inner = fid
    ? `<img src="${fid}" alt="" style="width:100%;height:100%;object-fit:cover" onerror="this.style.display='none';this.nextSibling.style.display='flex'">
       <span style="display:none;width:100%;height:100%;align-items:center;justify-content:center;font-weight:800;font-size:${s*.36}px;font-family:JetBrains Mono,monospace;color:#f0d080">${initial(nv.hoTen)}</span>`
    : `<span style="font-weight:800;font-size:${s*.36}px;font-family:JetBrains Mono,monospace;color:#f0d080">${initial(nv.hoTen)}</span>`;
  const avDiv = `<div style="width:${s}px;height:${s}px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:${bgForId(nv.id)};flex-shrink:0">${inner}</div>`;
  if (!withUpload) return avDiv;
  return `<div class="emp-av-wrap" id="avwrap-${nv.id}">${avDiv}<div class="avt-upload-btn" title="Đổi ảnh" onclick="triggerAvatarUpload('${nv.id}')"><i class="ri-camera-line"></i></div></div>`;
}

function stc(color,icon,label,value){ return `<div class="stat-card ${color}"><div class="sc-icon">${icon}</div><div class="sc-label">${label}</div><div class="sc-value">${value}</div></div>`; }
function stcCustom(color,icon,label,inner){ return `<div class="stat-card ${color}"><div class="sc-icon">${icon}</div><div class="sc-label">${label}</div>${inner}</div>`; }

// ══════════════════════════════════════════════════════
//  RENDER ALL
// ══════════════════════════════════════════════════════
function renderAll(d) { renderDashboard(d); renderNV(d); renderPC(d); renderQuy(d); renderTT(d); renderLichSuXoa(d); fillDrops(d); renderNotif(d); }

function renderDashboard(d) {
  // Người đã nghỉ chỉ hiện khi còn số dư chưa cân bằng — hết nợ thì ẩn khỏi tổng quan
  const sl = d.soDuList.filter(n=>dangLam(n)||n.soDu!==0);
  const soDangLam = d.soDuList.filter(dangLam).length;
  const nvMap = {}; d.soDuList.forEach(n=>nvMap[n.id]=n);
  document.getElementById('db-sub').textContent = `${soDangLam} nhân viên · ${d.phieuChi.length} phiếu chi`;
  const neg = sl.filter(n=>n.soDu<0).length;
  const tongCT = d.phieuChi.reduce((s,pc)=>s+pc.soTienTong,0);
  const ungMap = {}; d.phieuChi.forEach(pc=>{ ungMap[pc.nguoiUngID]=(ungMap[pc.nguoiUngID]||0)+pc.soTienTong; });
  let topUng=null, topAmt=0; Object.keys(ungMap).forEach(id=>{ if(ungMap[id]>topAmt){topAmt=ungMap[id];topUng=id;} });
  const topTen = topUng ? (nvMap[topUng]?.hoTen||topUng) : '—';

  // Chi tiêu 6 tháng gần nhất (tính theo ngày lập phiếu) → biểu đồ cột nhỏ
  const now = new Date(), months = [];
  for (let k=5; k>=0; k--){ const m=new Date(now.getFullYear(), now.getMonth()-k, 1); months.push({y:m.getFullYear(), m:m.getMonth(), sum:0, cnt:0}); }
  d.phieuChi.forEach(pc=>{ const dt=_pcDate(pc.ngayTao); if(!dt) return;
    const b=months.find(x=>x.y===dt.getFullYear() && x.m===dt.getMonth()); if(b){ b.sum+=(+pc.soTienTong||0); b.cnt++; } });
  const cur = months[5], maxM = Math.max(1, ...months.map(x=>x.sum));
  const bars = months.map((x,i)=>`<div class="hs-bar${i===5?' now':''}" style="--i:${i}" data-sum="${x.sum}" data-lbl="T${x.m+1}" aria-label="Tháng ${x.m+1}/${x.y}: ${fVND(x.sum)}, ${x.cnt} phiếu"><i style="height:${Math.max(3, Math.round(x.sum/maxM*100))}%"><b class="hs-tip">${fVND(x.sum)}<small>${x.cnt} phiếu · ${x.m+1}/${x.y}</small></b></i><span>T${x.m+1}</span></div>`).join('');
  const tongNo = sl.filter(n=>n.soDu<0).reduce((s,n)=>s-n.soDu,0);
  const topNV = topUng ? (nvMap[topUng]||{id:topUng,hoTen:topTen}) : null;

  document.getElementById('db-stats').innerHTML = `
    <div class="hs">
      <div class="hs-top"><span class="hs-label">Tổng chi tiêu</span><span class="hs-month" data-v="${cur.sum}" data-lbl="T${cur.m+1}"><span class="hs-m-l">T${cur.m+1}</span> · <b>${fVND(cur.sum)}</b></span></div>
      <div class="hs-num">
        <div class="sc-value">${fVND(tongCT)}</div>
        <div class="hs-cap"><b>${d.phieuChi.length}</b> phiếu chi · tháng này <b>${cur.cnt}</b> phiếu</div>
      </div>
      <div class="hs-bars" aria-label="Chi tiêu 6 tháng gần nhất">${bars}</div>
    </div>
    <div class="hl">
      <div class="hl-row">
        <span class="hl-ic"><i class="ri-group-line"></i></span>
        <div class="hl-main"><div class="hl-label">Nhân viên</div><div class="hl-sub">đang làm việc</div></div>
        <div class="hl-val"><span class="sc-value">${soDangLam}</span><small>người</small></div>
      </div>
      <div class="hl-row">
        <span class="hl-ic"><i class="ri-scales-3-line"></i></span>
        <div class="hl-main"><div class="hl-label">Đang nợ</div>${neg
          ? `<div class="hl-sub bad">Tổng nợ ${fVND(tongNo)}</div>`
          : `<div class="hl-sub ok"><i class="ri-check-line"></i> Tất cả đã cân bằng</div>`}</div>
        <div class="hl-val${neg?' debt':''}"><span class="sc-value">${neg}</span><small>người</small></div>
      </div>
      <div class="hl-row">
        ${topNV ? avatarHtml(topNV,34) : '<span class="hl-ic"><i class="ri-trophy-line"></i></span>'}
        <div class="hl-main"><div class="hl-label">Ứng nhiều nhất</div><div class="hl-sub">${topTen}</div></div>
        <div class="hl-val amt">${fVND(topAmt)}</div>
      </div>
    </div>`;

  const sorted = sl.slice().sort((a,b) => {
    if (a.soDu>=0 && b.soDu>=0) return b.soDu-a.soDu;
    if (a.soDu>=0 && b.soDu<0) return -1;
    if (a.soDu<0 && b.soDu>=0) return 1;
    return b.soDu-a.soDu;
  });
  document.getElementById('db-balances').innerHTML = sorted.length
    ? sorted.map((nv,idx)=>{
        const c=nv.soDu>0?'pos':nv.soDu<0?'neg':'zer';
        const t=nv.soDu>0?'<i class="ri-arrow-up-line"></i> Dư nợ cho vay':nv.soDu<0?'<i class="ri-arrow-down-line"></i> Đang nợ':'<i class="ri-refresh-line"></i> Cân bằng';
        const rc = idx===0?'r1':idx===1?'r2':idx===2?'r3':'rn';
        const badge = `<div class="bal-rank ${rc}">#${idx+1}</div>`;
        const off=dangLam(nv)?'':'<span class="bi-off"><i class="ri-logout-box-r-line"></i> Đã nghỉ</span>';
        return `<div class="bal-item ${c}${idx===0?' neon-top':''}">${badge}${avatarHtml(nv,42)}<div><div class="bi-name">${nv.hoTen}${off}</div><div class="bi-amount">${fVND(nv.soDu)}</div><div class="bi-tag">${t}</div></div></div>`;
      }).join('')
    : '<div class="empty"><span><i class="ri-user-line"></i></span>Chưa có nhân viên.</div>';

  renderMe(d);
  renderSug('db-suggestions', d.goiYThanhToan, false, nvMap);
  document.getElementById('db-sug-ct').textContent = d.goiYThanhToan.length>0 ? d.goiYThanhToan.length+' giao dịch' : '';
  document.getElementById('db-recent').innerHTML = d.phieuChi.slice(0,8).map(pc=>
    `<tr><td><span class="badge bd-gold">${pc.id}</span></td><td style="font-weight:600">${pc.moTa}</td><td>${nvMap[pc.nguoiUngID]?.hoTen||pc.nguoiUngID}</td><td class="c-neu">${fVND(pc.soTienTong)}</td><td class="c-mut">${pc.ngayTao}</td></tr>`
  ).join('') || '<tr><td colspan="5"><div class="empty"><span><i class="ri-file-list-3-line"></i></span>Chưa có phiếu chi.</div></td></tr>';
  // Lúc khởi động (_bootPending) hiệu ứng vào trang do _flyInPage() đảm nhiệm
  if (!_dbAnimated && !_bootPending) requestAnimationFrame(()=>_animateDashboard());
}

function _countUp(el, delay){
  if(el.children.length) return;
  const original=el.textContent.trim();
  if(!/\d/.test(original)) return;
  const isCurrency=original.includes('₫');
  const neg=original.startsWith('-');
  const raw=parseInt(original.replace(/[^\d]/g,''))*(neg?-1:1);
  if(!raw) return;
  const suffix=original.replace(/^-?[\d.,\s₫]+/,'');
  const duration=900;
  let done=false;
  // Chốt an toàn: rAF bị tạm dừng (tab ẩn…) thì vẫn trả về số thật, không kẹt ở giá trị dở dang
  setTimeout(()=>{ done=true; el.textContent=original; }, delay+duration+300);
  setTimeout(()=>{
    const t0=performance.now();
    function tick(now){
      if(done) return;
      const p=Math.max(0,Math.min((now-t0)/duration,1));   // rAF có thể trả `now` < t0 → chặn âm
      const ease=1-Math.pow(1-p,4);
      const cur=Math.round(raw*ease);
      el.textContent=isCurrency?fVND(cur):(neg&&cur>0?'-':'')+Math.abs(cur)+suffix;
      if(p<1) requestAnimationFrame(tick);
      else el.textContent=original;
    }
    requestAnimationFrame(tick);
  },delay);
}

// Hover cột biểu đồ → nhãn tháng trên chip đổi + số tiền chạy mượt sang giá trị tháng đó; rời biểu đồ → về tháng hiện tại
let _hsRaf=0, _hsBar=null;
function _hsTween(label, to){
  const chip=document.querySelector('#db-stats .hs-month'); if(!chip) return;
  const lb=chip.querySelector('.hs-m-l'), vb=chip.querySelector('b'); if(!lb||!vb) return;
  if (lb.textContent!==label){ lb.textContent=label; lb.classList.remove('flip'); void lb.offsetWidth; lb.classList.add('flip'); }
  const from=+(chip.dataset.cur ?? chip.dataset.v ?? 0); chip.dataset.cur=to;
  cancelAnimationFrame(_hsRaf);
  const t0=performance.now(), dur=380;
  const step=now=>{ const p=Math.max(0,Math.min((now-t0)/dur,1)), e=1-Math.pow(1-p,3);
    vb.textContent=fVND(Math.round(from+(to-from)*e)); if(p<1) _hsRaf=requestAnimationFrame(step); };
  _hsRaf=requestAnimationFrame(step);
  setTimeout(()=>{ if(+chip.dataset.cur===to) vb.textContent=fVND(to); }, dur+120);   // chốt nếu rAF bị dừng
}
document.addEventListener('mouseover',e=>{
  const bar=e.target.closest&&e.target.closest('#db-stats .hs-bar'); if(!bar||bar===_hsBar) return;
  _hsBar=bar; _hsTween(bar.dataset.lbl, +bar.dataset.sum||0);
});
document.addEventListener('mouseout',e=>{
  const bars=e.target.closest&&e.target.closest('#db-stats .hs-bars'); if(!bars||bars.contains(e.relatedTarget)) return;
  _hsBar=null; const chip=document.querySelector('#db-stats .hs-month');
  if (chip) _hsTween(chip.dataset.lbl, +chip.dataset.v||0);
});

// Cột biểu đồ 6 tháng mọc lên từ đáy (chỉ khi vào trang lần đầu, không lặp khi realtime render lại)
function _heroBarsIn(){
  const h=document.getElementById('db-stats'); if(!h) return;
  h.classList.remove('bars-in'); void h.offsetWidth; h.classList.add('bars-in');
  setTimeout(()=>h.classList.remove('bars-in'), 1600);
}

function _animateDashboard(){
  if (_dbAnimated) return;
  _dbAnimated = true;
  _heroBarsIn();
  function run(el,kf,delay){ el.style.animation='none'; requestAnimationFrame(()=>{ el.style.animation=`${kf} .38s ease ${delay}ms both`; }); }
  document.querySelectorAll('#db-stats .stat-card').forEach((el,i)=>run(el,'dbStatIn',i*80));
  document.querySelectorAll('#db-balances .bal-item').forEach((el,i)=>run(el,i%2===0?'dbBalLeft':'dbBalRight',320+i*65));
  document.querySelectorAll('#db-suggestions .pay-item').forEach((el,i)=>run(el,'dbSugIn',320+i*60));
  document.querySelectorAll('#db-recent tr').forEach((el,i)=>run(el,'dbRowIn',480+i*50));
  document.querySelectorAll('#db-stats .sc-value').forEach((el,i)=>_countUp(el,320+i*80));
  document.querySelectorAll('#db-balances .bi-amount').forEach((el,i)=>_countUp(el,480+i*65));
}

function _animatePage(name){
  function run(el,kf,delay){ el.style.animation='none'; requestAnimationFrame(()=>{ el.style.animation=`${kf} .35s ease ${delay}ms both`; }); }
  if(name==='nhanvien'){
    document.querySelectorAll('#nv-grid .emp-row').forEach((el,i)=>run(el,'dbRowIn',i*45));
  } else if(name==='phieuchi'){
    document.querySelectorAll('#pc-table tr').forEach((el,i)=>run(el,'dbRowIn',i*38));
  } else if(name==='quychung'){
    document.querySelectorAll('#quy-stats .stat-card').forEach((el,i)=>run(el,'dbStatIn',i*75));
    document.querySelectorAll('#nopquy-list tr').forEach((el,i)=>run(el,'dbBalLeft',200+i*38));
    document.querySelectorAll('#chiquy-list tr').forEach((el,i)=>run(el,'dbBalRight',200+i*38));
  } else if(name==='thanhtoan'){
    document.querySelectorAll('#page-thanhtoan .card').forEach((el,i)=>run(el,i%2===0?'dbBalLeft':'dbBalRight',i*90));
    document.querySelectorAll('#tt-quick-sug .pay-item').forEach((el,i)=>run(el,'dbSugIn',200+i*60));
    document.querySelectorAll('#tt-table tr').forEach((el,i)=>run(el,'dbRowIn',280+i*38));
  } else if(name==='lichsuxoa'){
    document.querySelectorAll('#xoa-table tr').forEach((el,i)=>run(el,'dbRowIn',i*38));
  }
}

// Icon menu bật ra lần lượt khi thanh menu dài ra (chỉ chạy 1 lần lúc khởi động)
function _animateSidebar(){
  if (_sbAnimated) return;
  _sbAnimated = true;
  document.querySelectorAll('.sb-item').forEach((el,i)=>{
    el.style.animation='none';
    requestAnimationFrame(()=>{ el.style.animation=`sbItemIn .3s ease ${120+i*70}ms both`; });
  });
}

// ── Các phần tử trong màn hình tỏa từ xa tụ về (CHỈ chạy 1 lần lúc tải xong) ──
// Mỗi khối (tiêu đề, nút, thẻ thống kê, khung, bảng…) xuất phát cách vị trí thật `dist` px,
// theo hướng từ tâm màn hình ra ngoài → cả bố cục như được hút từ bốn phía về giữa.
// Trượt êm không nảy; mỗi khối 0.6s, lệch nhau 40ms → tổng ~0.9s. Chuyển trang không chạy lại.
const PAGE_FLY = { duration:600, stagger:40, dist:260, scale:.92, fadeIn:.25, easing:'cubic-bezier(.33,1,.68,1)' };
function _flyInPage(){
  const main = document.querySelector('.main');
  const page = document.querySelector('#app-body .page.active');
  const els  = page ? [...page.querySelectorAll(
    ':scope > .pg-header > *, :scope > .me-panel > *, :scope > .stats-row,:scope > .two-col > *, :scope > .card, :scope > .emp-grid'
  )] : [];
  if (!main || !els.length || !els[0].animate) { if (main) main.classList.remove('boot-hide'); return Promise.resolve(); }

  // Tâm vùng nội dung đang nhìn thấy (bên phải thanh menu)
  const mr = main.getBoundingClientRect();
  const cx = (Math.max(mr.left,0) + window.innerWidth)/2, cy = window.innerHeight/2;

  const anims = [];
  els.forEach((el,i)=>{
    const r = el.getBoundingClientRect();
    let vx = r.left + r.width/2 - cx, vy = r.top + r.height/2 - cy;
    const len = Math.hypot(vx,vy);
    if (len < 1) { vx = 0; vy = -1; } else { vx /= len; vy /= len; }   // khối nằm đúng tâm → từ trên xuống
    const dx = vx*PAGE_FLY.dist, dy = vy*PAGE_FLY.dist;
    const timing = { duration:PAGE_FLY.duration, delay:i*PAGE_FLY.stagger, fill:'both' };
    anims.push(el.animate([
      { transform:`translate(${dx}px,${dy}px) scale(${PAGE_FLY.scale})` },
      { transform:'translate(0,0) scale(1)' }
    ], { ...timing, easing:PAGE_FLY.easing }));
    // Độ mờ theo thời gian thực: hiện rõ khi còn ở xa để thấy đường bay
    anims.push(el.animate([
      { opacity:0 }, { opacity:1, offset:PAGE_FLY.fadeIn }, { opacity:1 }
    ], { ...timing, easing:'linear' }));
  });
  main.classList.add('boot-fly');        // cắt phần bay ra ngoài, tránh hiện thanh cuộn ngang
  main.classList.remove('boot-hide');    // cùng frame với animation (fill:both) → không nháy

  // Số liệu dashboard chạy số khi các thẻ vừa đáp (thay cho hiệu ứng dashboard cũ lúc khởi động)
  if (page.id === 'page-dashboard') {
    _dbAnimated = true;
    _heroBarsIn();
    document.querySelectorAll('#db-me .me-amt').forEach(el=>_countUp(el,260));
    document.querySelectorAll('#db-stats .sc-value').forEach((el,i)=>_countUp(el,300+i*60));
    document.querySelectorAll('#db-balances .bi-amount').forEach((el,i)=>_countUp(el,450+i*50));
  }

  const total = PAGE_FLY.duration + PAGE_FLY.stagger*(els.length-1);
  return Promise.race([
    Promise.all(anims.map(a=>a.finished)).catch(()=>{}),
    _sleep(total + 500)                  // dự phòng khi animation bị tạm dừng (tab ẩn…)
  ]).then(()=>{
    main.classList.remove('boot-fly');
    anims.forEach(a=>a.cancel());        // trả về style CSS thường (hover…)
  });
}

// ══════════════════════════════════════════════════════
//  BOOT REVEAL — Loader v3 mờ đi → lớp sơn cam phủ màn hình bị tẩy (0.8s)
//                → thanh menu dài ra + phần tử màn hình tỏa từ xa tụ về
// ══════════════════════════════════════════════════════
const BOOT_MIN_MS = 1200;   // giữ loader tối thiểu, tránh nháy khi dữ liệu về quá nhanh

// Chờ 1 sự kiện (transitionend/animationend) trên đúng phần tử, có timeout dự phòng
function _waitEvent(el, evt, ms, match){
  return new Promise(resolve=>{
    let done=false;
    const finish=()=>{ if(done) return; done=true; el.removeEventListener(evt,onEvt); resolve(); };
    const onEvt=e=>{ if(e.target===el && (!match||match(e))) finish(); };
    el.addEventListener(evt,onEvt);
    setTimeout(finish,ms);
  });
}
const _sleep = ms => new Promise(r=>setTimeout(r,ms));

// Tẩy lớp sơn cam trên canvas: mép tẩy là đường cong uốn lượn (tổng 3 sóng sin ngẫu nhiên)
// chạy chéo từ góc trái trên → góc phải dưới, kèm các đốm bị tẩy loang trước mép.
function _eraseScreenPaint(cv, dur){
  return new Promise(resolve=>{
    const ctx = cv.getContext && cv.getContext('2d');
    if (!ctx) return resolve();
    const W = window.innerWidth, H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio||1, 2);
    cv.width = Math.round(W*dpr); cv.height = Math.round(H*dpr);
    ctx.setTransform(dpr,0,0,dpr,0,0);

    const grad = ctx.createLinearGradient(0,0,W,H);
    grad.addColorStop(0,'#f7941d'); grad.addColorStop(1,'#f15a29');

    // Hệ trục chéo: s = khoảng cách dọc đường chéo (0 ở góc trái trên), t = vuông góc
    const R = Math.SQRT1_2;
    const toXY = (s,t)=>[(s+t)*R, (s-t)*R];
    const L = (W+H)*R, tMin = -H*R, tMax = W*R;
    const A = Math.max(40, Math.min(W,H)*0.09);          // biên độ đường cong
    const rnd = (a,b)=>a+Math.random()*(b-a);
    const waves = [[520,.55,5],[260,.30,8],[130,.15,12]].map(([len,amp,sp])=>({
      k: 2*Math.PI/(len*rnd(.8,1.2)), amp, ph: rnd(0,6.28), sp: sp*(Math.random()<.5?-1:1)
    }));
    const spots = Array.from({length: Math.max(8, Math.round(W*H/50000))}, ()=>({
      s: rnd(0,L), t: rnd(tMin,tMax), r: rnd(10, A*.6)
    }));
    const edge = (t,F,p)=>{ let v=0; for(const w of waves) v+=w.amp*Math.sin(t*w.k+w.ph+p*w.sp); return F+A*v; };
    const ease = p=>p<.5 ? 4*p*p*p : 1-Math.pow(-2*p+2,3)/2;
    const t0 = performance.now(), far = -A*3, ta = tMin-A, tb = tMax+A;
    const steps = Math.ceil((tb-ta)/8);
    let first = true, done = false;
    const finish = ()=>{ if(!done){ done=true; resolve(); } };
    setTimeout(finish, dur + 500);        // dự phòng: rAF bị tạm dừng (tab ẩn…) thì vẫn chạy tiếp

    function frame(now){
      if (done) return;
      const p = Math.min(1,(now-t0)/dur);
      const F = -A*1.2 + ease(p)*(L + A*2.4);           // vị trí mép tẩy
      ctx.globalCompositeOperation='source-over';
      ctx.clearRect(0,0,W,H); ctx.fillStyle=grad; ctx.fillRect(0,0,W,H);
      ctx.globalCompositeOperation='destination-out';
      // Vùng đã tẩy: mọi điểm có s < edge(t)
      ctx.beginPath();
      let [x,y] = toXY(far,ta); ctx.moveTo(x,y);
      for (let i=0;i<=steps;i++){ const t=ta+(tb-ta)*i/steps; [x,y]=toXY(edge(t,F,p),t); ctx.lineTo(x,y); }
      [x,y] = toXY(far,tb); ctx.lineTo(x,y);
      ctx.closePath(); ctx.fill();
      // Đốm loang: xuất hiện khi mép tới gần rồi lớn dần cho tới khi bị mép nuốt
      for (const sp of spots){
        const d = F + A*2.2 - sp.s;
        if (d>0){ const [cx,cy]=toXY(sp.s,sp.t); ctx.beginPath(); ctx.arc(cx,cy,Math.min(sp.r,d*.45),0,Math.PI*2); ctx.fill(); }
      }
      if (first){ first=false; cv.style.background='transparent'; }
      if (p<1) requestAnimationFrame(frame); else finish();
    }
    requestAnimationFrame(frame);
  });
}

/* ── "Bạn là ..." — chọn thành viên trên lớp sơn cam lúc khởi động ──
   Lưu lựa chọn vào localStorage (chỉ là tiện ích trên máy này) và window.ME_ID để dùng về sau. */
const ME_KEY = 'cn133_me';
window.ME_ID = (()=>{ try { return localStorage.getItem(ME_KEY) || ''; } catch(e){ return ''; } })();
function getMe(){ return (D && D.nhanVien || []).find(nv=>nv.id===window.ME_ID) || null; }
function doiNguoi(){
  _bootPickMember(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches, true)
    .then(nv=>{ if(!nv) return; const el=document.getElementById('db-me'); if(el){ el.classList.remove('me-flash'); void el.offsetWidth; el.classList.add('me-flash'); } });
}

/* ── Khu "Của bạn" trên dashboard: số dư của người đã chọn + những việc cần lưu ý ── */
function renderMe(d){
  const box=document.getElementById('db-me'); if(!box || !d) return;
  const sdMap={}; d.soDuList.forEach(n=>sdMap[n.id]=n);
  const me=sdMap[window.ME_ID];
  if (!me){
    box.innerHTML=`<div class="me-empty">
      <span class="me-empty-ic"><i class="ri-user-smile-line"></i></span>
      <div class="me-empty-t"><b>Bạn là ai?</b><span>Chọn tên của bạn để xem nợ, dư nợ và những nhắc nhở dành riêng cho bạn.</span></div>
      <button class="btn btn-gold btn-sm" onclick="doiNguoi()"><i class="ri-user-follow-line"></i> Chọn tên</button></div>`;
    return;
  }
  const full=d.nhanVien.find(x=>x.id===me.id)||me;
  const sd=me.soDu||0, st=sd<0?'neg':sd>0?'pos':'zer';
  const stText = sd<0?'Bạn đang nợ':sd>0?'Mọi người đang nợ bạn':'Bạn đã cân bằng';
  const now=new Date(), mLbl='T'+(now.getMonth()+1);
  const inMonth=s=>{ const dt=_pcDate(s); return !!dt && dt.getFullYear()===now.getFullYear() && dt.getMonth()===now.getMonth(); };

  // Tháng này: phần mình phải chịu, số phiếu tham gia, số tiền mình đã ứng
  const pcMap={}; d.phieuChi.forEach(p=>pcMap[p.id]=p);
  let phan=0, soPhieu=0;
  (d.chiTietPhieuChi||[]).forEach(ct=>{ if(ct.nhanVienID!==me.id) return; const p=pcMap[ct.phieuChiID]; if(p && inMonth(p.ngayTao)){ phan+=(+ct.soTienChia||0); soPhieu++; } });
  const daUng=d.phieuChi.filter(p=>p.nguoiUngID===me.id && inMonth(p.ngayTao)).reduce((s,p)=>s+(+p.soTienTong||0),0);
  const nop=(d.quyChi||[]).filter(q=>q.nhanVienID===me.id)
    .sort((a,b)=>((_pcDate(b.ngayNop)||0)-(_pcDate(a.ngayNop)||0)))[0];

  // Những việc cần lưu ý (ưu tiên: phải trả → được nhận → nhắc thêm)
  const tips=[];
  const pay=(d.goiYThanhToan||[]).filter(t=>t.nguoiTraID===me.id);
  const recv=(d.goiYThanhToan||[]).filter(t=>t.nguoiNhanID===me.id);
  const lastDay=new Date(now.getFullYear(),now.getMonth()+1,0).getDate(), left=lastDay-now.getDate();
  if (pay.length && now.getDate()>=25)
    tips.push({k:'warn', ic:'ri-alarm-warning-line', html:`Còn <b>${left} ngày</b> là hết tháng — nhớ thanh toán công nợ nhé`});
  pay.forEach(t=>tips.push({k:'debt', av:sdMap[t.nguoiNhanID]||{id:t.nguoiNhanID,hoTen:t.nguoiNhanTen},
    html:`Chuyển <b class="c-neg">${fVND(t.soTien)}</b> cho <b>${t.nguoiNhanTen}</b>`,
    btn:`<button class="btn btn-gold btn-sm" onclick="xacNhanGoiY('${t.nguoiTraID}','${t.nguoiNhanID}',${t.soTien})"><i class="ri-qr-code-line"></i> Trả ngay</button>`}));
  recv.forEach(t=>tips.push({k:'recv', av:sdMap[t.nguoiTraID]||{id:t.nguoiTraID,hoTen:t.nguoiTraTen},
    html:`<b>${t.nguoiTraTen}</b> cần trả bạn <b class="c-pos">${fVND(t.soTien)}</b>`,
    btn:`<button class="btn btn-ghost btn-sm" onclick="fillTT('${t.nguoiTraID}','${t.nguoiNhanID}',${t.soTien})">Ghi nhận</button>`}));
  if (!full.qrFileID)
    tips.push({k: recv.length?'warn':'info', ic:'ri-qr-code-line',
      html: recv.length ? 'Bạn chưa có <b>mã QR ngân hàng</b> — người khác sẽ khó chuyển tiền cho bạn' : 'Thêm <b>mã QR ngân hàng</b> để nhận tiền nhanh hơn',
      btn:`<button class="btn btn-ghost btn-sm" onclick="triggerQRUpload('${me.id}')">Cập nhật QR</button>`});
  if (!full.avatarFileID)
    tips.push({k:'info', ic:'ri-camera-line', html:'Thêm <b>ảnh đại diện</b> để mọi người dễ nhận ra bạn',
      btn:`<button class="btn btn-ghost btn-sm" onclick="triggerAvatarUpload('${me.id}')">Thêm ảnh</button>`});
  // Thanh toán liên quan tới mình trong 7 ngày qua
  const weekAgo=new Date(now.getFullYear(),now.getMonth(),now.getDate()-7);
  (d.thanhToanList||[]).filter(t=>(t.nguoiTraID===me.id||t.nguoiNhanID===me.id) && (_pcDate(t.ngayTao)||0)>=weekAgo).slice(0,3)
    .forEach(t=>tips.push({k:'done', ic:'ri-check-double-line',
      html: t.nguoiNhanID===me.id ? `<b>${t.nguoiTraTen}</b> đã trả bạn <b>${fVND(t.soTien)}</b> · <span class="me-d">${t.ngayTao}</span>`
                                  : `Bạn đã trả <b>${t.nguoiNhanTen}</b> <b>${fVND(t.soTien)}</b> · <span class="me-d">${t.ngayTao}</span>`}));
  if (!nop) tips.push({k:'info', ic:'ri-safe-2-line', html:'Bạn chưa nộp <b>quỹ chung</b> lần nào'});

  const urgent=tips.filter(t=>t.k==='debt'||t.k==='warn').length;
  const rows = tips.length
    ? tips.map((t,i)=>`<div class="me-tip k-${t.k}" style="--i:${i}">
        ${t.av ? avatarHtml(t.av,30) : `<span class="me-tip-ic"><i class="${t.ic}"></i></span>`}
        <div class="me-tip-t">${t.html}</div>${t.btn||''}</div>`).join('')
    : `<div class="me-tip k-done"><span class="me-tip-ic"><i class="ri-checkbox-circle-line"></i></span><div class="me-tip-t">Không có gì cần lưu ý — mọi thứ đều ổn!</div></div>`;

  box.innerHTML=`
    <div class="me-card me-${st}">
      <div class="me-id">
        ${avatarHtml(full,46)}
        <div class="me-who"><span>Của bạn</span><b>${me.hoTen}</b></div>
        <button type="button" class="me-switch" onclick="doiNguoi()" title="Chọn người khác"><i class="ri-arrow-left-right-line"></i> Đổi</button>
      </div>
      <div class="me-bal">
        <span class="me-state">${st==='zer'?'<i class="ri-checkbox-circle-fill"></i> ':''}${stText}</span>
        <div class="me-amt">${fVND(Math.abs(sd))}</div>
      </div>
      <div class="me-mini">
        <div><span>Phần của bạn ${mLbl}</span><b>${fVND(phan)}</b><small>${soPhieu} phiếu</small></div>
        <div><span>Bạn đã ứng ${mLbl}</span><b>${fVND(daUng)}</b></div>
        <div><span>Nộp quỹ gần nhất</span><b>${nop ? (nop.ngayNop||'—') : '—'}</b>${nop?`<small>${fVND(nop.soTien)}</small>`:''}</div>
      </div>
    </div>
    <div class="me-tips">
      <div class="me-tips-h"><h3><i class="ri-notification-3-line"></i> Cần lưu ý</h3>${urgent?`<span class="me-n">${urgent}</span>`:''}</div>
      <div class="me-list">${rows}</div>
    </div>`;
}

// solo = mở lại từ nút "Đổi" trên dashboard (tự có nền cam, có nút đóng)
function _bootPickMember(reduce, solo){
  if (document.querySelector('.who-pick')) return Promise.resolve(null);
  const list = (D && D.nhanVien || []).filter(dangLam)
    .slice().sort((a,b)=>(b.id===window.ME_ID)-(a.id===window.ME_ID) || (a.hoTen||'').localeCompare(b.hoTen||'','vi'));
  if (!list.length) return Promise.resolve(null);

  const wrap = document.createElement('div');
  wrap.className = 'who-pick' + (reduce ? ' no-motion' : '') + (solo ? ' solo' : '');
  wrap.setAttribute('role','dialog'); wrap.setAttribute('aria-modal','true'); wrap.setAttribute('aria-labelledby','who-title');
  wrap.innerHTML = `
    ${solo ? '<button type="button" class="who-close" aria-label="Đóng"><i class="ri-close-line"></i></button>' : ''}
    <div class="who-in">
      <p class="who-eyebrow">Xin chào</p>
      <h2 class="who-title" id="who-title">Bạn là<span class="who-dots"><i>.</i><i>.</i><i>.</i></span></h2>
      <div class="who-grid" role="listbox" aria-label="Chọn thành viên">
        ${list.map((nv,i)=>`<button type="button" class="who-chip${nv.id===window.ME_ID?' last':''}" role="option" data-id="${nv.id}" style="--i:${i}">
            <span class="who-av">${avatarHtml(nv,56)}</span>
            <span class="who-name">${nv.hoTen}</span>
            ${nv.id===window.ME_ID?'<span class="who-tag">Lần trước</span>':''}
          </button>`).join('')}
      </div>
    </div>`;
  document.body.appendChild(wrap);
  requestAnimationFrame(()=>wrap.classList.add('show'));
  setTimeout(()=>wrap.classList.add('show'), 60);                 // phòng khi rAF bị tạm dừng
  setTimeout(()=>wrap.classList.add('ready'), reduce ? 0 : 140 + list.length*45 + 600);
  return new Promise(resolve=>{
    let done=false;
    const close=()=>{ if(done) return; done=true; document.removeEventListener('keydown',onKey);
      wrap.classList.add('leave'); setTimeout(()=>{ wrap.remove(); resolve(null); }, 380); };
    const onKey=e=>{ if(e.key==='Escape') close(); };
    if (solo) document.addEventListener('keydown',onKey);
    wrap.addEventListener('click', e=>{
      if (solo && e.target.closest('.who-close')) { close(); return; }
      const chip=e.target.closest('.who-chip'); if (!chip || done) return;
      done=true; document.removeEventListener('keydown',onKey);
      const nv=list.find(x=>x.id===chip.dataset.id);
      window.ME_ID = nv.id;
      try { localStorage.setItem(ME_KEY, nv.id); } catch(err){}
      if (D) renderMe(D);                     // cập nhật khu "Của bạn" trên dashboard
      chip.classList.add('picked'); wrap.classList.add('chosen');
      chip.setAttribute('aria-selected','true');
      const ten = (nv.hoTen||'').trim().split(/\s+/).pop();
      const title = wrap.querySelector('.who-title');
      title.classList.add('swap');
      setTimeout(()=>{ title.textContent = `Chào ${ten}!`; title.classList.remove('swap'); }, reduce?0:180);
      setTimeout(()=>{
        wrap.classList.add('leave');
        setTimeout(()=>{ wrap.remove(); resolve(nv); }, reduce?0:380);
      }, reduce?250:750);
    });
  });
}

async function bootReveal(t0){
  const loader = document.getElementById('boot-loader');
  const sb     = document.querySelector('.sidebar');
  const paint  = document.getElementById('screen-paint');
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  await _sleep(Math.max(0, BOOT_MIN_MS - (performance.now() - (t0||0))));

  // 1) Loader mờ dần (lộ ra nền sơn cam) rồi gỡ khỏi DOM
  if (loader) {
    loader.classList.add('hide');
    setTimeout(()=>{ if (window.__blStop) window.__blStop(); loader.remove(); }, 450);
  }

  // 1b) Giữ nguyên lớp sơn cam, hỏi "Bạn là ..." — chọn xong mới chạy tiếp hiệu ứng
  if (paint) {
    await _sleep(reduce ? 0 : 320);        // để loader mờ gần hết
    await _bootPickMember(reduce);
  }

  if (reduce) {
    if (paint) paint.remove();
    if (sb) sb.classList.remove('sb-boot');
    const main = document.querySelector('.main'); if (main) main.classList.remove('boot-hide');
    _bootPending = false;
    return;
  }

  // 2) Lớp sơn cam trên màn hình bị tẩy từ góc trái trên → hết (0.8s)
  const ERASE_MS = 800;
  const jobs = [];
  if (paint) {
    jobs.push(_eraseScreenPaint(paint, ERASE_MS).then(()=>paint.remove()));
    await _sleep(ERASE_MS / 2);             // sơn đi được 1 nửa → bắt đầu hiệu ứng menu
  }

  // 3) Song song: thanh menu dài ra vừa khít các mục (icon bật ra lần lượt)
  //    + các phần tử trong màn hình tỏa từ xa tụ về vị trí
  if (sb) {
    sb.style.height = sb.scrollHeight + 'px';   // chiều cao nội dung thật (logo + mục menu + padding)
    _animateSidebar();
    jobs.push(_waitEvent(sb, 'transitionend', 1100, e=>e.propertyName==='height').then(()=>{
      sb.classList.remove('sb-boot');
      sb.style.height = '';                      // trả về height:auto
    }));
  }
  jobs.push(_flyInPage());
  _bootPending = false;
  await Promise.all(jobs);
}


function renderSug(id, list, showBtn, nvMap) {
  const nm = nvMap||{};
  document.getElementById(id).innerHTML = !list||!list.length
    ? '<div class="empty"><span><i class="ri-checkbox-circle-line"></i></span>Tất cả công nợ đã cân bằng!</div>'
    : list.map(t=>{
        const nTra  = nm[t.nguoiTraID]  || {id:t.nguoiTraID,  hoTen:t.nguoiTraTen,  avatarFileID:''};
        const nNhan = nm[t.nguoiNhanID] || {id:t.nguoiNhanID, hoTen:t.nguoiNhanTen, avatarFileID:''};
        const btn = showBtn
          ? `<button class="btn btn-green btn-sm" onclick="xacNhanGoiY('${t.nguoiTraID}','${t.nguoiNhanID}',${t.soTien})"><i class="ri-check-line"></i> Thanh toán</button>`
          : `<button class="btn btn-ghost btn-sm" onclick="fillTT('${t.nguoiTraID}','${t.nguoiNhanID}',${t.soTien})">Ghi nhận <i class="ri-arrow-right-line"></i></button>`;
        return `<div class="pay-item">${avatarHtml(nTra,30)}<div class="pi-from">${t.nguoiTraTen}</div><div class="pi-arrow">→</div>${avatarHtml(nNhan,30)}<div class="pi-to">${t.nguoiNhanTen}</div><div class="pi-amount">${fVND(t.soTien)}</div>${btn}</div>`;
      }).join('');
}

function renderNV(d) {
  const sMap={}; d.soDuList.forEach(n=>sMap[n.id]=n.soDu);
  const soDangLam=d.nhanVien.filter(dangLam).length;
  const soDaNghi=d.nhanVien.length-soDangLam;
  document.getElementById('nv-sub').textContent =
    soDangLam+' người đang làm'+(soDaNghi?' · '+soDaNghi+' đã nghỉ việc':'');
  // Đang làm lên trước, đã nghỉ xuống cuối
  const dsNV=d.nhanVien.slice().sort((a,b)=>(dangLam(b)?1:0)-(dangLam(a)?1:0));
  document.getElementById('nv-grid').innerHTML = d.nhanVien.length
    ? `<div class="emp-table-card">
        <div class="tbl-wrap">
          <table class="emp-table">
            <thead><tr>
              <th>Nhân viên</th>
              <th>Mã NV</th>
              <th>Email nhận TB</th>
              <th>Số dư</th>
              <th>Trạng thái</th>
              <th>Làm việc</th>
              <th></th>
            </tr></thead>
            <tbody>${dsNV.map(nv=>{
              const sd=sMap[nv.id]||0;
              const cc=sd>0?'c-pos':sd<0?'c-neg':'c-neu';
              const statusCls=sd>0?'emp-status pos':sd<0?'emp-status neg':'emp-status neu';
              const t=sd>0?'<i class="ri-arrow-up-line"></i> Dư nợ cho vay':sd<0?'<i class="ri-arrow-down-line"></i> Đang nợ':'<i class="ri-refresh-line"></i> Đã cân bằng';
              const on=dangLam(nv);
              const workCell=on
                ? '<span class="emp-work on"><i class="ri-briefcase-4-line"></i> Đang làm</span>'
                : '<span class="emp-work off"><i class="ri-logout-box-r-line"></i> Đã nghỉ việc</span>';
              const workBtn=on
                ? `<button class="btn-icon warn" onclick="doiTrangThaiNV('${nv.id}')" title="Đánh dấu đã nghỉ việc"><i class="ri-user-unfollow-line"></i></button>`
                : `<button class="btn-icon ok" onclick="doiTrangThaiNV('${nv.id}')" title="Cho đi làm lại"><i class="ri-user-follow-line"></i></button>`;
              const emailCell = nv.email
                ? `<div class="emp-email emp-email-row"><i class="ri-mail-check-line"></i><span title="${nv.email}">${nv.email}</span><button class="emp-email-edit" onclick="editEmailNV('${nv.id}','${nv.email}')" title="Sửa email"><i class="ri-pencil-line"></i></button></div>`
                : `<button class="emp-email-add emp-email-add-row" onclick="editEmailNV('${nv.id}','')"><i class="ri-mail-add-line"></i> Thêm email</button>`;
              return `<tr class="emp-row${on?'':' emp-off'}">
                <td>
                  <div class="emp-person">
                    ${avatarHtml(nv,34,true)}
                    <div>
                      <div class="emp-name">${nv.hoTen}</div>
                      <div class="emp-sub">${on?'Nhân viên':'Đã nghỉ — dữ liệu cũ vẫn giữ nguyên'}</div>
                    </div>
                  </div>
                </td>
                <td><span class="badge bd-gray emp-code">${nv.id}</span></td>
                <td>${emailCell}</td>
                <td class="emp-bal ${cc}">${fVND(sd)}</td>
                <td><span class="${statusCls}">${t}</span></td>
                <td>${workCell}</td>
                <td><div class="action-btns emp-actions">
                  <button class="btn-icon edit" onclick="triggerAvatarUpload('${nv.id}')" title="Đổi ảnh"><i class="ri-camera-line"></i></button>
                  <button class="btn-icon edit" onclick="triggerQRUpload('${nv.id}')" title="Cập nhật QR"><i class="ri-qr-code-line"></i></button>
                  ${workBtn}
                </div></td>
              </tr>`;
            }).join('')}</tbody>
          </table>
        </div>
      </div>`
    : '<div class="empty"><span><i class="ri-user-line"></i></span>Chưa có nhân viên.</div>';
}

function editEmailNV(nvID, email) {
  document.getElementById('email-nv-id').value = nvID;
  document.getElementById('email-nv-input').value = email || '';
  document.getElementById('email-nv-alert').innerHTML = '';
  openModal('modal-email-nv');
}

function onSearchPC(v){ _searchPC=v.toLowerCase().trim(); _pgKey('pc').page=1; if(D) renderPC(D); }
function onSearchNQ(v){ _searchNQ=v.toLowerCase().trim(); _pgKey('nq').page=1; if(D) renderQuy(D); }
function onSearchCQ(v){ _searchCQ=v.toLowerCase().trim(); _pgKey('cq').page=1; if(D) renderQuy(D); }
function onSearchTT(v){ _searchTT=v.toLowerCase().trim(); _pgKey('tt').page=1; if(D) renderTT(D); }
function onSearchXOA(v){ _searchXOA=v.toLowerCase().trim(); _pgKey('xoa').page=1; if(D) renderLichSuXoa(D); }

/* ── Bộ lọc nhanh phiếu chi: theo khoảng thời gian + người ứng ── */
var _pcFilter = { range:'all', nv:'' };
function _pcDate(s){ const m=/(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s||''); return m ? new Date(+m[3], +m[2]-1, +m[1]) : null; }
function _pcInRange(s, r){
  if (r==='all') return true;
  const dt=_pcDate(s); if (!dt) return false;
  const n=new Date(), today=new Date(n.getFullYear(), n.getMonth(), n.getDate());
  if (r==='today') return dt.getTime()===today.getTime();
  if (r==='7d'){ const from=new Date(today); from.setDate(from.getDate()-6); return dt>=from && dt<=today; }
  if (r==='month') return dt.getFullYear()===today.getFullYear() && dt.getMonth()===today.getMonth();
  if (r==='lastmonth'){ const lm=new Date(today.getFullYear(), today.getMonth()-1, 1); return dt.getFullYear()===lm.getFullYear() && dt.getMonth()===lm.getMonth(); }
  return true;
}
function onFilterPC(k, v){
  if (_pcFilter[k]===v) return;
  _pcFilter[k]=v; _pgKey('pc').page=1;
  if (D) renderPC(D);
  const tb=document.getElementById('pc-table');           // hiệu ứng làm mới bảng
  if (tb){ tb.classList.remove('qf-flash'); void tb.offsetWidth; tb.classList.add('qf-flash'); }
}
function resetFilterPC(){
  _pcFilter={ range:'all', nv:'' };
  const s=document.getElementById('search-pc'); if (s) s.value='';
  _searchPC=''; _pgKey('pc').page=1;
  if (D) renderPC(D);
}

function renderPC(d) {
  const nameMap={}; d.nhanVien.forEach(nv=>nameMap[nv.id]=nv.hoTen);
  const cntMap={}; (d.chiTietPhieuChi||[]).forEach(ct=>cntMap[ct.phieuChiID]=(cntMap[ct.phieuChiID]||0)+1);
  let list=d.phieuChi;
  if(_searchPC) list=list.filter(pc=>(pc.id||'').toLowerCase().includes(_searchPC)||(pc.moTa||'').toLowerCase().includes(_searchPC)||(nameMap[pc.nguoiUngID]||'').toLowerCase().includes(_searchPC));

  // Ô chọn người ứng: chỉ những người đã từng ứng (giữ lựa chọn hiện tại)
  const sel=document.getElementById('pc-qf-nv');
  if (sel){
    const ids=[...new Set(d.phieuChi.map(pc=>pc.nguoiUngID))].filter(Boolean)
      .sort((a,b)=>(nameMap[a]||a).localeCompare(nameMap[b]||b,'vi'));
    if (_pcFilter.nv && !ids.includes(_pcFilter.nv)) _pcFilter.nv='';
    sel.innerHTML='<option value="">Tất cả người ứng</option>'+ids.map(id=>`<option value="${id}">${nameMap[id]||id}</option>`).join('');
    sel.value=_pcFilter.nv;
    sel.parentElement.classList.toggle('on', !!_pcFilter.nv);
  }
  if (_pcFilter.nv) list=list.filter(pc=>pc.nguoiUngID===_pcFilter.nv);

  // Số lượng trên từng chip (theo tìm kiếm + người ứng hiện tại)
  document.querySelectorAll('#pc-qf .qf-chip').forEach(ch=>{
    const r=ch.dataset.range;
    ch.classList.toggle('active', r===_pcFilter.range);
    const n=ch.querySelector('.qf-n'); if (n) n.textContent=list.filter(pc=>_pcInRange(pc.ngayTao,r)).length;
  });
  list=list.filter(pc=>_pcInRange(pc.ngayTao,_pcFilter.range));

  const filtered = _pcFilter.range!=='all' || !!_pcFilter.nv || !!_searchPC;
  const rs=document.getElementById('pc-qf-reset'); if (rs) rs.classList.toggle('show', filtered);
  const sum=document.getElementById('pc-qf-sum');
  if (sum) sum.innerHTML = filtered
    ? `<b>${list.length}</b> phiếu · Tổng <b class="c-neu">${fVND(list.reduce((s,pc)=>s+(+pc.soTienTong||0),0))}</b>`
    : '';

  _pgRender('pc', list, 'pc-table', 'pc-pgctrl', pc=>`<tr>
    <td><span class="badge bd-gold">${pc.id}</span></td>
    <td style="font-weight:600">${pc.moTa}</td>
    <td>${nameMap[pc.nguoiUngID]||pc.nguoiUngID}</td>
    <td class="c-neu">${fVND(pc.soTienTong)}</td>
    <td><span class="badge bd-gray pc-ppl" data-pc="${pc.id}" tabindex="0"><i class="ri-group-line"></i>${cntMap[pc.id]||1} người</span></td>
    <td class="c-mut">${pc.ngayTao}</td>
    <td><div class="action-btns">
      <button class="btn btn-ghost btn-sm" onclick="xemChiTiet('${pc.id}')">Chi tiết</button>
      <button class="btn-icon edit" onclick="moSuaPC('${pc.id}')"><i class="ri-edit-line"></i></button>
      <button class="btn-icon del"  onclick="xoaPhieu('PC','${pc.id}')"><i class="ri-delete-bin-line"></i></button>
    </div></td></tr>`,
  filtered
    ? '<div class="empty"><span><i class="ri-filter-off-line"></i></span>Không có phiếu chi phù hợp bộ lọc.</div>'
    : '<div class="empty"><span><i class="ri-file-list-3-line"></i></span>Chưa có phiếu chi.</div>');
}

/* ── Di chuột / chạm vào "N người" → bảng nổi avatar những người tham gia phiếu ── */
let _pplPop=null, _pplFor=null, _pplHideT=0, _pplShownAt=0;
function _pplHtml(pcID){
  if (!D) return '';
  const pc=D.phieuChi.find(p=>p.id===pcID); if (!pc) return '';
  const nvMap={}; D.nhanVien.forEach(nv=>nvMap[nv.id]=nv);
  let parts=(D.chiTietPhieuChi||[]).filter(ct=>ct.phieuChiID===pcID).map(ct=>({id:ct.nhanVienID, amt:ct.soTienChia}));
  if (!parts.length) parts=[{id:pc.nguoiUngID, amt:pc.soTienTong}];
  parts.sort((a,b)=>(b.id===pc.nguoiUngID)-(a.id===pc.nguoiUngID) || (b.amt||0)-(a.amt||0));
  const nv=id=>nvMap[id]||{id, hoTen:id, avatarFileID:''};
  const stack=parts.slice(0,6).map((p,i)=>`<span class="ppl-av" style="--i:${i}">${avatarHtml(nv(p.id),30)}</span>`).join('')
    + (parts.length>6?`<span class="ppl-more">+${parts.length-6}</span>`:'');
  const rows=parts.map((p,i)=>`<div class="ppl-row" style="--i:${i}">${avatarHtml(nv(p.id),24)}
      <span class="ppl-name">${nv(p.id).hoTen}${p.id===pc.nguoiUngID?'<em>ứng tiền</em>':''}</span>
      <span class="ppl-amt">${fVND(p.amt)}</span></div>`).join('');
  const payerIn=parts.some(p=>p.id===pc.nguoiUngID);
  const foot=payerIn?'':`<div class="ppl-foot">${avatarHtml(nv(pc.nguoiUngID),18)}<span>Ứng tiền: <b>${nv(pc.nguoiUngID).hoTen}</b> (không tham gia)</span></div>`;
  return `<div class="ppl-head"><div class="ppl-stack">${stack}</div><div class="ppl-title"><b>${parts.length}</b> người tham gia</div></div><div class="ppl-list">${rows}</div>${foot}`;
}
function _pplShow(el){
  clearTimeout(_pplHideT);
  if (_pplFor===el && _pplPop.classList.contains('show')) return;
  const html=_pplHtml(el.dataset.pc); if (!html) return;
  if (!_pplPop){
    _pplPop=document.createElement('div'); _pplPop.className='ppl-pop'; _pplPop.setAttribute('role','tooltip');
    _pplPop.addEventListener('mouseenter',()=>clearTimeout(_pplHideT));
    _pplPop.addEventListener('mouseleave',()=>_pplHide());
    document.body.appendChild(_pplPop);
  }
  _pplFor=el; _pplPop.innerHTML=html;
  _pplPop.classList.remove('show','below'); _pplPop.style.left='0px'; _pplPop.style.top='0px';
  const r=el.getBoundingClientRect(), pw=_pplPop.offsetWidth, ph=_pplPop.offsetHeight, g=10;
  let left=r.left+r.width/2-pw/2; left=Math.max(12, Math.min(left, window.innerWidth-pw-12));
  let top=r.top-ph-g; const below = top<12; if (below) top=r.bottom+g;
  _pplPop.style.left=left+'px'; _pplPop.style.top=top+'px';
  _pplPop.style.setProperty('--ax', (r.left+r.width/2-left)+'px');
  _pplPop.classList.toggle('below', below);
  void _pplPop.offsetWidth; _pplPop.classList.add('show'); _pplShownAt=performance.now();
}
function _pplHide(delay){
  clearTimeout(_pplHideT);
  _pplHideT=setTimeout(()=>{ if(_pplPop) _pplPop.classList.remove('show'); _pplFor=null; }, delay==null?120:delay);
}
document.addEventListener('mouseover',e=>{ const el=e.target.closest&&e.target.closest('.pc-ppl'); if(el) _pplShow(el); });
document.addEventListener('mouseout',e=>{ const el=e.target.closest&&e.target.closest('.pc-ppl'); if(el && !el.contains(e.relatedTarget)) _pplHide(); });
document.addEventListener('focusin',e=>{ const el=e.target.closest&&e.target.closest('.pc-ppl'); if(el) _pplShow(el); });
document.addEventListener('focusout',e=>{ if(e.target.closest&&e.target.closest('.pc-ppl')) _pplHide(); });
document.addEventListener('click',e=>{      // màn hình cảm ứng: chạm để mở/đóng
  const el=e.target.closest&&e.target.closest('.pc-ppl');
  // (chạm còn phát mouseover ngay trước click → chỉ đóng nếu bảng đã mở từ trước đó)
  if (el){ if(_pplFor===el && _pplPop.classList.contains('show') && performance.now()-_pplShownAt>400) _pplHide(0); else _pplShow(el); }
  else if (_pplPop && !_pplPop.contains(e.target)) _pplHide(0);
});
window.addEventListener('scroll',e=>{ if(!_pplPop || _pplPop.contains(e.target)) return; _pplHide(0); },true);

function xemChiTiet(pcID) {
  if (!D) return;
  const pc = D.phieuChi.find(p=>p.id===pcID); if (!pc) return;
  const nvMap={}; D.nhanVien.forEach(nv=>nvMap[nv.id]=nv);
  const parts = (D.chiTietPhieuChi||[]).filter(ct=>ct.phieuChiID===pcID);
  const nguoiUng = nvMap[pc.nguoiUngID]||{id:pc.nguoiUngID,hoTen:pc.nguoiUngID,avatarFileID:''};
  const partsHtml = parts.length
    ? parts.map(ct=>{ const nv=nvMap[ct.nhanVienID]||{id:ct.nhanVienID,hoTen:ct.nhanVienID,avatarFileID:''};
        return `<div class="detail-part-row">${avatarHtml(nv,34)}<div class="detail-part-name">${nv.hoTen}</div><div class="detail-part-amt">−${fVND(ct.soTienChia)}</div></div>`;
      }).join('')
    : '<div style="color:var(--muted);font-size:13px;padding:10px 0">Không có dữ liệu phân bổ.</div>';
  document.getElementById('modal-chitiet-body').innerHTML=`
    <div class="detail-header"><div style="flex:1">
      <div style="font-size:18px;font-weight:800">${pc.moTa}</div>
      <div class="detail-meta">Mã: <b>${pc.id}</b> · Ngày: <b>${pc.ngayTao}</b></div>
      <div class="detail-amount">${fVND(pc.soTienTong)}</div>
    </div></div>
    <div class="detail-info-grid">
      <div class="detail-info-item"><div class="dii-label">Người ứng tiền</div><div class="dii-value" style="display:flex;align-items:center;gap:8px">${avatarHtml(nguoiUng,28)}${nguoiUng.hoTen}</div></div>
      <div class="detail-info-item"><div class="dii-label">Số người tham gia</div><div class="dii-value">${parts.length} người</div></div>
      <div class="detail-info-item"><div class="dii-label">Mỗi người chịu (ước)</div><div class="dii-value" style="color:var(--red)">${fVND(parts.length?Math.round(pc.soTienTong/parts.length):pc.soTienTong)}</div></div>
      <div class="detail-info-item"><div class="dii-label">Tổng phiếu</div><div class="dii-value" style="color:var(--blue)">${fVND(pc.soTienTong)}</div></div>
    </div>
    <div class="detail-section-title">Phân bổ chi tiết</div>${partsHtml}`;
  openModal('modal-chitiet');
}

function renderQuy(d) {
  document.getElementById('quy-stats').innerHTML=
    stc('green','<i class="ri-inbox-archive-line"></i>','Tổng nộp quỹ',fVND(d.tongNopQuy))+
    stc('red','<i class="ri-inbox-unarchive-line"></i>','Tổng chi quỹ',fVND(d.tongChiQuy))+
    stc(d.soDuQuy>=0?'blue':'red','<i class="ri-wallet-3-line"></i>','Số dư quỹ',fVND(d.soDuQuy));
  let nqList=d.quyChi;
  if(_searchNQ) nqList=nqList.filter(q=>(q.nhanVienTen||q.nhanVienID||'').toLowerCase().includes(_searchNQ)||(q.moTa||'').toLowerCase().includes(_searchNQ));
  _pgRender('nq', nqList, 'nopquy-list', 'nq-pgctrl', q=>`<tr>
    <td style="font-weight:600">${q.nhanVienTen||q.nhanVienID}</td>
    <td class="c-mut">${q.moTa||'Nộp quỹ'}</td><td class="c-mut">${q.ngayNop}</td>
    <td class="c-pos">+${fVND(q.soTien)}</td>
    <td><div class="action-btns"><button class="btn-icon edit" onclick="moSuaNQ('${q.id}')"><i class="ri-edit-line"></i></button><button class="btn-icon del" onclick="xoaPhieu('NQ','${q.id}')"><i class="ri-delete-bin-line"></i></button></div></td></tr>`,
  '<div class="empty"><span><i class="ri-inbox-archive-line"></i></span>Chưa có dữ liệu.</div>');
  let cqList=d.chiQuyList;
  if(_searchCQ) cqList=cqList.filter(c=>(c.moTa||'').toLowerCase().includes(_searchCQ));
  _pgRender('cq', cqList, 'chiquy-list', 'cq-pgctrl', c=>`<tr>
    <td style="font-weight:600">${c.moTa}</td><td class="c-mut">${c.ngayTao}</td>
    <td class="c-neg">−${fVND(c.soTien)}</td>
    <td><div class="action-btns"><button class="btn-icon edit" onclick="moSuaCQ('${c.id}')"><i class="ri-edit-line"></i></button><button class="btn-icon del" onclick="xoaPhieu('CQ','${c.id}')"><i class="ri-delete-bin-line"></i></button></div></td></tr>`,
  '<div class="empty"><span><i class="ri-inbox-unarchive-line"></i></span>Chưa có dữ liệu.</div>');
}

function xemChiTietXoa(lsxId) {
  if (!D) return;
  const lsx = D.lichSuXoaList.find(x => x.id === lsxId);
  if (!lsx) return;
  const nvMap = {}; D.nhanVien.forEach(nv => nvMap[nv.id] = nv);
  let bodyHtml = '';

  if (!lsx.dataJson) {
    bodyHtml = '<div class="empty"><span><i class="ri-information-line"></i></span>Không có dữ liệu chi tiết cho bản ghi này.</div>';
  } else {
    const data = JSON.parse(lsx.dataJson);
    switch (lsx.loai) {
      case 'PC': {
        const nguoiUng = nvMap[data.nguoi_ung_id] || { id: data.nguoi_ung_id, hoTen: data.nguoi_ung_id, avatarFileID: '' };
        const partsHtml = (data.chi_tiet || []).map(ct => {
          const nv = nvMap[ct.nhan_vien_id] || { id: ct.nhan_vien_id, hoTen: ct.nhan_vien_id, avatarFileID: '' };
          return `<div class="detail-part-row">${avatarHtml(nv,34)}<div class="detail-part-name">${nv.hoTen}</div><div class="detail-part-amt">−${fVND(ct.so_tien_chia)}</div></div>`;
        }).join('') || '<div style="color:var(--muted);font-size:13px;padding:10px 0">Không có dữ liệu phân bổ.</div>';
        bodyHtml = `
          <div class="detail-header"><div style="flex:1">
            <div style="font-size:18px;font-weight:800">${data.mo_ta}</div>
            <div class="detail-meta">Mã: <b>${data.id}</b> · Ngày: <b>${data.ngay_tao}</b></div>
            <div class="detail-amount">${fVND(data.so_tien_tong)}</div>
          </div></div>
          <div class="detail-info-grid">
            <div class="detail-info-item"><div class="dii-label">Người ứng tiền</div><div class="dii-value" style="display:flex;align-items:center;gap:8px">${avatarHtml(nguoiUng,28)}${nguoiUng.hoTen}</div></div>
            <div class="detail-info-item"><div class="dii-label">Số người tham gia</div><div class="dii-value">${(data.chi_tiet||[]).length} người</div></div>
            <div class="detail-info-item"><div class="dii-label">Tổng phiếu</div><div class="dii-value" style="color:var(--blue)">${fVND(data.so_tien_tong)}</div></div>
            <div class="detail-info-item"><div class="dii-label">Thời gian xóa</div><div class="dii-value" style="color:var(--red)">${fDateTime(lsx.xoaLuc)}</div></div>
          </div>
          <div class="detail-section-title">Phân bổ chi tiết</div>${partsHtml}`;
        break;
      }
      case 'NQ': {
        const nv = nvMap[data.nhan_vien_id] || { id: data.nhan_vien_id, hoTen: data.nhan_vien_id, avatarFileID: '' };
        bodyHtml = `<div class="detail-info-grid">
          <div class="detail-info-item"><div class="dii-label">Mã</div><div class="dii-value"><span class="badge bd-green">${data.id}</span></div></div>
          <div class="detail-info-item"><div class="dii-label">Nhân viên</div><div class="dii-value" style="display:flex;align-items:center;gap:8px">${avatarHtml(nv,28)}${nv.hoTen}</div></div>
          <div class="detail-info-item"><div class="dii-label">Số tiền nộp</div><div class="dii-value" style="color:var(--green);font-weight:700">${fVND(data.so_tien)}</div></div>
          <div class="detail-info-item"><div class="dii-label">Ngày nộp</div><div class="dii-value">${data.ngay_nop||'—'}</div></div>
          <div class="detail-info-item"><div class="dii-label">Ghi chú</div><div class="dii-value">${data.mo_ta||'—'}</div></div>
          <div class="detail-info-item"><div class="dii-label">Thời gian xóa</div><div class="dii-value" style="color:var(--red)">${fDateTime(lsx.xoaLuc)}</div></div>
        </div>`;
        break;
      }
      case 'CQ': {
        bodyHtml = `<div class="detail-info-grid">
          <div class="detail-info-item"><div class="dii-label">Mã</div><div class="dii-value"><span class="badge bd-gray">${data.id}</span></div></div>
          <div class="detail-info-item"><div class="dii-label">Mô tả</div><div class="dii-value" style="font-weight:600">${data.mo_ta}</div></div>
          <div class="detail-info-item"><div class="dii-label">Số tiền chi</div><div class="dii-value" style="color:var(--red);font-weight:700">${fVND(data.so_tien)}</div></div>
          <div class="detail-info-item"><div class="dii-label">Ngày chi</div><div class="dii-value">${data.ngay_tao||'—'}</div></div>
          <div class="detail-info-item"><div class="dii-label">Thời gian xóa</div><div class="dii-value" style="color:var(--red)">${fDateTime(lsx.xoaLuc)}</div></div>
        </div>`;
        break;
      }
      case 'TT': {
        const nTra  = nvMap[data.nguoi_tra_id]  || { id: data.nguoi_tra_id,  hoTen: data.nguoi_tra_id,  avatarFileID: '' };
        const nNhan = nvMap[data.nguoi_nhan_id] || { id: data.nguoi_nhan_id, hoTen: data.nguoi_nhan_id, avatarFileID: '' };
        bodyHtml = `<div class="detail-info-grid">
          <div class="detail-info-item"><div class="dii-label">Mã</div><div class="dii-value"><span class="badge bd-blue">${data.id}</span></div></div>
          <div class="detail-info-item"><div class="dii-label">Số tiền</div><div class="dii-value" style="color:var(--blue);font-weight:700">${fVND(data.so_tien)}</div></div>
          <div class="detail-info-item"><div class="dii-label">Người trả</div><div class="dii-value" style="display:flex;align-items:center;gap:8px">${avatarHtml(nTra,28)}<span style="color:var(--red);font-weight:600">${nTra.hoTen}</span></div></div>
          <div class="detail-info-item"><div class="dii-label">Người nhận</div><div class="dii-value" style="display:flex;align-items:center;gap:8px">${avatarHtml(nNhan,28)}<span style="color:var(--green);font-weight:600">${nNhan.hoTen}</span></div></div>
          <div class="detail-info-item"><div class="dii-label">Ngày</div><div class="dii-value">${data.ngay_tao||'—'}</div></div>
          <div class="detail-info-item"><div class="dii-label">Thời gian xóa</div><div class="dii-value" style="color:var(--red)">${fDateTime(lsx.xoaLuc)}</div></div>
        </div>`;
        break;
      }
    }
  }

  document.getElementById('modal-xoa-title').textContent = lsx.tenLoai + ' · ' + lsx.recordId;
  document.getElementById('modal-xoa-body').innerHTML = bodyHtml;
  const restoreBtn = document.getElementById('modal-xoa-restore-btn');
  restoreBtn.style.display = lsx.dataJson ? '' : 'none';
  restoreBtn.onclick = () => khoiPhucPhieu(lsxId);
  openModal('modal-xoa-detail');
}

function fNguoiLQ(val) {
  if (!val) return '—';
  const lines = val.split('\n');
  if (lines.length === 1) return `<span style="font-size:12.5px">${lines[0]}</span>`;
  return `<div style="font-size:12.5px;font-weight:600;line-height:1.4">${lines[0]}</div>`
       + `<div style="font-size:11px;color:var(--muted);margin-top:2px;line-height:1.4">${lines[1]}</div>`;
}

function fDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

function renderLichSuXoa(d) {
  const badgeMap = { PC:'bd-gold', NQ:'bd-green', CQ:'bd-gray', TT:'bd-blue' };
  let list = d.lichSuXoaList || [];
  if (_searchXOA) list = list.filter(x =>
    (x.moTa||'').toLowerCase().includes(_searchXOA) ||
    (x.recordId||'').toLowerCase().includes(_searchXOA) ||
    (x.nguoiLienQuan||'').toLowerCase().includes(_searchXOA) ||
    (x.tenLoai||'').toLowerCase().includes(_searchXOA)
  );
  _pgRender('xoa', list, 'xoa-table', 'xoa-pgctrl', x => `<tr>
    <td><span class="badge ${badgeMap[x.loai]||'bd-gray'}">${x.tenLoai}</span></td>
    <td><span class="badge bd-red" style="font-family:JetBrains Mono,monospace;font-size:11px">${x.recordId}</span></td>
    <td style="font-weight:600">${x.moTa||'—'}</td>
    <td>${fNguoiLQ(x.nguoiLienQuan)}</td>
    <td class="c-neg">−${fVND(x.soTien)}</td>
    <td class="c-mut">${x.ngayGoc||'—'}</td>
    <td class="c-mut">${fDateTime(x.xoaLuc)}</td>
    <td><div class="action-btns">
      <button class="btn btn-ghost btn-sm" onclick="xemChiTietXoa('${x.id}')">Chi tiết</button>
      <button class="btn btn-green btn-sm" onclick="khoiPhucPhieu('${x.id}')" ${x.dataJson?'':'disabled title="Không có dữ liệu khôi phục"'}><i class="ri-refresh-line"></i> Khôi phục</button>
    </div></td></tr>`,
  '<div class="empty"><span><i class="ri-delete-bin-line"></i></span>Chưa có lịch sử xóa.</div>');
}

function renderTT(d) {
  const nvMap={}; d.soDuList.forEach(n=>nvMap[n.id]=n);
  d.nhanVien.forEach(nv=>{ if(nvMap[nv.id]) nvMap[nv.id].qrFileID=nv.qrFileID||''; });
  const sugEl=document.getElementById('tt-quick-sug');
  if (sugEl) {
    sugEl.innerHTML = d.goiYThanhToan?.length
      ? '<div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.7px;margin-bottom:8px"><i class="ri-lightbulb-flash-line"></i> Gợi ý tối ưu</div>'
        + d.goiYThanhToan.map(t=>{
            const nTra=nvMap[t.nguoiTraID]||{id:t.nguoiTraID,hoTen:t.nguoiTraTen,avatarFileID:''};
            const nNhan=nvMap[t.nguoiNhanID]||{id:t.nguoiNhanID,hoTen:t.nguoiNhanTen,avatarFileID:''};
            return `<div class="pay-item">${avatarHtml(nTra,30)}<div class="pi-from">${t.nguoiTraTen}</div><div class="pi-arrow">→</div>${avatarHtml(nNhan,30)}<div class="pi-to">${t.nguoiNhanTen}</div><div class="pi-amount">${fVND(t.soTien)}</div><button class="btn btn-ghost btn-sm" onclick="fillTTForm('${t.nguoiTraID}','${t.nguoiNhanID}',${t.soTien})">Chọn</button></div>`;
          }).join('')
      : '<div class="empty" style="padding:12px 0"><span style="font-size:20px"><i class="ri-checkbox-circle-line"></i></span>Đã cân bằng!</div>';
  }
  const nameMap={}; d.nhanVien.forEach(nv=>nameMap[nv.id]=nv.hoTen);
  let ttList=d.thanhToanList;
  if(_searchTT) ttList=ttList.filter(tt=>(tt.nguoiTraTen||nameMap[tt.nguoiTraID]||'').toLowerCase().includes(_searchTT)||(tt.nguoiNhanTen||nameMap[tt.nguoiNhanID]||'').toLowerCase().includes(_searchTT)||(tt.id||'').toLowerCase().includes(_searchTT));
  _pgRender('tt', ttList, 'tt-table', 'tt-pgctrl', tt=>`<tr>
    <td><span class="badge bd-blue">${tt.id}</span></td>
    <td style="color:var(--red);font-weight:600">${tt.nguoiTraTen||nameMap[tt.nguoiTraID]}</td>
    <td style="color:var(--green);font-weight:600">${tt.nguoiNhanTen||nameMap[tt.nguoiNhanID]}</td>
    <td class="c-neu">${fVND(tt.soTien)}</td><td class="c-mut">${tt.ngayTao}</td>
    <td><div class="action-btns"><button class="btn-icon edit" onclick="moSuaTT('${tt.id}')"><i class="ri-edit-line"></i></button><button class="btn-icon del" onclick="xoaPhieu('TT','${tt.id}')"><i class="ri-delete-bin-line"></i></button></div></td></tr>`,
  '<div class="empty"><span><i class="ri-bank-card-line"></i></span>Chưa có lịch sử.</div>');
}


// ══════════════════════════════════════════════════════
//  PAGINATION
// ══════════════════════════════════════════════════════
var _pgState={};
function _pgKey(k){if(!_pgState[k])_pgState[k]={page:1,size:10};return _pgState[k];}
function _pgRender(key,arr,tbodyId,ctrlId,rowFn,emptyHtml){
  const st=_pgKey(key), total=arr.length, maxP=Math.max(1,Math.ceil(total/st.size));
  if(st.page>maxP) st.page=maxP;
  const slice=arr.slice((st.page-1)*st.size, st.page*st.size);
  document.getElementById(tbodyId).innerHTML=slice.length?slice.map(rowFn).join(''):`<tr><td colspan="20">${emptyHtml}</td></tr>`;
  const ctrl=document.getElementById(ctrlId); if(!ctrl) return;
  if(!total){ctrl.innerHTML='';return;}
  const s=(st.page-1)*st.size+1, e=Math.min(st.page*st.size,total);
  const p=st.page, lo=Math.max(1,Math.min(maxP-4,p-2)), hi=Math.min(maxP,lo+4);
  let pages=lo>1?`<button class="pg-btn" onclick="_pgGo('${key}',1)">«</button>`:'';
  for(let i=lo;i<=hi;i++) pages+=`<button class="pg-btn${i===p?' active':''}" onclick="_pgGo('${key}',${i})">${i}</button>`;
  if(hi<maxP) pages+=`<button class="pg-btn" onclick="_pgGo('${key}',${maxP})">»</button>`;
  ctrl.innerHTML=`<div class="pg-size"><span>Hiển thị</span><select onchange="_pgSize('${key}',this.value)">${[10,20,30].map(n=>`<option value="${n}"${st.size===n?' selected':''}>${n}</option>`).join('')}</select><span>/ trang</span></div><div class="pg-info">${s}–${e} / ${total} bản ghi</div><div class="pg-btns"><button class="pg-btn" onclick="_pgGo('${key}',${p-1})" ${p<=1?'disabled':''}>‹</button>${pages}<button class="pg-btn" onclick="_pgGo('${key}',${p+1})" ${p>=maxP?'disabled':''}>›</button></div>`;
}
function _pgGo(k,p){_pgKey(k).page=p;if(D)renderAll(D);}
function _pgSize(k,sz){const st=_pgKey(k);st.size=Number(sz);st.page=1;if(D)renderAll(D);}

// ══════════════════════════════════════════════════════
//  DROPDOWN & PARTS
// ══════════════════════════════════════════════════════
function fillDrops(d) {
  const opt=nv=>`<option value="${nv.id}">${nv.hoTen}${dangLam(nv)?'':' (đã nghỉ)'}</option>`;
  // Form TẠO MỚI: chỉ nhân viên đang làm
  const optsMoi=dsDangLam(d.nhanVien).map(opt).join('');
  // Form SỬA bản ghi cũ: giữ đủ mọi người, nếu không sẽ mất người ứng/người trả của phiếu cũ
  const optsTatCa=d.nhanVien.map(opt).join('');
  ['pc-nguoiung','nq-nv','tt-tra','tt-nhan'].forEach(id=>_setOpts(id,optsMoi));
  ['epc-nguoiung','enq-nv','ett-tra','ett-nhan'].forEach(id=>_setOpts(id,optsTatCa));
  rebuildPartList();
}
function _setOpts(id,opts){
  const el=document.getElementById(id); if(!el) return;
  const cur=el.value;
  el.innerHTML='<option value="">— Chọn —</option>'+opts;
  if(cur) el.value=cur;
}
function rebuildPartList() {
  if (!D) return;
  const c=document.getElementById('pc-parts'); if(!c) return;
  c.innerHTML=dsDangLam(D.nhanVien).map(nv=>{
    const dis=nv.id===currentPayerID;
    const avHtml=`<div class="part-av" style="background:${bgForId(nv.id)};color:#f0d080">${nv.avatarFileID?`<img src="${nv.avatarFileID}" style="width:100%;height:100%;object-fit:cover" onerror="this.style.display='none'">`:initial(nv.hoTen)}</div>`;
    return `<div class="part-row${dis?' disabled-row':''}" id="prow-${nv.id}" onclick="togglePart('${nv.id}')">${avHtml}<div class="part-name">${nv.hoTen}</div>${dis?'<span class="part-tag">Người ứng</span>':''}<input type="text" inputmode="numeric" autocomplete="off" class="part-amt" id="amt-${nv.id}" placeholder="0" disabled oninput="fmtMoneyInput(this);updateSplitSummary()" onclick="event.stopPropagation()"><div class="part-check" id="pcheck-${nv.id}"></div></div>`;
  }).join('');
}

function onPayerChange(){ currentPayerID=document.getElementById('pc-nguoiung').value; rebuildPartList(); updateSplitSummary(); }
function togglePart(id){
  if(id===currentPayerID) return;
  const row=document.getElementById('prow-'+id),check=document.getElementById('pcheck-'+id),amt=document.getElementById('amt-'+id);
  const on=row.classList.contains('on');
  if(on){row.classList.remove('on');check.textContent='';if(amt){amt.value='';amt.disabled=true;}}
  else{row.classList.add('on');check.textContent='✓';if(amt)amt.disabled=(splitMode==='even');}
  if(splitMode==='even') recalcEven(); updateSplitSummary();
}
function setSplitMode(m){
  splitMode=m;
  document.getElementById('split-even-btn').classList.toggle('on',m==='even');
  document.getElementById('split-custom-btn').classList.toggle('on',m==='custom');
  if(D) D.nhanVien.forEach(nv=>{
    const amt=document.getElementById('amt-'+nv.id); if(!amt) return;
    const on=document.getElementById('prow-'+nv.id)?.classList.contains('on');
    amt.disabled=m==='even'||!on;
  });
  if(m==='even') recalcEven(); updateSplitSummary();
}
function onTotalChange(){ if(splitMode==='even') recalcEven(); updateSplitSummary(); }
/* Ô tiền dạng chữ: tự chèn dấu "." ngăn hàng nghìn khi gõ, giữ đúng vị trí con trỏ */
function parseMoney(v){ return Number(String(v==null?'':v).replace(/\D/g,''))||0; }      // "120.000" → 120000
function fmtDots(n){ n=Math.round(+n||0); return n ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g,'.') : ''; }  // 120000 → "120.000"
function moneyVal(id){ const el=document.getElementById(id); return el ? parseMoney(el.value) : 0; }
function fmtMoneyInput(el){
  const pos=el.selectionStart==null?el.value.length:el.selectionStart;
  const before=el.value.slice(0,pos).replace(/\D/g,'').length;      // số chữ số đứng trước con trỏ
  const digits=el.value.replace(/\D/g,'').replace(/^0+(?=\d)/,'').slice(0,13);
  el.value = digits ? digits.replace(/\B(?=(\d{3})+(?!\d))/g,'.') : '';
  let i=0, n=0; while(i<el.value.length && n<before){ if(/\d/.test(el.value[i])) n++; i++; }
  try { el.setSelectionRange(i,i); } catch(e){}
}

function recalcEven(){
  if(!D) return;
  const total=moneyVal('pc-sotien');
  const sel=D.nhanVien.filter(nv=>document.getElementById('prow-'+nv.id)?.classList.contains('on'));
  if(!sel.length||!total) return;
  const each=Math.round(total/sel.length), last=total-each*(sel.length-1);
  sel.forEach((nv,i)=>{ const a=document.getElementById('amt-'+nv.id); if(a) a.value=fmtDots(i===sel.length-1?last:each); });
}
function updateSplitSummary(){
  const sv=document.getElementById('split-summary');
  const total=moneyVal('pc-sotien');
  if(!D||!total){sv.style.display='none';return;}
  const sel=D.nhanVien.filter(nv=>document.getElementById('prow-'+nv.id)?.classList.contains('on'));
  if(!sel.length){sv.style.display='none';return;}
  if(splitMode==='even'){sv.style.display='block';sv.className='split-summary ok';sv.innerHTML=`<i class="ri-group-line"></i> ${sel.length} người tham gia — mỗi người chịu ${fVND(Math.round(total/sel.length))}`;return;}
  const sum=sel.reduce((s,nv)=>{const a=document.getElementById('amt-'+nv.id);return s+parseMoney(a?.value);},0);
  sv.style.display='block';
  const diff=total-sum;
  if(Math.abs(diff)<1){sv.className='split-summary ok';sv.innerHTML='<i class="ri-checkbox-circle-line"></i> Tổng khớp: '+fVND(total);}
  else if(diff>0){sv.className='split-summary warn';sv.innerHTML='<i class="ri-alert-line"></i> Còn thiếu '+fVND(diff);}
  else{sv.className='split-summary warn';sv.innerHTML='<i class="ri-alert-line"></i> Vượt quá '+fVND(-diff);}
}
function selectAllParts(){
  if(!D) return;
  D.nhanVien.forEach(nv=>{
    if(nv.id===currentPayerID) return;
    document.getElementById('prow-'+nv.id)?.classList.add('on');
    const check=document.getElementById('pcheck-'+nv.id); if(check) check.textContent='✓';
    const amt=document.getElementById('amt-'+nv.id); if(amt) amt.disabled=(splitMode==='even');
  });
  if(splitMode==='even') recalcEven(); updateSplitSummary();
}
function clearAllParts(){
  if(!D) return;
  D.nhanVien.forEach(nv=>{
    document.getElementById('prow-'+nv.id)?.classList.remove('on');
    const check=document.getElementById('pcheck-'+nv.id); if(check) check.textContent='';
    const amt=document.getElementById('amt-'+nv.id); if(amt){amt.value='';amt.disabled=true;}
  });
  updateSplitSummary();
}

// ── RESET FORM ─────────────────────────────────────────
function resetPCForm(){
  document.querySelectorAll('.mota-chip').forEach(c=>c.classList.remove('on'));
  document.getElementById('pc-mota').value=''; document.getElementById('pc-mota').style.display='none';
  document.getElementById('pc-sotien').value=''; document.getElementById('pc-ngay').value='';
  document.getElementById('pc-nguoiung').value=''; document.getElementById('pc-ghichu').value='';
  const pcMoney=document.getElementById('pc-money'); if(pcMoney) pcMoney.textContent='';   // form mới không còn ô này
  currentPayerID=''; document.getElementById('split-summary').style.display='none'; clearAllParts();
}
function chonModule(el,ten){
  document.querySelectorAll('.mota-chip').forEach(c=>c.classList.remove('on')); el.classList.add('on');
  const inp=document.getElementById('pc-mota');
  if(ten==='Khác'){inp.style.display='block';inp.value='';inp.placeholder='Nhập mô tả tùy chọn...';inp.focus();}
  else{inp.style.display='none';inp.value=ten;}
}

// ══════════════════════════════════════════════════════
//  UI HELPERS
// ══════════════════════════════════════════════════════
function gotoPage(name,el){
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.sb-item').forEach(b=>b.classList.remove('active'));
  document.getElementById('page-'+name).classList.add('active');
  if(el) el.classList.add('active');
  else document.querySelectorAll('.sb-item').forEach(b=>{ if((b.getAttribute('onclick')||'').includes("'"+name+"'")) b.classList.add('active'); });
  document.querySelector('.sidebar').classList.remove('open');
  requestAnimationFrame(()=>_animatePage(name));
}
function openModal(id){
  const overlay=document.getElementById(id);
  overlay.classList.add('open');
  document.body.style.overflow='hidden';
  overlay.querySelectorAll('.is-invalid').forEach(el=>el.classList.remove('is-invalid','shake'));   // mở lại form → sạch viền đỏ cũ
  _animateModalIn(overlay);
}
function closeModal(id){
  const overlay=document.getElementById(id);
  if(window._closeDatePicker) window._closeDatePicker();
  if(window._closeCustomSelect) window._closeCustomSelect();
  overlay.classList.remove('open');
  document.body.style.overflow='';
  overlay.querySelectorAll('[data-md-anim]').forEach(el=>{ el.style.animation=''; el.removeAttribute('data-md-anim'); });
}

// Custom confirm dialog — thay thế window.confirm()
let _confirmResolve = null;
// opts (tùy chọn): {title, okLabel, okClass, icon, iconColor} — bỏ trống thì giữ nguyên hành vi cũ
function showConfirm(msg, type, opts) {
  return new Promise(resolve => {
    document.getElementById('confirm-msg').innerHTML = msg.replace(/\n/g,'<br>');
    const isRestore = type === 'restore';
    const icon    = document.getElementById('confirm-icon');
    const iconI   = document.getElementById('confirm-icon-i');
    const title   = document.getElementById('confirm-title');
    const okBtn   = document.getElementById('confirm-ok-btn');
    if (isRestore) {
      icon.style.background  = 'rgba(16,185,129,.1)';
      icon.style.border      = '2px solid rgba(16,185,129,.3)';
      icon.style.color       = '#059669';
      iconI.className        = 'ri-refresh-line';
      title.textContent      = 'Xác nhận khôi phục';
      okBtn.className        = 'btn btn-green';
      okBtn.innerHTML        = '<i class="ri-refresh-line"></i> Khôi phục';
    } else {
      icon.style.background  = 'rgba(239,68,68,.1)';
      icon.style.border      = '2px solid rgba(239,68,68,.22)';
      icon.style.color       = '#ef4444';
      iconI.className        = 'ri-error-warning-line';
      title.textContent      = 'Xác nhận thao tác';
      okBtn.className        = 'btn btn-red';
      okBtn.innerHTML        = '<i class="ri-delete-bin-line"></i> Xóa';
    }
    if (opts) {
      if (opts.title)     title.textContent = opts.title;
      if (opts.icon)      iconI.className   = opts.icon;
      if (opts.iconColor)  icon.style.color      = opts.iconColor;
      if (opts.iconBg)     icon.style.background = opts.iconBg;
      if (opts.iconBorder) icon.style.border     = '2px solid ' + opts.iconBorder;
      if (opts.okClass)   okBtn.className   = opts.okClass;
      if (opts.okLabel)   okBtn.innerHTML   = opts.okLabel;
    }
    _confirmResolve = resolve;
    openModal('modal-confirm');
  });
}
function confirmOk() {
  closeModal('modal-confirm');
  if (_confirmResolve) { _confirmResolve(true); _confirmResolve = null; }
}
function confirmCancel() {
  closeModal('modal-confirm');
  if (_confirmResolve) { _confirmResolve(false); _confirmResolve = null; }
}
function _animateModalIn(overlay){
  const modal=overlay.querySelector('.modal,.qr-pay-box,.crop-modal');
  if(!modal) return;
  const head=modal.querySelector('.modal-head,.qr-pay-head,.crop-modal-head');
  const body=modal.querySelector('.modal-body,.qr-pay-body,.crop-canvas-wrap');
  const foot=modal.querySelector('.modal-foot,.qr-pay-foot,.crop-foot');
  const dirs=['mdFromLeft','mdFromRight'];
  function anim(el,kf,delay){ el.setAttribute('data-md-anim','1'); el.style.animation='none'; requestAnimationFrame(()=>{ el.style.animation=`${kf} .3s ease ${delay}ms both`; }); }
  if(head) anim(head,'mdFromTop',0);
  if(body){
    const items=body.querySelectorAll('.pc-col-h,.fgroup,.mota-modules,.split-toggle,.cb-actions-row,.detail-header,.detail-info-grid,.detail-section-title,.detail-part-row,.pay-item,.crop-controls,.crop-hint,.crop-preview-row');
    // Form 2 cột: cột trái trượt từ trái, cột phải trượt từ phải (so le theo thứ tự trong cột)
    const colIdx={main:0,split:0};
    items.forEach((el,i)=>{
      const col = el.closest('.pc-col-split') ? 'split' : el.closest('.pc-col-main') ? 'main' : '';
      if (col) anim(el, col==='split'?'mdFromRight':'mdFromLeft', (++colIdx[col])*55 + (col==='split'?80:0));
      else anim(el,dirs[i%2],(i+1)*55);
    });
  }
  if(foot) anim(foot,'mdFromBot',0);
}
/* ── Ô chưa điền đủ: rung + viền đỏ; tự hết đỏ khi người dùng sửa ô đó ──
   Nhận id hoặc phần tử. Select đã được thay bằng .csel-trigger thì đánh dấu ô hiển thị đó. */
function flagInvalid(targets){
  const els = (targets||[]).map(t=>{
    let el = typeof t==='string' ? document.getElementById(t) : t;
    if (el && el.tagName==='SELECT'){ const w=el.closest('.csel-wrap'); const tr=w&&w.querySelector('.csel-trigger'); if(tr) el=tr; }
    return el;
  }).filter(Boolean);
  els.forEach((el,i)=>{
    el.style.animation='';                        // bỏ animation inline của hiệu ứng mở modal (nếu có)
    el.classList.remove('shake'); void el.offsetWidth;
    el.classList.add('is-invalid','shake');
    el.style.setProperty('--shake-d', (i*60)+'ms');
    const clear=()=>{ el.classList.remove('is-invalid');['input','change','click'].forEach(ev=>el.removeEventListener(ev,clear)); };
    ['input','change','click'].forEach(ev=>el.addEventListener(ev,clear));
    // select gốc (ẩn) đổi giá trị → cũng gỡ đỏ cho ô hiển thị
    const sel = el.classList.contains('csel-trigger') && el.closest('.csel-wrap')?.querySelector('select');
    if (sel) sel.addEventListener('change',clear,{once:true});
    setTimeout(()=>el.classList.remove('shake'), 520 + i*60);
  });
  if (els[0]) els[0].scrollIntoView({block:'nearest',behavior:'smooth'});
}

function closeOnBg(e,id){ if(e.target===document.getElementById(id)) closeModal(id); }
function mAlert(_id,msg,ok){ toast(msg, ok!==false?'ok':'err'); }
function setLoading(btn,lbl){ btn.disabled=true; btn.innerHTML=lbl; }
function resetBtn(btn,lbl){ btn.disabled=false; btn.innerHTML=lbl; }
function updateMoneyDisplay(inputId,displayId){ const v=Number(document.getElementById(inputId).value)||0; const el=document.getElementById(displayId); if(el) el.textContent=v>0?fVND(v):''; }
function formatDateInput(el){ let v=el.value.replace(/\D/g,''); if(v.length>=5) v=v.slice(0,2)+'/'+v.slice(2,4)+'/'+v.slice(4,8); else if(v.length>=3) v=v.slice(0,2)+'/'+v.slice(2); el.value=v; }

// ══════════════════════════════════════════════════════
//  NOTIFICATIONS
// ══════════════════════════════════════════════════════
function toggleNotif(){
  const p=document.getElementById('notif-panel');
  p.classList.toggle('open');
  if(p.classList.contains('open')) document.getElementById('notif-dot').style.display='none';
}
document.addEventListener('click',function(e){
  const w=document.getElementById('notif-wrap');
  if(w && !w.contains(e.target)) document.getElementById('notif-panel').classList.remove('open');
});
// Tắt scroll wheel thay đổi giá trị input số
document.addEventListener('wheel', function() {
  if (document.activeElement.type === 'number') document.activeElement.blur();
});

document.addEventListener('click',function(e){
  const btn=e.target.closest('button,.btn,label.toggle-label');
  if(!btn||btn.disabled) return;
  btn.classList.remove('jelly-pop');
  void btn.offsetWidth;
  btn.classList.add('jelly-pop');
  btn.addEventListener('animationend',()=>btn.classList.remove('jelly-pop'),{once:true});
},true);

function renderNotif(d){
  const items=[];
  const nvMap={}; d.nhanVien.forEach(nv=>nvMap[nv.id]=nv);
  const today=new Date();
  const dayOfMonth=today.getDate();
  const lastDay=new Date(today.getFullYear(),today.getMonth()+1,0).getDate();

  // 1. Cuối tháng (từ ngày 25) → nhắc thanh toán
  if(dayOfMonth>=25){
    const daysLeft=lastDay-dayOfMonth;
    items.push({icon:'remind',emoji:'<i class="ri-alarm-warning-line"></i>',title:`Còn ${daysLeft} ngày cuối tháng — Nhắc mọi người thanh toán công nợ!`,time:'Hệ thống'});
  }

  // 2. Ai đang nợ
  d.soDuList.forEach(nv=>{
    if(nv.soDu<0) items.push({icon:'debt',emoji:'<i class="ri-money-dollar-circle-line"></i>',title:`${nv.hoTen} đang nợ ${fVND(-nv.soDu)}`,time:'Công nợ hiện tại'});
  });

  // 3. Thanh toán gần đây (5 gần nhất)
  d.thanhToanList.slice(0,5).forEach(tt=>{
    const tra=nvMap[tt.nguoiTraID]?.hoTen||tt.nguoiTraID;
    const nhan=nvMap[tt.nguoiNhanID]?.hoTen||tt.nguoiNhanID;
    items.push({icon:'pay',emoji:'<i class="ri-check-double-line"></i>',title:`${tra} đã thanh toán ${fVND(tt.soTien)} cho ${nhan}`,time:tt.ngayTao||''});
  });

  // 4. Nộp quỹ gần đây (5 gần nhất)
  d.quyChi.slice(0,5).forEach(q=>{
    const nv=nvMap[q.nhanVienID]?.hoTen||q.nhanVienID;
    items.push({icon:'fund',emoji:'<i class="ri-safe-2-line"></i>',title:`${nv} nộp quỹ ${fVND(q.soTien)}`,time:q.ngayNop||''});
  });

  // 5. Chi quỹ gần đây (3 gần nhất)
  d.chiQuyList.slice(0,3).forEach(c=>{
    items.push({icon:'fund',emoji:'<i class="ri-inbox-unarchive-line"></i>',title:`Chi quỹ: ${c.moTa} — ${fVND(c.soTien)}`,time:c.ngayTao||''});
  });

  const list=document.getElementById('notif-list');
  const dot=document.getElementById('notif-dot');
  const cnt=document.getElementById('notif-count');
  cnt.textContent=items.length;

  if(!items.length){
    list.innerHTML='<div class="notif-empty"><i class="ri-notification-off-line" style="font-size:22px;display:block;margin-bottom:6px"></i>Không có thông báo</div>';
    dot.style.display='none';
    return;
  }

  // Hiện chấm đỏ nếu panel đang đóng
  if(!document.getElementById('notif-panel').classList.contains('open')) dot.style.display='';

  list.innerHTML=items.map(n=>
    `<div class="notif-item"><div class="notif-icon ${n.icon}">${n.emoji}</div><div class="notif-body"><div class="ntitle">${n.title}</div><div class="ntime">${n.time}</div></div></div>`
  ).join('');
}

// ══════════════════════════════════════════════════════
//  CUSTOM SELECT ENGINE
// ══════════════════════════════════════════════════════
(function(){
  const _drop=document.createElement('div');
  _drop.className='csel-drop';
  document.body.appendChild(_drop);
  let _aTrig=null,_aSel=null;

  function _close(){
    _drop.classList.remove('open');
    if(_aTrig) _aTrig.classList.remove('active');
    _aTrig=null; _aSel=null;
  }
  function _pos(trig){
    const r=trig.getBoundingClientRect();
    const below=window.innerHeight-r.bottom>80||r.top<200;
    _drop.style.left=r.left+'px';
    _drop.style.width=r.width+'px';
    if(below){_drop.style.top=(r.bottom+4)+'px';_drop.style.bottom='auto';}
    else{_drop.style.bottom=(window.innerHeight-r.top+4)+'px';_drop.style.top='auto';}
  }
  function _build(sel){
    _drop.innerHTML=Array.from(sel.options).map((o,i)=>
      `<div class="csel-opt${sel.selectedIndex===i?' csel-sel':''}" data-v="${o.value}">${o.text}</div>`
    ).join('');
    _drop.querySelectorAll('.csel-opt').forEach(item=>{
      item.addEventListener('mousedown',e=>{
        e.preventDefault();
        _aSel.value=item.dataset.v;
        _aSel.dispatchEvent(new Event('change',{bubbles:true}));
        _close();
      });
    });
  }
  function _open(trig,sel){
    if(_aTrig===trig){_close();return;}
    _close();
    _pos(trig); _build(sel);
    _aTrig=trig; _aSel=sel;
    trig.classList.add('active');
    requestAnimationFrame(()=>_drop.classList.add('open'));
  }
  function _sync(trig,sel){
    const o=sel.options[sel.selectedIndex];
    trig.querySelector('.csel-val').textContent=o?o.text:'';
    trig.classList.toggle('csel-ph',!sel.value);
  }

  window._initCustomSelects=function(){
    document.querySelectorAll('.fgroup select:not([data-csel])').forEach(sel=>{
      sel.dataset.csel='1';
      const wrap=document.createElement('div');
      wrap.className='csel-wrap';
      sel.parentNode.insertBefore(wrap,sel);
      wrap.appendChild(sel);

      const trig=document.createElement('div');
      trig.className='csel-trigger csel-ph';
      trig.innerHTML='<span class="csel-val">— Chọn —</span><i class="ri-arrow-down-s-line csel-arrow"></i>';
      wrap.appendChild(trig);

      trig.addEventListener('mousedown',e=>{e.preventDefault();_open(trig,sel);});

      const pd=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value');
      Object.defineProperty(sel,'value',{
        get(){return pd.get.call(this);},
        set(v){pd.set.call(this,v);_sync(trig,this);},
        configurable:true
      });

      new MutationObserver(()=>{
        _sync(trig,sel);
        if(_aSel===sel) _close();
      }).observe(sel,{childList:true});

      _sync(trig,sel);
    });
  };

  document.addEventListener('mousedown',e=>{
    if(_aTrig&&!_drop.contains(e.target)&&!_aTrig.closest('.csel-wrap').contains(e.target)) _close();
  });
  window.addEventListener('scroll',_close,true);
  window.addEventListener('resize',_close);
  window._closeCustomSelect=_close;
})();
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',_initCustomSelects);
else _initCustomSelects();

// ══════════════════════════════════════════════════════
//  DATE PICKER ENGINE
// ══════════════════════════════════════════════════════
(function(){
  const MONTHS=['Tháng 1','Tháng 2','Tháng 3','Tháng 4','Tháng 5','Tháng 6','Tháng 7','Tháng 8','Tháng 9','Tháng 10','Tháng 11','Tháng 12'];
  const WDAYS=['T2','T3','T4','T5','T6','T7','CN'];
  const _cal=document.createElement('div');
  _cal.className='dpcal';
  document.body.appendChild(_cal);
  let _inp=null,_y=0,_m=0;

  function _parse(inp){
    const r=(inp.value||'').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if(!r) return null;
    const y=+r[3],m=+r[2]-1,d=+r[1];
    const dt=new Date(y,m,d);
    // loại ngày không tồn tại (31/02 → JS tự dồn sang 03/03)
    return dt.getFullYear()===y&&dt.getMonth()===m&&dt.getDate()===d?dt:null;
  }
  function _fmt(y,m,d){return String(d).padStart(2,'0')+'/'+String(m+1).padStart(2,'0')+'/'+y;}
  function _close(){_cal.classList.remove('open');_inp=null;}
  // Lịch luôn 6 hàng nên h cố định → vị trí chỉ phụ thuộc vào ô input,
  // đổi tháng bao nhiêu lần cũng đứng yên tại chỗ.
  function _pos(inp){
    const r=inp.getBoundingClientRect();
    const PAD=8,GAP=4;
    const h=_cal.offsetHeight||320,w=_cal.offsetWidth||284;
    const below=window.innerHeight-r.bottom-GAP-PAD;
    const above=r.top-GAP-PAD;
    let top=(below>=h||below>=above)?r.bottom+GAP:r.top-GAP-h;
    top=Math.max(PAD,Math.min(top,window.innerHeight-h-PAD));
    _cal.style.top=top+'px';
    _cal.style.bottom='auto';
    _cal.style.left=Math.max(PAD,Math.min(r.left,window.innerWidth-w-PAD))+'px';
  }
  function _render(){
    const td=new Date(),sel=_parse(_inp);
    const dim=new Date(_y,_m+1,0).getDate();
    const fd=(new Date(_y,_m,1).getDay()+6)%7;
    const todayStr=_fmt(td.getFullYear(),td.getMonth(),td.getDate());
    const yd=new Date(td);yd.setDate(td.getDate()-1);
    const ydStr=_fmt(yd.getFullYear(),yd.getMonth(),yd.getDate());
    let cells='';
    for(let i=0;i<fd;i++) cells+='<div></div>';
    for(let d=1;d<=dim;d++){
      const isT=td.getFullYear()===_y&&td.getMonth()===_m&&td.getDate()===d;
      const isS=sel&&sel.getFullYear()===_y&&sel.getMonth()===_m&&sel.getDate()===d;
      const isSun=new Date(_y,_m,d).getDay()===0;
      cells+=`<div class="dp-day${isT?' dp-today':''}${isS?' dp-sel':''}${isSun?' dp-sun':''}" data-d="${d}">${d}</div>`;
    }
    // Luôn đủ 6 hàng (42 ô): chiều cao lịch không đổi giữa các tháng
    // → đổi tháng không làm popup nhảy vị trí / lật trên-dưới
    for(let i=fd+dim;i<42;i++) cells+='<div></div>';
    _cal.innerHTML=`
      <div class="dp-quick">
        <button class="dp-qbtn" data-v="${todayStr}"><i class="ri-calendar-check-line"></i> Hôm nay</button>
        <button class="dp-qbtn" data-v="${ydStr}"><i class="ri-arrow-go-back-line"></i> Hôm qua</button>
      </div>
      <div class="dp-head">
        <button class="dp-nav" id="dp-pv"><i class="ri-arrow-left-s-line"></i></button>
        <span class="dp-title">${MONTHS[_m]}, ${_y}</span>
        <button class="dp-nav" id="dp-nx"><i class="ri-arrow-right-s-line"></i></button>
      </div>
      <div class="dp-grid">
        ${WDAYS.map(w=>`<div class="dp-wd">${w}</div>`).join('')}
        ${cells}
      </div>`;
    // KHÔNG gọi _pos() ở đây. Đổi tháng chỉ vẽ lại nội dung, tuyệt đối không
    // đụng tới vị trí — nếu tính lại, sai số chiều cao sẽ làm popup nhảy.
  }
  function _pick(v){
    if(!_inp) return;
    _inp.value=v;
    _inp.dispatchEvent(new Event('input',{bubbles:true}));
    _close();
  }
  // Delegate: _render() thay toàn bộ innerHTML nên không gắn listener lên node con
  _cal.addEventListener('mousedown',e=>{
    const nav=e.target.closest('.dp-nav');
    const day=e.target.closest('.dp-day');
    const qb=e.target.closest('.dp-qbtn');
    if(!nav&&!day&&!qb) return;
    e.preventDefault();
    if(nav){
      if(nav.id==='dp-pv'){if(--_m<0){_m=11;_y--;}}
      else{if(++_m>11){_m=0;_y++;}}
      _render();
      return;
    }
    _pick(day?_fmt(_y,_m,+day.dataset.d):qb.dataset.v);
  });
  function _open(inp){
    if(_inp===inp){_close();return;}
    _inp=inp;
    const d=_parse(inp)||new Date();
    _y=d.getFullYear();_m=d.getMonth();
    _render();      // vẽ nội dung trước để đo được chiều cao thật
    _pos(inp);      // định vị đúng MỘT lần cho cả phiên mở
    requestAnimationFrame(()=>_cal.classList.add('open'));
  }
  window._initDatePickers=function(){
    document.querySelectorAll('.fgroup input[placeholder="DD/MM/YYYY"]:not([data-dp])').forEach(inp=>{
      inp.dataset.dp='1';
      inp.setAttribute('autocomplete','off');
      inp.setAttribute('inputmode','numeric');
      const wrap=document.createElement('div');
      wrap.className='dp-wrap';
      inp.parentNode.insertBefore(wrap,inp);
      wrap.appendChild(inp);
      const icon=document.createElement('i');
      icon.className='ri-calendar-line dp-icon';
      wrap.appendChild(icon);
      icon.addEventListener('mousedown',e=>{e.preventDefault();_open(inp);inp.focus();});
      // focus: mở khi Tab tới. mousedown: mở lại khi ô ĐANG focus sẵn (chọn xong không mất focus nên focus không bắn lần 2)
      inp.addEventListener('focus',()=>{if(_inp!==inp)_open(inp);});
      inp.addEventListener('mousedown',()=>{if(_inp!==inp)_open(inp);});
    });
  };
  // capture phase: chạy TRƯỚC khi _render() thay innerHTML, lúc e.target còn nằm trong _cal
  document.addEventListener('mousedown',e=>{
    if(_inp&&!_cal.contains(e.target)&&e.target!==_inp&&!e.target.classList.contains('dp-icon')) _close();
  },true);
  // cuộn trong .modal-body: bám theo ô input thay vì đóng lịch
  window.addEventListener('scroll',()=>{
    if(!_inp) return;
    const r=_inp.getBoundingClientRect();
    if(r.bottom<0||r.top>window.innerHeight) _close();
    else _pos(_inp);
  },true);
  window.addEventListener('resize',()=>{if(_inp)_pos(_inp);});
  window.addEventListener('keydown',e=>{if(e.key==='Escape'&&_inp)_close();});
  window._closeDatePicker=_close;
})();
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',_initDatePickers);
else _initDatePickers();

function toast(msg,type){
  const w=document.getElementById('toast-wrap');
  const el=document.createElement('div');
  const colors={ok:'#2b8a57',err:'#c8323c',info:'#2c3a5c'};
  const icons={ok:'ri-checkbox-circle-line',err:'ri-close-circle-line',info:'ri-information-line'};
  const c=colors[type]||colors.info;
  el.style.cssText=`padding:12px 16px;border-radius:12px;font-size:13px;font-weight:600;display:flex;align-items:center;gap:10px;min-width:240px;max-width:340px;background:#fff;color:#0f172a;box-shadow:0 8px 32px rgba(0,0,0,.14),0 2px 8px rgba(0,0,0,.08);pointer-events:auto;animation:slideR .25s ease;border:1px solid #e2e8f0;border-left:4px solid ${c}`;
  const cleanMsg=msg.replace(/^[✅❌⚠️💸🔗📩🔔]+\s*/,'');
  el.innerHTML=`<i class="${icons[type]||icons.info}" style="font-size:18px;flex-shrink:0;color:${c}"></i><span>${cleanMsg}</span>`;
  w.appendChild(el);
  setTimeout(()=>{el.style.transition='opacity .28s,transform .28s';el.style.opacity='0';el.style.transform='translateX(8px)';setTimeout(()=>el.remove(),300);},3200);
}
