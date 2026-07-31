-- ══════════════════════════════════════════════════════
--  Thêm trạng thái làm việc cho nhân viên
--  Chạy 1 lần trong Supabase → SQL Editor
-- ══════════════════════════════════════════════════════

-- 1. Cột trạng thái: 'dang_lam' | 'da_nghi'
alter table public.nhan_vien
  add column if not exists trang_thai text not null default 'dang_lam';

-- 2. Ràng buộc giá trị hợp lệ
alter table public.nhan_vien
  drop constraint if exists nhan_vien_trang_thai_check;
alter table public.nhan_vien
  add constraint nhan_vien_trang_thai_check
  check (trang_thai in ('dang_lam', 'da_nghi'));

-- 3. Toàn bộ nhân viên hiện có = đang làm
update public.nhan_vien set trang_thai = 'dang_lam' where trang_thai is null;

-- 4. Chặn XÓA nhân viên ở tầng database — chỉ cho đổi trạng thái.
--    Giữ toàn vẹn dữ liệu: phiếu chi / thanh toán / quỹ cũ luôn còn tham chiếu hợp lệ.
create or replace function public.chan_xoa_nhan_vien()
returns trigger language plpgsql as $$
begin
  raise exception 'Không được xóa nhân viên. Hãy đổi trạng thái sang "Đã nghỉ việc".';
end;
$$;

drop trigger if exists trg_chan_xoa_nhan_vien on public.nhan_vien;
create trigger trg_chan_xoa_nhan_vien
  before delete on public.nhan_vien
  for each row execute function public.chan_xoa_nhan_vien();
