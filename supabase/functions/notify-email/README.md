# Notify Email Function

Function nay gui email thong bao qua EmailJS khi du lieu trong cac bang chinh co thay doi.

## Bang duoc theo doi

- `nhan_vien`
- `phieu_chi`
- `thanh_toan`
- `quy_nop`
- `quy_chi`
- `lich_su_xoa`

Khong theo doi truc tiep `chi_tiet_phieu_chi` de tranh gui mail trung khi tao/sua phieu chi.

## Su kien

- `INSERT`: them moi
- `UPDATE`: chinh sua
- `DELETE`: xoa

## Secrets can cau hinh tren Supabase

```bash
supabase secrets set EMAILJS_SERVICE_ID="service_ht3bwki" --project-ref lhugrpvbdgllcyyanxcd
supabase secrets set EMAILJS_TEMPLATE_ID="template_44vt9qi" --project-ref lhugrpvbdgllcyyanxcd
supabase secrets set EMAILJS_PUBLIC_KEY="2-_ofzVYqFneMdZ67UsTh" --project-ref lhugrpvbdgllcyyanxcd
supabase secrets set MAIL_FROM_NAME="Cong No 133" --project-ref lhugrpvbdgllcyyanxcd
supabase secrets set APP_NAME="Cong No 133" --project-ref lhugrpvbdgllcyyanxcd
supabase secrets set APP_URL="https://cn133tko.vercel.app" --project-ref lhugrpvbdgllcyyanxcd
```

Neu dung PowerShell, chay tung dong rieng le.

## Deploy Edge Function

```bash
supabase functions deploy notify-email --project-ref lhugrpvbdgllcyyanxcd --no-verify-jwt
```

Neu webhook hien tai dang goi function cu ten `hyper-processor`, co 2 cach:

1. Doi URL webhook sang:

```text
https://lhugrpvbdgllcyyanxcd.supabase.co/functions/v1/notify-email
```

2. Hoac doi ten thu muc `notify-email` thanh `hyper-processor` truoc khi deploy.

## Cau hinh Database Webhook

Tao webhook rieng cho tung bang hoac mot webhook cho moi bang can theo doi.

- Method: `POST`
- URL: `https://lhugrpvbdgllcyyanxcd.supabase.co/functions/v1/notify-email`
- Events: bat `Insert`, `Update`, `Delete`
- Headers: giu mac dinh Supabase

## EmailJS Template

Template can co cac bien:

- `to_email`
- `to_name`
- `subject`
- `title`
- `summary`
- `details_html`
- `action_label`
- `table_label`
- `record_id`
- `event_color`
- `event_bg`
- `event_border`
- `app_name`
- `app_url`
- `from_name`

Dat truong To Email la `{{to_email}}`, Subject la `{{subject}}`.

Noi dung dep da co san trong file:

```text
supabase/functions/notify-email/emailjs-template.html
```

Copy toan bo noi dung file do vao HTML editor cua EmailJS template.
