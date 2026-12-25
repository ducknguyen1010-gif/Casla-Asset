# Portal · Báo cáo kiểm kê

Mở **Vận hành → Báo cáo**. Chọn công ty, nhà máy và kỳ hoặc quý trên thanh phạm vi. Chỉ các kỳ mà tài khoản có quyền xem và đã có dữ liệu mới tham gia báo cáo. Nếu vừa đồng bộ từ PDA, bấm tải lại.

## Tiến độ theo nhà máy

Mỗi dòng là một nhà máy có tài sản trong phạm vi. Đơn vị đếm là dòng tài sản theo nhà máy, chứng từ và mã tài sản. Một mã nằm trên hai chứng từ được tính hai dòng. Khi xem quý, mỗi dòng dùng kỳ gần nhất mà dòng đó xuất hiện.

| Chỉ tiêu | Cách tính |
| --- | --- |
| Sổ sách | Đã khớp + Chênh lệch + Chưa kiểm |
| Đã kiểm | Đã khớp + Chênh lệch |
| Tiến độ | Đã kiểm chia Sổ sách, làm tròn tới phần trăm nguyên |
| Ngoài CT | Có lượt kiểm còn hiệu lực nhưng không có dòng sổ tương ứng |

Ví dụ, nhà máy có 10 dòng sổ, trong đó 6 khớp, 2 lệch và 2 chưa kiểm. Tiến độ là 80%. Một tài sản ngoài chứng từ được báo riêng. Khi không có dòng sổ, cột tiến độ ghi “Không có sổ”.

## Cần đối soát

Lọc theo lý do rồi chọn mã tài sản để xem chi tiết. Bộ lọc này chỉ áp dụng cho danh sách đối soát.

- **Chưa kiểm kê** — chưa có lượt kiểm còn hiệu lực. Dấu “—” tránh nhầm với số lượng thực tế bằng 0.
- **Chênh lệch** — số thực tế trừ số sổ sách. Số âm là thiếu, số dương là thừa.
- **Ngoài chứng từ** — kiểm tra lại chứng từ và mã trước khi điều chỉnh. Nếu chỉ còn lượt đã xóa, dòng ngoài chứng từ không được tính.

## In và xuất dữ liệu

**In / Lưu PDF** mở hộp thoại in của trình duyệt cho cả hai bảng theo bộ lọc hiện tại. Chọn lưu PDF hoặc máy in.

**Xuất báo cáo** mở luồng Excel riêng theo kỳ, quý, năm hoặc khoảng kỳ. Kiểm tra công ty, nhà máy và tùy chọn bao gồm dòng đã xóa. Workbook có tổng hợp theo nhà máy và chi tiết BBKK gồm Plant, kỳ và 21 cột nghiệp vụ. Sheet chi tiết phản ánh các lượt ghi nhận, có thể gồm nhiều lần quét cùng một tài sản. Bộ lọc lý do đối soát trên màn hình không giới hạn file Excel.


## Đối chiếu Excel với màn hình

Mỗi dòng tổng hợp Excel là một cặp nhà máy và kỳ, kể cả sổ chưa có lượt kiểm. Khi chọn nhiều tháng, dòng tổng cộng cộng dồn từng kỳ. Không dùng tổng đó làm số tài sản duy nhất trong quý.

- Tổng SL sổ sách lấy từ DataKK, kể cả dòng chưa quét. Tổng SL kiểm kê lấy các lượt còn hiệu lực, có thể bao gồm hàng ngoài chứng từ. Cả hai loại trừ tài sản đã đánh dấu xóa trong sổ của kỳ.
- Lệch đã kiểm chỉ so sánh tài sản trong sổ có lượt kiểm. SL sổ chưa kiểm là phần đang chờ xác minh. Các tổng số lượng có thể gộp nhiều đơn vị tính, cần xem từng dòng khi đối soát.
- Số dòng và sheet chi tiết phản ánh lịch sử giao dịch. Tùy chọn dòng đã xóa điều khiển sheet chi tiết. Đánh dấu xóa một tài sản trên Portal không xóa giao dịch đã ghi nhận.
