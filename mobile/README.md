# CASLA Asset · Ứng dụng kiểm kê

Khởi động [backend](../README.md) và chuẩn bị dữ liệu nhà máy trước khi đăng nhập. Từ thư mục `mobile`, chạy `flutter pub get` rồi chọn lệnh phù hợp.

| Môi trường | Lệnh |
| --- | --- |
| Máy ảo Android | `flutter run` với API mặc định `http://10.0.2.2:8787` |
| Android hoặc PDA cùng mạng | `flutter run --dart-define=API_BASE_URL=http://<IP-MAY-CHU>:8787` |
| Trình duyệt | Từ thư mục gốc chạy `npm run build:web`, mở `/web/` trên backend |

## Kiểm kê tại hiện trường

Chọn nhà máy và chứng từ, rà soát tab tài sản chưa kiểm, quét QR hoặc nhập mã ở tab kiểm kê. Kiểm tra số lượng, đơn vị và trạng thái trước khi lưu. Xem lại các dòng đã kiểm trong cùng chứng từ.

Khi mất mạng, kiểm tra dữ liệu đã tải trên thiết bị và theo dõi hàng đợi đồng bộ. Kết nối lại và xác nhận hàng đợi đã hết trước khi chốt số liệu. Tránh xóa dữ liệu ứng dụng khi còn bản ghi chưa gửi.

## Phát triển

Màu và kiểu điều khiển chung nằm trong [theme.dart](lib/src/ui/theme.dart). Các màn hình tài khoản dùng thêm [brand.dart](lib/src/ui/brand.dart). Xem [quy chuẩn CASLA](../design-system/qlts/MASTER.md) và [kiểm thử](../docs/testing.md). Kiểm tra máy quét, camera và khả năng đồng bộ trên thiết bị đích trước khi phát hành APK.
