# img_meta — Xem, kiểm tra & sửa metadata ảnh

Chỉ cần **Python 3.8+** và **Pillow** (`pip install pillow`). Đọc HEIC thì cài thêm `pillow-heif` (không bắt buộc).

| Định dạng | Đọc | Ghi |
|---|---|---|
| JPEG, PNG, WEBP | ✔ | ✔ (ghi vào cấu trúc file, **không nén lại ảnh**, điểm ảnh giữ nguyên) |
| TIFF, HEIC, GIF, BMP… | ✔ | ✖ |

Tool đọc được: EXIF (IFD0, Exif, GPS, Interop, thumbnail), XMP, IPTC, ICC, JPEG comment, PNG text, cấu trúc segment/chunk, MD5/SHA-256, dữ liệu nằm sau phần kết thúc ảnh, dấu vết C2PA và ảnh AI.

## Dùng nhanh

```bash
python img_meta.py                         # menu tương tác (kéo-thả file vào là dùng)
python img_meta.py view anh.jpg            # xem toàn bộ   (--json, --full, --raw-xmp, -v)
python img_meta.py check anh.jpg           # kiểm tra riêng tư + dấu hiệu chỉnh sửa
python img_meta.py set anh.jpg Artist="Phi" XPTitle="Ảnh đẹp" Rating=5 ExposureTime=1/250
python img_meta.py delete anh.jpg Make Model BodySerialNumber
python img_meta.py gps anh.jpg 21.0285,105.8542 --alt 15     # hoặc --remove
python img_meta.py date anh.jpg "27/11/2026 14:30" --file-time
python img_meta.py date anh.jpg --shift +7h --offset +07:00
python img_meta.py comment anh.jpg "Ghi chú"                 # hoặc --remove
python img_meta.py xmp anh.jpg --export x.xml | --import x.xml | --remove
python img_meta.py strip "D:/Anh/*.jpg" -i                   # xoá sạch, giữ Orientation + ICC
python img_meta.py export anh.jpg meta.json                  # sửa JSON rồi:
python img_meta.py apply anh.jpg meta.json                   # (--merge = chỉ cập nhật tag có trong JSON)
python img_meta.py thumb anh.jpg                             # lưu thumbnail ẩn trong EXIF
python img_meta.py tags gps                                  # tra tên tag
```

**Lưu kết quả:** mặc định ghi ra file mới `<tên>_edited.<đuôi>`. `-o FILE` để chọn tên, `-i` ghi đè file gốc (tự tạo `.bak` lần đầu, `--no-backup` để bỏ qua). Trước khi lưu, tool luôn giải mã lại file để kiểm tra. Nếu kiểm tra lỗi thì không ghi gì cả.

**Tên tag:** dùng tên chuẩn (`Artist`, `DateTimeOriginal`…), mã hex (`0x013B`) hoặc kèm nhóm (`gps:GPSAltitude`). Gõ sai thì tool gợi ý tên gần đúng.
Giá trị: số hữu tỉ ghi dạng `1/250` hoặc `2.8`, nhiều giá trị cách nhau bằng dấu phẩy, bytes ghi dạng `hex:0a1b…`.
