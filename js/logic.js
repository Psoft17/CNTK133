// ══════════════════════════════════════════════════════
//  HELPERS
// ══════════════════════════════════════════════════════

// Tạo ID giống định dạng cũ
function genID(prefix) {
  const now = new Date();
  const pad = n => String(n).padStart(2,'0');
  return prefix
    + String(now.getFullYear()).slice(2) + pad(now.getMonth()+1)
    + pad(now.getDate()) + pad(now.getHours())
    + pad(now.getMinutes()) + pad(now.getSeconds())
    + String(Math.floor(Math.random()*100)).padStart(2,'0');
}

function todayStr() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}/${d.getFullYear()}`;
}

async function doSaveEmailNV(btn) {
  const nvID = document.getElementById('email-nv-id').value;
  const email = document.getElementById('email-nv-input').value.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return mAlert('email-nv-alert', '⚠️ Email không hợp lệ!', false);

  setLoading(btn, '<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error } = await sb.from('nhan_vien').update({ email: email || null }).eq('id', nvID);
  resetBtn(btn, '<i class="ri-check-line"></i> Lưu');
  if (error) return mAlert('email-nv-alert', '❌ ' + error.message, false);

  toast('✅ Đã cập nhật email nhận thông báo!', 'ok');
  closeModal('modal-email-nv');
}

// ══════════════════════════════════════════════════════
//  CRUD OPERATIONS
// ══════════════════════════════════════════════════════

async function doThemNV(btn) {
  const hoTen = document.getElementById('nv-hoten').value.trim();
  const email = document.getElementById('nv-email').value.trim();
  if (!hoTen) return mAlert('nv-alert','⚠️ Vui lòng nhập họ và tên!',false);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return mAlert('nv-alert','⚠️ Email không hợp lệ!',false);
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error } = await sb.from('nhan_vien').insert({ id: genID('NV'), ho_ten: hoTen, email: email || null });
  resetBtn(btn,'<i class="ri-check-line"></i> Thêm nhân viên');
  if (error) return mAlert('nv-alert','❌ '+error.message,false);
  document.getElementById('nv-hoten').value = '';
  document.getElementById('nv-email').value = '';
  closeModal('modal-nhanvien');
  toast('✅ Đã thêm "'+hoTen+'"!','ok');
}

// ── Trạng thái làm việc ───────────────────────────────
// Hệ thống KHÔNG cho xóa nhân viên: mọi phiếu chi / thanh toán / quỹ cũ đều
// tham chiếu tới id nhân viên, xóa đi là hỏng dữ liệu lịch sử. Thay vào đó
// chỉ bật/tắt trạng thái làm việc.
async function doiTrangThaiNV(nvID) {
  if (!D) return;
  const nv = D.nhanVien.find(n => n.id === nvID);
  if (!nv) return toast('❌ Không tìm thấy nhân viên!', 'err');

  const choNghi = dangLam(nv);   // đang làm → cho nghỉ, ngược lại → đi làm lại
  const soDu = (D.soDuList.find(n => n.id === nvID) || {}).soDu || 0;

  // Chưa cân bằng công nợ mà cho nghỉ thì người này biến mất khỏi form thanh toán
  // → không còn cách nào tất toán. Chặn lại từ đầu.
  if (choNghi && Math.abs(soDu) >= 1000) {
    const canNo = soDu < 0
      ? `còn nợ ${fVND(-soDu)}`
      : `còn được nhận lại ${fVND(soDu)}`;
    return toast(`⚠️ "${nv.hoTen}" ${canNo}. Hãy tất toán công nợ trước khi cho nghỉ việc!`, 'err');
  }

  const ok = await showConfirm(
    choNghi
      ? `Đánh dấu <b>${nv.hoTen}</b> đã nghỉ việc?\n\n• Toàn bộ phiếu chi, thanh toán, quỹ cũ vẫn giữ nguyên\n• Sẽ không còn xuất hiện trong form tạo phiếu chi, nộp quỹ và thanh toán\n• Có thể bật lại bất cứ lúc nào`
      : `Cho <b>${nv.hoTen}</b> đi làm lại?\n\nNhân viên sẽ xuất hiện trở lại trong các form tạo mới.`,
    choNghi ? 'delete' : 'restore',
    choNghi
      ? { title:'Xác nhận nghỉ việc', icon:'ri-user-unfollow-line',
          iconColor:'#e0912f', iconBg:'rgba(224,145,47,.1)', iconBorder:'rgba(224,145,47,.3)',
          okClass:'btn btn-gold', okLabel:'<i class="ri-user-unfollow-line"></i> Đã nghỉ việc' }
      : { title:'Xác nhận đi làm lại', icon:'ri-user-follow-line',
          okClass:'btn btn-green', okLabel:'<i class="ri-user-follow-line"></i> Đi làm lại' }
  );
  if (!ok) return;

  const { error } = await sb.from('nhan_vien')
    .update({ trang_thai: choNghi ? 'da_nghi' : 'dang_lam' })
    .eq('id', nvID);
  if (error) return toast('❌ ' + error.message, 'err');

  toast(choNghi ? `✅ "${nv.hoTen}" đã chuyển sang nghỉ việc.` : `✅ "${nv.hoTen}" đã đi làm lại!`, 'ok');
}

async function doTaoPC(btn) {
  let moTa = document.getElementById('pc-mota').value.trim();
  if (!moTa) {
    const chip = document.querySelector('.mota-chip.on');
    // Ưu tiên data-ten (nút giờ dùng icon <i>, không còn emoji đứng đầu chữ để cắt bỏ)
    if (chip) moTa = (chip.dataset.ten || chip.textContent.replace(/^[^ ]+ /,'')).trim();
  }
  const soTien = moneyVal('pc-sotien');          // ô hiển thị dạng 900.000 → lấy lại số
  const payer  = document.getElementById('pc-nguoiung').value;
  const ngay   = document.getElementById('pc-ngay').value.trim() || todayStr();
  const ghiChu = document.getElementById('pc-ghichu').value.trim();

  const dsChi = [];
  if (D) D.nhanVien.forEach(nv => {
    const row = document.getElementById('prow-'+nv.id);
    if (!row||!row.classList.contains('on')) return;
    const amt = document.getElementById('amt-'+nv.id);
    dsChi.push({ nvID: nv.id, soTien: parseMoney(amt?.value) });   // ô hiển thị dạng 120.000
  });

  // Kiểm tra hết một lượt → mọi ô thiếu/sai cùng rung + viền đỏ; thông báo lỗi đầu tiên
  const errs = [];
  if (!moTa) {
    const khac = document.querySelector('.mota-chip.on[data-ten="Khác"]');
    errs.push([khac ? 'pc-mota' : document.querySelector('#modal-phieuchi .mota-modules'), khac ? '⚠️ Nhập mô tả chi tiêu!' : '⚠️ Chọn loại chi tiêu!']);
  }
  if (!soTien||soTien<1000) errs.push(['pc-sotien','⚠️ Số tiền không hợp lệ!']);
  if (!payer) errs.push(['pc-nguoiung','⚠️ Chọn người ứng tiền!']);
  if (ngay && !/^\d{2}\/\d{2}\/\d{4}$/.test(ngay)) errs.push(['pc-ngay','⚠️ Ngày không đúng định dạng!']);
  if (!dsChi.length) errs.push(['pc-parts','⚠️ Chọn ít nhất 1 người tham gia!']);
  else if (splitMode==='custom' && soTien) {
    const sum = dsChi.reduce((s,x)=>s+x.soTien,0);
    if (Math.abs(sum-soTien)>1) errs.push(['pc-parts','⚠️ Tổng chia chưa khớp!']);
  }
  if (errs.length) {
    flagInvalid(errs.map(e=>e[0]));
    return mAlert('pc-alert', errs[0][1], false);
  }

  const moTaFull = ghiChu ? moTa+' · '+ghiChu : moTa;
  const pcID = genID('PC');
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');

  const { error: e1 } = await sb.from('phieu_chi').insert({
    id: pcID, mo_ta: moTaFull, so_tien_tong: soTien,
    nguoi_ung_id: payer, ngay_tao: ngay
  });
  if (e1) { resetBtn(btn,'<i class="ri-check-line"></i> Tạo phiếu chi'); return mAlert('pc-alert','❌ '+e1.message,false); }

  const rows = dsChi.map(x => ({ phieu_chi_id: pcID, nhan_vien_id: x.nvID, so_tien_chia: x.soTien }));
  const { error: e2 } = await sb.from('chi_tiet_phieu_chi').insert(rows);
  resetBtn(btn,'<i class="ri-check-line"></i> Tạo phiếu chi');
  if (e2) return mAlert('pc-alert','❌ '+e2.message,false);
  // Đã lưu xong → đóng form + báo trước, dọn form sau (lỗi khi dọn không được giữ form lại, tránh bấm gửi trùng)
  closeModal('modal-phieuchi');
  toast('✅ Tạo phiếu chi thành công!','ok');
  resetPCForm();
}

async function doNopQuy(btn) {
  const nvID   = document.getElementById('nq-nv').value;
  const soTien = Number(document.getElementById('nq-sotien').value);
  const moTa   = document.getElementById('nq-mota').value.trim();
  const ngay   = document.getElementById('nq-ngay').value.trim() || todayStr();
  if (!nvID) return mAlert('nq-alert','⚠️ Chọn nhân viên!',false);
  if (!soTien||soTien<1000) return mAlert('nq-alert','⚠️ Số tiền không hợp lệ!',false);
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error } = await sb.from('quy_nop').insert({ id: genID('NQ'), nhan_vien_id: nvID, so_tien: soTien, mo_ta: moTa||null, ngay_nop: ngay });
  resetBtn(btn,'<i class="ri-check-line"></i> Xác nhận nộp');
  if (error) return mAlert('nq-alert','❌ '+error.message,false);
  ['nq-sotien','nq-mota','nq-ngay'].forEach(id => document.getElementById(id).value='');
  document.getElementById('nq-nv').value='';
  closeModal('modal-nopquy');
  toast('✅ Nộp quỹ thành công!','ok');
}

async function doChiQuy(btn) {
  const moTa   = document.getElementById('cq-mota').value.trim();
  const soTien = Number(document.getElementById('cq-sotien').value);
  const ngay   = document.getElementById('cq-ngay').value.trim() || todayStr();
  if (!moTa) return mAlert('cq-alert','⚠️ Nhập mô tả!',false);
  if (!soTien||soTien<1000) return mAlert('cq-alert','⚠️ Số tiền không hợp lệ!',false);
  if (D && soTien > D.soDuQuy) return mAlert('cq-alert','⚠️ Vượt quá số dư quỹ ('+fVND(D.soDuQuy)+')!',false);
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error } = await sb.from('quy_chi').insert({ id: genID('CQ'), mo_ta: moTa, so_tien: soTien, ngay_tao: ngay });
  resetBtn(btn,'<i class="ri-check-line"></i> Ghi nhận chi');
  if (error) return mAlert('cq-alert','❌ '+error.message,false);
  ['cq-mota','cq-sotien','cq-ngay'].forEach(id => document.getElementById(id).value='');
  closeModal('modal-chiquy');
  toast('✅ Ghi nhận thành công!','ok');
}

async function confirmTT() {
  const btn = document.getElementById('qrtt-confirm-btn');
  btn.disabled=true; btn.innerHTML='<i class="ri-loader-4-line ri-spin"></i> Đang ghi...';
  const { error } = await sb.from('thanh_toan').insert({
    id: genID('TT'), nguoi_tra_id: ttPending.traID,
    nguoi_nhan_id: ttPending.nhanID, so_tien: ttPending.soTien,
    ngay_tao: todayStr()
  });
  btn.disabled=false; btn.innerHTML='<i class="ri-check-double-line"></i> Đã chuyển — Ghi nhận';
  if (error) return toast('❌ '+error.message,'err');
  closeQRTT();
  document.getElementById('tt-tra').value='';
  document.getElementById('tt-nhan').value='';
  document.getElementById('tt-sotien').value='';
  document.getElementById('tt-alert').innerHTML='';
  toast('✅ Ghi nhận thanh toán thành công!','ok');
}

// ── SỬA ──────────────────────────────────────────────
async function doSuaPC(btn) {
  const id       = document.getElementById('epc-id').value;
  const moTa     = document.getElementById('epc-mota').value.trim();
  const soTien   = Number(document.getElementById('epc-sotien').value);
  const nguoiUng = document.getElementById('epc-nguoiung').value;
  const ngay     = document.getElementById('epc-ngay').value.trim();
  if (!moTa||!soTien||!nguoiUng) return mAlert('epc-alert','⚠️ Vui lòng điền đầy đủ!',false);
  const parts = [];
  document.querySelectorAll('.epc-part-amt').forEach(inp => parts.push({ nvID: inp.dataset.nvid, soTien: Number(inp.value)||0 }));
  if (parts.length) {
    const sum = parts.reduce((s,p)=>s+p.soTien,0);
    if (Math.abs(sum-soTien)>1) return mAlert('epc-alert','⚠️ Tổng phân bổ chưa khớp!',false);
  }
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error: e1 } = await sb.from('phieu_chi').update({ mo_ta: moTa, so_tien_tong: soTien, nguoi_ung_id: nguoiUng, ngay_tao: ngay }).eq('id',id);
  if (e1) { resetBtn(btn,'<i class="ri-save-line"></i> Lưu thay đổi'); return mAlert('epc-alert','❌ '+e1.message,false); }
  if (parts.length) {
    await sb.from('chi_tiet_phieu_chi').delete().eq('phieu_chi_id',id);
    await sb.from('chi_tiet_phieu_chi').insert(parts.map(p=>({ phieu_chi_id: id, nhan_vien_id: p.nvID, so_tien_chia: p.soTien })));
  }
  resetBtn(btn,'<i class="ri-save-line"></i> Lưu thay đổi');
  toast('✅ Đã cập nhật!','ok'); closeModal('modal-edit-pc');
}

async function doSuaNQ(btn) {
  const id = document.getElementById('enq-id').value;
  const nvID = document.getElementById('enq-nv').value;
  const soTien = Number(document.getElementById('enq-sotien').value);
  const moTa = document.getElementById('enq-mota').value.trim();
  const ngay = document.getElementById('enq-ngay').value.trim();
  if (!nvID||!soTien) return mAlert('enq-alert','⚠️ Vui lòng điền đầy đủ!',false);
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error } = await sb.from('quy_nop').update({ nhan_vien_id: nvID, so_tien: soTien, mo_ta: moTa, ngay_nop: ngay }).eq('id',id);
  resetBtn(btn,'<i class="ri-save-line"></i> Lưu thay đổi');
  if (error) return mAlert('enq-alert','❌ '+error.message,false);
  toast('✅ Đã cập nhật!','ok'); closeModal('modal-edit-nq');
}

async function doSuaCQ(btn) {
  const id = document.getElementById('ecq-id').value;
  const moTa = document.getElementById('ecq-mota').value.trim();
  const soTien = Number(document.getElementById('ecq-sotien').value);
  const ngay = document.getElementById('ecq-ngay').value.trim();
  if (!moTa||!soTien) return mAlert('ecq-alert','⚠️ Vui lòng điền đầy đủ!',false);
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error } = await sb.from('quy_chi').update({ mo_ta: moTa, so_tien: soTien, ngay_tao: ngay }).eq('id',id);
  resetBtn(btn,'<i class="ri-save-line"></i> Lưu thay đổi');
  if (error) return mAlert('ecq-alert','❌ '+error.message,false);
  toast('✅ Đã cập nhật!','ok'); closeModal('modal-edit-cq');
}

async function doSuaTT(btn) {
  const id = document.getElementById('ett-id').value;
  const tra = document.getElementById('ett-tra').value;
  const nhan = document.getElementById('ett-nhan').value;
  const soTien = Number(document.getElementById('ett-sotien').value);
  const ngay = document.getElementById('ett-ngay').value.trim();
  if (!tra||!nhan||!soTien||tra===nhan) return mAlert('ett-alert','⚠️ Vui lòng kiểm tra lại!',false);
  setLoading(btn,'<i class="ri-loader-4-line ri-spin"></i> Đang lưu...');
  const { error } = await sb.from('thanh_toan').update({ nguoi_tra_id: tra, nguoi_nhan_id: nhan, so_tien: soTien, ngay_tao: ngay }).eq('id',id);
  resetBtn(btn,'<i class="ri-save-line"></i> Lưu thay đổi');
  if (error) return mAlert('ett-alert','❌ '+error.message,false);
  toast('✅ Đã cập nhật!','ok'); closeModal('modal-edit-tt');
}

// ── XÓA ──────────────────────────────────────────────
const _tableMap   = { PC:'phieu_chi', NQ:'quy_nop', CQ:'quy_chi', TT:'thanh_toan' };
const _labelMap   = { PC:'phiếu chi', NQ:'khoản nộp quỹ', CQ:'khoản chi quỹ', TT:'thanh toán' };
const _tenLoaiMap = { PC:'Phiếu Chi', NQ:'Nộp Quỹ', CQ:'Chi Quỹ', TT:'Thanh Toán' };

async function xoaPhieu(loai, id) {
  if (!await showConfirm('Xác nhận xóa '+_labelMap[loai]+' '+id+'?\nThao tác này không thể hoàn tác!')) return;

  // Lấy dữ liệu gốc trước khi xóa để ghi log
  const { data: rec } = await sb.from(_tableMap[loai]).select('*').eq('id', id).single();

  const { error } = await sb.from(_tableMap[loai]).delete().eq('id', id);
  if (error) return toast('❌ '+error.message, 'err');

  // Ghi log lịch sử xóa
  if (!rec) {
    toast('⚠️ Xóa thành công nhưng không lấy được dữ liệu gốc để ghi log', 'err');
  } else {
    const logData = _buildDeleteLog(loai, id, rec);
    console.log('[LSX] Insert data:', logData);
    const { error: logErr } = await sb.from('lich_su_xoa').insert(logData);
    if (logErr) {
      console.error('[LSX] Lỗi:', logErr);
      toast('⚠️ Ghi log thất bại: ' + logErr.message, 'err');
    }
  }

  toast('✅ Đã xóa!', 'ok');
}

function _buildDeleteLog(loai, id, rec) {
  const nvMap = D ? Object.fromEntries(D.nhanVien.map(nv => [nv.id, nv.hoTen])) : {};
  let moTa = '', soTien = 0, nguoiLienQuan = '', ngayGoc = '', dataObj = {};
  switch (loai) {
    case 'PC': {
      moTa = rec.mo_ta;
      soTien = rec.so_tien_tong;
      const nguoiUngTen = nvMap[rec.nguoi_ung_id] || rec.nguoi_ung_id;
      const chiTietRows = D ? (D.chiTietPhieuChi || []).filter(ct => ct.phieuChiID === id) : [];
      const thamGia = chiTietRows.map(ct => nvMap[ct.nhanVienID] || ct.nhanVienID);
      nguoiLienQuan = 'Người ứng: ' + nguoiUngTen
        + (thamGia.length ? '\nĐược ứng: ' + thamGia.join(', ') : '');
      ngayGoc = rec.ngay_tao;
      dataObj = {
        id: rec.id, mo_ta: rec.mo_ta, so_tien_tong: rec.so_tien_tong,
        nguoi_ung_id: rec.nguoi_ung_id, ngay_tao: rec.ngay_tao,
        chi_tiet: chiTietRows.map(ct => ({ nhan_vien_id: ct.nhanVienID, so_tien_chia: ct.soTienChia }))
      };
      break;
    }
    case 'NQ':
      moTa = rec.mo_ta || 'Nộp quỹ';
      soTien = rec.so_tien;
      nguoiLienQuan = 'Nhân viên: ' + (nvMap[rec.nhan_vien_id] || rec.nhan_vien_id);
      ngayGoc = rec.ngay_nop;
      dataObj = { id: rec.id, nhan_vien_id: rec.nhan_vien_id, so_tien: rec.so_tien, mo_ta: rec.mo_ta, ngay_nop: rec.ngay_nop };
      break;
    case 'CQ':
      moTa = rec.mo_ta;
      soTien = rec.so_tien;
      nguoiLienQuan = null;
      ngayGoc = rec.ngay_tao;
      dataObj = { id: rec.id, mo_ta: rec.mo_ta, so_tien: rec.so_tien, ngay_tao: rec.ngay_tao };
      break;
    case 'TT': {
      const nguoiTra  = nvMap[rec.nguoi_tra_id]  || rec.nguoi_tra_id;
      const nguoiNhan = nvMap[rec.nguoi_nhan_id] || rec.nguoi_nhan_id;
      moTa = nguoiTra + ' → ' + nguoiNhan;
      soTien = rec.so_tien;
      nguoiLienQuan = 'Người trả: ' + nguoiTra + '\nNgười nhận: ' + nguoiNhan;
      ngayGoc = rec.ngay_tao;
      dataObj = { id: rec.id, nguoi_tra_id: rec.nguoi_tra_id, nguoi_nhan_id: rec.nguoi_nhan_id, so_tien: rec.so_tien, ngay_tao: rec.ngay_tao };
      break;
    }
  }
  return {
    id: genID('LSX'),
    loai, ten_loai: _tenLoaiMap[loai],
    record_id: id, mo_ta: moTa,
    so_tien: soTien, nguoi_lien_quan: nguoiLienQuan || null,
    ngay_goc: ngayGoc || null,
    data_json: JSON.stringify(dataObj)
  };
}

async function khoiPhucPhieu(lsxId) {
  if (!D) return;
  const lsx = D.lichSuXoaList.find(x => x.id === lsxId);
  if (!lsx || !lsx.dataJson) return toast('❌ Không có dữ liệu để khôi phục!', 'err');
  const data = JSON.parse(lsx.dataJson);
  if (!await showConfirm('Khôi phục ' + lsx.tenLoai + ' ' + lsx.recordId + '?\nBản ghi sẽ được tạo lại với dữ liệu gốc.', 'restore')) return;

  // Kiểm tra trùng ID
  const { data: existing } = await sb.from(_tableMap[lsx.loai]).select('id').eq('id', data.id).maybeSingle();
  if (existing) return toast('❌ Bản ghi này đã tồn tại, không thể khôi phục!', 'err');

  let err;
  switch (lsx.loai) {
    case 'PC': {
      const { chi_tiet, ...pcData } = data;
      const { error: e1 } = await sb.from('phieu_chi').insert(pcData);
      if (e1) return toast('❌ ' + e1.message, 'err');
      if (chi_tiet && chi_tiet.length) {
        const rows = chi_tiet.map(ct => ({ phieu_chi_id: data.id, ...ct }));
        const { error: e2 } = await sb.from('chi_tiet_phieu_chi').insert(rows);
        err = e2;
      }
      break;
    }
    case 'NQ': { const { error } = await sb.from('quy_nop').insert(data);    err = error; break; }
    case 'CQ': { const { error } = await sb.from('quy_chi').insert(data);    err = error; break; }
    case 'TT': { const { error } = await sb.from('thanh_toan').insert(data); err = error; break; }
  }
  if (err) return toast('❌ ' + err.message, 'err');

  await sb.from('lich_su_xoa').delete().eq('id', lsxId);
  closeModal('modal-xoa-detail');
  toast('✅ Khôi phục thành công!', 'ok');
}

// ══════════════════════════════════════════════════════
//  UPLOAD ẢNH — Supabase Storage
// ══════════════════════════════════════════════════════
function triggerAvatarUpload(nvID) {
  currentUploadNvID = nvID;
  document.getElementById('avt-file-input').value='';
  document.getElementById('avt-file-input').click();
}
function triggerQRUpload(nvID) {
  currentQRNvID = nvID; currentUploadNvID = nvID;
  document.getElementById('qr-file-input').value='';
  document.getElementById('qr-file-input').click();
}
function onAvatarFileSelected(e) {
  const f = e.target.files[0];
  if (!f||!currentUploadNvID) return;
  if (!f.type.startsWith('image/')) return toast('⚠️ Chỉ chấp nhận file ảnh!','err');
  if (f.size > 5*1024*1024) return toast('⚠️ File quá lớn (tối đa 5MB)!','err');
  const r = new FileReader(); r.onload = e2 => cropOpen(e2.target.result, f.type, 'avatar'); r.readAsDataURL(f);
}
function onQRFileSelected(e) {
  const f = e.target.files[0];
  if (!f||!currentQRNvID) return;
  if (!f.type.startsWith('image/')) return toast('⚠️ Chỉ chấp nhận file ảnh!','err');
  if (f.size > 5*1024*1024) return toast('⚠️ File quá lớn (tối đa 5MB)!','err');
  const r = new FileReader(); r.onload = e2 => cropOpen(e2.target.result, f.type, 'qr'); r.readAsDataURL(f);
}

async function cropConfirm() {
  if (!_c.img) return;
  const btn = document.getElementById('crop-ok-btn');
  btn.disabled=true; btn.innerHTML='<i class="ri-loader-4-line ri-spin"></i> Đang upload...';

  const outSize = _c.mode === 'qr' ? 600 : 200;
  const srcX = Math.max(0, _c.srcCX - _c.srcR);
  const srcY = Math.max(0, _c.srcCY - _c.srcR);
  const srcW = Math.min(_c.img.width - srcX, _c.srcR*2);
  const srcH = Math.min(_c.img.height - srcY, _c.srcR*2);
  const out = document.createElement('canvas'); out.width=outSize; out.height=outSize;
  const ctx = out.getContext('2d');
  ctx.save();
  if (_c.mode !== 'qr') { ctx.beginPath(); ctx.arc(outSize/2,outSize/2,outSize/2,0,Math.PI*2); ctx.clip(); }
  ctx.drawImage(_c.img, srcX, srcY, srcW, srcH, 0, 0, outSize, outSize);
  ctx.restore();

  const mime = _c.mime==='image/png' ? 'image/png' : 'image/jpeg';
  const ext  = mime==='image/png' ? 'png' : 'jpg';
  const bucket = _c.mode==='qr' ? 'qrcodes' : 'avatars';
  const path   = `${currentUploadNvID}.${ext}`;

  // Canvas → Blob → Upload
  out.toBlob(async (blob) => {
    const { error: upErr } = await sb.storage.from(bucket).upload(path, blob, {
      contentType: mime, upsert: true
    });
    if (upErr) {
      btn.disabled=false; btn.innerHTML='<i class="ri-upload-cloud-2-line"></i> Xác nhận & Upload';
      return toast('❌ Upload thất bại: '+upErr.message,'err');
    }
    const { data: urlData } = sb.storage.from(bucket).getPublicUrl(path);
    const publicUrl = urlData.publicUrl + '?t=' + Date.now(); // cache-bust

    // Lưu URL vào nhan_vien
    const field = _c.mode==='qr' ? 'qr_url' : 'avatar_url';
    await sb.from('nhan_vien').update({ [field]: publicUrl }).eq('id', currentUploadNvID);

    btn.disabled=false; btn.innerHTML='<i class="ri-upload-cloud-2-line"></i> Xác nhận & Upload';
    closeCrop(); toast('Cập nhật ảnh thành công!','ok');
  }, mime, 0.93);
}

// ══════════════════════════════════════════════════════
//  BOOT
// ══════════════════════════════════════════════════════
(async function init() {
  const t0 = performance.now();
  try {
    D = await loadAllData();
    renderAll(D);
    document.getElementById('app-body').style.display='block';
    startRealtime();   // 🔥 WebSocket realtime
  } catch(err) {
    const gl = document.getElementById('global-loading');
    gl.style.display='block';
    gl.innerHTML=
      `<p style="color:var(--red);font-size:14px">⚠️ Lỗi kết nối Supabase:<br>${err.message}<br><br><small>Kiểm tra SUPABASE_URL và SUPABASE_ANON trong js/config.local.js.</small></p>`;
  }
  bootReveal(t0);   // Loader v3 → thanh menu dài ra → xóa lớp sơn cam
})();
