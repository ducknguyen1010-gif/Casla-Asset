# Design System CASLA

Áp dụng cho Admin Web, Asset Portal và Flutter. Mục tiêu là đọc nhanh số liệu, nhận diện đúng nhà máy và thao tác an toàn khi kiểm kê. Giữ cấu trúc điều hướng quen thuộc của từng ứng dụng.

## Nguồn giá trị

Hai web nhập trực tiếp [casla.css](../casla.css). Flutter dùng [AppColors](../../mobile/lib/src/ui/theme.dart) và [brandFormTheme](../../mobile/lib/src/ui/brand.dart). Cập nhật cả hai nguồn khi thay nhận diện.

| Vai trò | Web | Flutter | Sáng | Tối trên web |
| --- | --- | --- | --- | --- |
| Nhận diện | `--navy` | brandNavy | #04165C | #04165C |
| Điểm nhấn | `--brand-gold` | brandGold | #D8BD95 | #D8BD95 |
| Hành động chính | `--accent` | primary | #123594 | #A4BEFF |
| Nền trang | `--canvas` | background | #F2F4F8 | #101624 |
| Bề mặt | `--surface` | surface | #FFFFFF | #192235 |
| Chữ chính | `--ink` | ink | #1B2B5B | #EDF1FF |
| Chữ phụ, gợi ý | `--muted` | muted, placeholder | #5B6478 | #B0BDD6 |
| Đường chia | `--line` | line | #DCE1EB | #364050 |

Web theo chế độ màu hệ điều hành. Flutter hiện dùng giao diện sáng. Dùng vàng cho chi tiết thương hiệu, dành màu trạng thái cho kết quả nghiệp vụ và luôn kèm chữ. Tem vật lý giữ màu nhận diện riêng. Chữ gợi ý trên trắng đạt khoảng 5,93:1.

## Bố cục và tương tác

- Dùng font hệ thống trên web và Roboto trên Flutter. Giữ dấu tiếng Việt khi xuống dòng. Căn cột số theo hàng đơn vị, dùng số có chiều rộng cố định, ghi rõ đơn vị tính.
- Dùng khoảng cách theo bội số 4 px. Ô nhập và nút chuẩn bo 8 px, khối nội dung web bo 12 px. Dùng viền mảnh giữa các vùng dữ liệu.
- Admin ưu tiên bảng và thao tác hàng loạt. Thanh bên màu nhận diện có logo CASLA và menu con khai báo tại `admin-web/src/lib/nav.ts`, mỗi trang một chức năng. Dưới hoặc bằng 960 px, menu thu vào nút Menu. Bảng rộng cuộn trong vùng riêng. Portal giữ bộ lọc công ty, nhà máy và thời gian phía trên nội dung. Dưới hoặc bằng 700 px, báo cáo chuyển hàng thành nhóm có nhãn.
- Trên PDA, ưu tiên thao tác quét và giữ focus ô nhập. Nút chính của theme Flutter cao tối thiểu 52 đơn vị logic. Không dùng chữ gợi ý thay cho nhãn.
- Hộp thoại web dùng `<dialog>` cùng [showDialog](../dialog.ts). Cung cấp tên truy cập, nút đóng và Escape. Khóa thao tác đóng khi yêu cầu đang xử lý. Kiểm tra focus trở lại nút mở và phím tắt không tác động trang nền.
- Hiển thị riêng trạng thái tải, lỗi và không có dữ liệu. Bản in phải giữ tiêu đề, phạm vi và điều kiện lọc, ẩn thanh điều hướng và nút.
- Trước khi bàn giao, thực hiện [kiểm tra giao diện](../../docs/testing.md).
