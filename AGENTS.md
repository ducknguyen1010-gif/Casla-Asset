# CASLA Asset Local

- Trao đổi và viết tài liệu bằng tiếng Việt. Nêu rõ giả định, dữ liệu thiếu, rủi ro và phần chưa kiểm chứng. Nếu plugin Ponytail đang bật, dùng chế độ Full trừ khi người dùng chọn khác.
- Đọc [README](README.md) trước khi thay đổi luồng vận hành. Thư mục gốc điều phối lệnh npm. Ba dự án Node cài phụ thuộc riêng, Flutter dùng pub.
- Với công việc UI, áp dụng [Taste Skill](.agents/skills/design-taste-frontend/SKILL.md) và [UI/UX Pro Max](.agents/skills/ui-ux-pro-max/SKILL.md). Dùng đường dẫn trong repo, ví dụ `python -B -X utf8 .agents/skills/ui-ux-pro-max/scripts/search.py "modal focus" --domain ux`. Dùng truy vấn chung, không đưa dữ liệu nội bộ vào tìm kiếm.
- Tuân theo [Design System CASLA](design-system/qlts/MASTER.md). Hai web dùng chung `design-system/casla.css` và `design-system/dialog.ts`. Đối chiếu Flutter tại `mobile/lib/src/ui/theme.dart`. Giữ hỗ trợ bàn phím, tiếng Việt, máy quét và bản in.
- `admin-web/src` quản trị danh mục, dữ liệu và người dùng. `asset-web/src` hiển thị dữ liệu theo phạm vi đã cấp. Dùng lại `lib/assets.ts` cho phép tính và [quy tắc báo cáo](docs/reports.md). Kiểm tra cả kỳ và quý khi thay đổi cách gộp.
- `backend/src` xử lý xác thực, phân quyền, đồng bộ và Excel. Duy trì kiểm tra quyền công ty phía máy chủ. Không ghi khóa, token hoặc mật khẩu vào mã, tài liệu và log. Không thay schema hay dữ liệu vận hành khi chỉ chỉnh UI.
- `mobile/lib` quản lý kiểm kê và đồng bộ. Bảo toàn dữ liệu chưa gửi khi đổi phiên, thiết bị hoặc kỳ.
- Sửa nguồn, tránh chỉnh tay `dist`, `backend/public/portal` và `backend/public/web`. Chạy [kiểm thử](docs/testing.md) phù hợp, bổ sung ca hồi quy khi thay đổi logic và báo rõ kết quả. Khi sửa phần dùng chung của web, kiểm tra cả Admin và Portal.

## Dữ liệu tài sản Portal

- Một tài sản gắn với nhà máy, kỳ, chứng từ và mã tài sản. Dùng phiên bản `updated_at` khi ghi để phát hiện xung đột. Giữ nội dung các cột bổ sung của DataKK.
- File nhập cho phép tối đa 30 cột. Phần tử thứ 31 dành cho cờ `DELETED` trên dòng tiêu đề (cả sổ) hoặc dòng tài sản (từng tài sản). Ba phần tử tiếp theo lưu thời điểm, người đánh dấu và độ dài ban đầu. Dùng `isArchived`, `markArchived` và `unmark`. Không xóa vật lý hoặc ghi đè dòng ẩn. Giữ riêng hai cấp đánh dấu khi khôi phục. Phân biệt cờ này với cờ xóa giao dịch kiểm kê.
- Kiểm tra quyền nhà máy và nhật ký `asset.create`, `asset.update`, `asset.repair`, `asset.transfer`, `asset.archive`, `asset.restore`, `book.archive` và `book.restore` trên backend. Chỉ Admin được xem danh sách đã đánh dấu và khôi phục. Dùng `commitBookChange` cho cập nhật sổ đã tồn tại. Thay đổi sổ và ghi log là hai lệnh Supabase, có hoàn tác theo phiên bản khi ghi log lỗi. Giữ kiểm thử xung đột và lỗi ghi.
- Cột `Người quản lý`, `Người sử dụng` và `Ngày cập nhật trạng thái` nằm trong 30 cột đầu, tìm theo tiêu đề. Đọc, ghi bằng `belongsTo`, `getNamed`, `setNamed` trong `backend/src/inventory/books.ts`. Trạng thái IT đặt sau lượt quét gần nhất sẽ thay trạng thái quét trên Portal.
- QR phải tương thích với `parseAssetQr` của Flutter. Kiểm tra UTF-8, nhãn từng dòng và vùng trắng quanh mã khi thay mẫu in.

## Quyền nghiệp vụ

- Giữ vai trò hệ thống tách khỏi chức danh. Xác thực từng API trong `backend/src/routes/inventory.ts` theo `accessFor` và phạm vi công ty giao với nhà máy. Đồng bộ các quyền với Admin, Portal và Flutter.
- Không có quyền `view_all` thì chỉ được nhận tài sản do mình hoặc người trong `people` quản lý, sử dụng. Bàn giao cần quyền `transfer`, không có `view_all` thì chỉ giao trong nhóm. Thêm chức danh hoặc quyền mới phải bổ sung `upgrade` trong `access.ts` để đọc được cấu hình cũ. Mọi API trả dòng sổ, giao dịch, ảnh hoặc số đếm phải qua `visibleBook`, `visibleRecords`. ETag của bản lọc phải khác ETag của sổ đầy đủ. Quyền `repair` chỉ đổi giữa đang sử dụng, sửa chữa và hủy phế.
- Chỉ đọc quyền hiệu lực từ `public.access_policy`. Ghi bằng RPC `save_access_policy` kèm nhật ký thay đổi, không lưu cấu hình vào `audit_log`. Dùng MemoryStore để kiểm thử thay đổi quyền, gồm gán hàng loạt, ngoại lệ, thu hồi khi đang đăng nhập và xung đột phiên bản.
