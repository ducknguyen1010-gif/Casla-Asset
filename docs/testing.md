# Kiểm thử CASLA

Chạy từ thư mục gốc sau khi chuẩn bị phụ thuộc theo [README](../README.md).

| Lệnh | Phạm vi |
| --- | --- |
| `npm run check:backend` | TypeScript và kiểm thử API |
| `npm run check:web` | TypeScript, Vitest và build Admin |
| `npm run check:portal` | TypeScript, Vitest và build Portal |
| `npm run check:mobile` | Flutter analyze và Flutter test |
| `npm run check` | Chạy lần lượt cả bốn nhóm |

Các lệnh check web tạo thư mục dist riêng. Để cập nhật bản backend phục vụ, dùng lệnh build tích hợp trong README.

## Kiểm tra trước khi bàn giao

1. Dùng dữ liệu giả lập hoặc môi trường thử. Mở web ở 375, 768, 1024 và 1440 px, kiểm tra nền sáng và tối. Tab và bảng rộng không được kéo tràn toàn trang.
2. Mở Đổi mật khẩu, Xuất báo cáo và In tem. Thử Tab, Shift+Tab, Escape và phím /. Đảm bảo trang nền không nhận thao tác khi hộp thoại mở và focus trở lại đúng nút sau khi đóng.
3. Kiểm tra [báo cáo](reports.md) với tài sản khớp, lệch, chưa kiểm, ngoài chứng từ và dòng đã xóa. Đổi nhà máy, kỳ, quý. Đối chiếu số liệu với Tổng quan và kiểm tra trạng thái lỗi, rỗng.
4. Lọc lý do, mở chi tiết, in PDF và xem trước tem QR nhiều trang. Kiểm tra Excel riêng với tùy chọn dòng đã xóa bật và tắt.
5. Trên Android/PDA, kiểm tra chữ gợi ý, quét liên tiếp, nhập tay, mất mạng, kết nối lại và đổi tài khoản. Xác nhận lịch sử đồng bộ thuộc đúng người, nhà máy và kỳ.

## Thay đổi sổ tài sản

Dùng MemoryStore hoặc sổ kiểm thử riêng cho các thao tác ghi. Tạo một dòng, đổi số lượng rồi đánh dấu xóa. Kiểm tra dòng gốc còn trong sổ, không xuất hiện lại ở quý sau khi gộp dữ liệu và không được tính là ngoài chứng từ. Kiểm tra tài khoản khác công ty, hai phiên cùng sửa và bộ lọc `asset.*` trong Nhật ký. Quét thử tem từ PDF bằng ứng dụng kiểm kê để kiểm tra mã và tên tiếng Việt.

## Khôi phục DataKK và tài sản

Trên sổ thử có hai dòng, đánh dấu xóa một tài sản ở Portal rồi đánh dấu cả sổ ở Admin. Kiểm tra danh sách đang dùng và bộ lọc kỳ trên Portal. Mục **Đã đánh dấu xóa** phải có hai mục, chỉ cho phép khôi phục sổ trước. Sau khi khôi phục sổ, chỉ dòng còn hiệu lực xuất hiện. Khôi phục tiếp tài sản, kiểm tra đủ hai dòng và các cột bổ sung. Đối chiếu người thực hiện, phiên bản và thời gian trong Nhật ký. Kiểm thử nhập lại file, yêu cầu trùng, quyền người dùng thường và lỗi ghi nhật ký bằng MemoryStore.

## Phạm vi xem và sửa chữa

Dùng dữ liệu mock. Đăng nhập Portal lần lượt bằng `NV671101`, `HCNS6711`, `IT6711` và quản trị viên. Nhân viên chỉ thấy tài sản đứng tên mình ở danh sách, tổng quan, lịch sử và số đếm từng kỳ. HCNS và IT chỉ thấy nhà máy 6711. Bằng IT, đổi một thiết bị sang sửa chữa, đang sử dụng rồi hủy phế, xác nhận lần đổi tiếp theo bị từ chối và nhật ký có đủ ba dòng `asset.repair`. Bằng HCNS, đổi người quản lý rồi kiểm tra tài khoản cũ và mới. `QLN6711` chỉ thấy tài sản của bốn nhân viên trong nhóm, `QLCT01` thấy năm nhà máy của hai công ty. Bằng `QLN6711`, bàn giao hai tài sản cho người trong nhóm, kiểm tra người nhận thấy thêm và nhật ký có `asset.transfer`. Trên app, một thiết bị từng tải cả sổ phải nhận bản đã lọc ở lần đồng bộ sau.

## Quét tem bằng camera Android Emulator

Dùng tem từ Portal cho một tài sản thử. Đặt mã QR vào vùng giữa ảnh camera, chừa nền trắng quanh mã. Chạy emulator với `-read-only -no-snapshot -camera-back imagefile:<đường dẫn ảnh>`. Vị trí và tỷ lệ ảnh có thể cần chỉnh theo khung xem trước của AVD.

Từ `mobile/`, build gói kiểm thử riêng với giá trị mong đợi trên tem.

```powershell
flutter build apk --debug --target=integration_test/portal_qr_test.dart --android-project-arg e2eIdSuffix=.qrtest --dart-define=QR_ASSET=TS001 --dart-define=QR_DEPARTMENT=BP01 "--dart-define=QR_NAME=Máy cắt"
```

Kiểm tra tên gói là `vn.casla.casla_asset.qrtest` trước khi cài lên emulator thử. Cấp quyền camera và mở `vn.casla.casla_asset.qrtest/vn.casla.casla_asset.MainActivity`. Kiểm tra log Flutter của lần chạy mới có `PORTAL_QR_CAMERA_OK` và `All tests passed!`. Bài thử dùng màn hình camera và bộ đọc tem của ứng dụng, không ghi giao dịch kiểm kê.

## Phân quyền

Kiểm tra màn hình tạo tài khoản yêu cầu chọn phạm vi. Khi sửa, xác nhận giữ đúng công ty cũ. Chuyển sang vai trò quản trị để kiểm tra cảnh báo quyền toàn hệ thống. Thử chọn nhiều dòng và mở **Đổi phạm vi công ty**. Trên dữ liệu thật chỉ xem trước, đóng cửa sổ mà không lưu nếu không được yêu cầu đổi quyền.

### Kiểm thử chức danh trên Supabase

- Chụp mã băm theo từng bảng của các dòng gốc trong `users`, `master_data`, `inventory_books`, `inventory_rows`. Không ghi dữ liệu gốc vào file kiểm thử. Tạo riêng ba tài khoản QA có vai trò hệ thống `user`, gán lần lượt `staff`, `specialist`, `manager` và cùng một nhà máy có chứng từ trong kỳ hiện tại.
- Kiểm tra Admin từ chối cả ba tài khoản, quản trị viên xem được ma trận và lịch sử. Kiểm tra Portal có đúng quyền tạo, sửa, đánh dấu xóa, xem trước QR và xuất báo cáo. Xác minh API từ chối nhà máy ngoài phạm vi. Trong Supabase, `access_policy.revision` phải tăng sau mỗi lần lưu và log mới không có `detail.policy`.
- Bài `mobile/integration_test/permissions_test.dart` dùng emulator, chỉ mở chứng từ để đọc. Tạo file JSON tạm ngoài repo với `API_BASE_URL` là `http://127.0.0.1:8787`, `E2E_PLANT`, `E2E_PLANT_NAME` và `E2E_ROLES` là chuỗi JSON mã hóa mảng ba đối tượng có `identifier`, `password`, `group`, `rights` (mảng quyền kỳ vọng). Dùng `adb reverse tcp:8787 tcp:8787`, build APK từ thư mục mobile bằng `flutter build apk --debug --target=integration_test/permissions_test.dart --android-project-arg e2eIdSuffix=.rbacqa --dart-define-from-file=<file.json>`. Chỉ cài gói `vn.casla.casla_asset.rbacqa`. Xác nhận có ba dòng `RBAC_ANDROID_OK` và toàn bộ bài thử qua.
- APK kiểm thử chứa thông tin tạm. Không phát hành. Khóa các tài khoản QA, đổi mật khẩu, xác nhận không còn phiên hoạt động, dọn file tạm và so sánh lại mã băm các dòng ban đầu.
