# CASLA Asset Local

Hệ thống kiểm kê tài sản gồm hai giao diện React, ứng dụng Flutter và API Node.js/Hono. Backend chạy trên máy nội bộ, dữ liệu nghiệp vụ lưu trên Supabase PostgreSQL. Máy chạy backend cần kết nối được đến Supabase.

| Thành phần | Công việc | Chạy từ thư mục gốc |
| --- | --- | --- |
| Backend | Phiên đăng nhập, phân quyền, sổ sách, đồng bộ, xuất Excel | `npm run dev:backend` |
| Admin Web | Người dùng, danh mục, nhập sổ, nhật ký, phát hành APK | `npm run dev:web` |
| Asset Portal | Tra cứu, in QR, đối soát và báo cáo | `npm run dev:portal` |
| Flutter | Kiểm kê trên điện thoại, PDA và trình duyệt | [Hướng dẫn mobile](mobile/README.md) |

## Cài đặt lần đầu

1. Cài Node.js và npm. Cài Flutter SDK nếu cần chạy ứng dụng kiểm kê. Dùng bản Node tương thích cả hai phiên bản Vite của dự án.
2. Tạo dự án Supabase. Với cơ sở dữ liệu mới, chạy [schema.sql](backend/supabase/schema.sql) rồi [access_policy.sql](backend/supabase/access_policy.sql) trong SQL Editor. Với cơ sở dữ liệu CASLA đã có schema cũ, chỉ cần chạy tệp thứ hai trước khi cập nhật backend.
3. Chạy các lệnh sau trong PowerShell.

```powershell
npm run setup
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
```

4. Trong `backend/.env`, điền `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY`. Đặt `JWT_SECRET` riêng và `DEFAULT_ADMIN_PASSWORD` trước lần khởi tạo đầu. Mã quản trị lấy từ `DEFAULT_ADMIN_ID`, mặc định là `admin`. Thay đổi biến khởi tạo không đổi mật khẩu tài khoản đã tồn tại.
5. Chạy `npm run dev:backend` và xem [health](http://127.0.0.1:8787/health). Chạy từng web trong cửa sổ terminal riêng. Mở [Admin](http://localhost:5173) hoặc [Portal](http://localhost:5174).

Chỉ lưu khóa dịch vụ ở backend. Backend mặc định lắng nghe trên `0.0.0.0:8787`. Đặt `HOST=127.0.0.1` khi chỉ dùng trên máy cá nhân. Giới hạn quyền truy cập tệp cấu hình và nhật ký. Đổi mật khẩu sau lần đăng nhập đầu.

## Phân quyền trên Admin

Menu bên trái chia theo năm nhóm: **Tài khoản**, **Danh mục**, **Sổ DataKK**, **Kiểm kê**, **Hệ thống**. Mỗi chức năng là một trang có địa chỉ riêng.

1. Vào **Tài khoản → Chức danh**. Chọn chức danh trong danh sách, đổi tên hoặc tick quyền, hoặc **Thêm chức danh**, **Xóa chức danh này**, rồi **Lưu thay đổi**. Không xóa được Nhân viên, Chưa gán và chức danh còn người dùng. Thay đổi áp dụng cho cả nhóm khi máy chủ nhận yêu cầu tiếp theo. Tải lại Portal hoặc đồng bộ danh mục trên app để cập nhật các nút.
2. Chọn nhiều dòng → **Gán chức danh**. Chọn nhóm và giữ nguyên phạm vi từng người hoặc chọn nhà máy chung. Lưu hàng loạt sẽ thay thế các ngoại lệ cũ của những người được chọn.
3. **Sửa tài khoản** đổi được chức danh, công ty, nhà máy và nhân viên phụ trách. Bấm chức danh dưới họ tên để xem quyền nhóm và quyền thực tế. Tick hoặc bỏ tick từng quyền để đặt ngoại lệ. Bấm **Bỏ quyền riêng** để trở về quyền nhóm. Đổi chức danh sẽ đặt lại ngoại lệ.
4. Bấm **Giao tài sản** ở dòng của một người, hoặc mở **Tài khoản → Giao tài sản**, để tick các tài sản người đó quản lý hoặc sử dụng.
5. Mở **Hệ thống → Nhật ký → Cập nhật phân quyền** để kiểm tra người thực hiện, tài khoản, chức danh, quyền và nhà máy.

| Nhóm | Quyền ban đầu |
| --- | --- |
| Nhân viên | Xem tài sản mình quản lý hoặc đang sử dụng, ghi kiểm kê |
| Chuyên viên | Xem toàn bộ tài sản nhà máy, kiểm kê, tạo, sửa, bàn giao tài sản và in tem QR |
| Quản lý nhóm | Xem tài sản của mình và của các nhân viên được chọn, bàn giao trong nhóm, kiểm kê |
| Quản lý nhà máy | Như Chuyên viên, thêm đánh dấu xóa tài sản và xuất báo cáo |
| Quản lý công ty | Như Quản lý nhà máy, phạm vi một hoặc nhiều công ty |
| IT | Xem toàn bộ tài sản nhà máy, cập nhật sửa chữa và hủy phế |
| Chưa gán | Giữ các quyền thao tác cũ nhưng chỉ trên tài sản mình đứng tên |

Vai trò hệ thống **Quản trị** luôn xem và thao tác trên toàn bộ tài sản. Gán bộ phận HCNS, quản lý tài sản vào nhóm Chuyên viên hoặc Quản lý nhà máy và chọn đúng nhà máy phụ trách. Để **Tất cả nhà máy trong phạm vi công ty** thì họ thấy mọi nhà máy của công ty đó. Người đi kiểm kê cho cả nhà máy cũng cần quyền **Xem toàn bộ tài sản nhà máy**, nếu không app chỉ tải tài sản họ đứng tên.

Cấu hình phân quyền lưu trước khi có nhóm IT được nâng cấp khi đọc: Chuyên viên và Quản lý được thêm quyền xem toàn nhà máy, các nhóm khác thì không. Cấu hình lưu trước khi có Quản lý nhóm và Quản lý công ty cũng được bổ sung hai nhóm này. Lần lưu tiếp theo trên Admin sẽ ghi cấu hình mới. Bản backend cũ không đọc được cấu hình mới và báo lỗi 500, nên phải cập nhật mã trên mọi máy dùng chung Supabase trước khi lưu.

Tài khoản tạo sau khi khởi tạo phân quyền mặc định là Nhân viên, kể cả khi nhập Excel. Tài khoản cũ chưa gán giữ nguyên quyền trước khi chuyển. Các chức danh độc lập, sửa một chức danh chỉ áp dụng cho chức danh đó. Bỏ quyền xem sẽ chặn mọi chức năng nghiệp vụ. Quyền ghi kiểm kê bao gồm đánh dấu xóa dòng kiểm kê, tách biệt với đánh dấu xóa tài sản DataKK.

**Sửa tài khoản** hoặc **Đổi phạm vi công ty** xác định giới hạn công ty. Với tất cả công ty, có thể tick nhà máy thuộc nhiều công ty. Các quyền áp dụng chung cho những nhà máy đã chọn. Danh sách trống sẽ chặn mọi nhà máy. Đổi công ty không tự mở rộng danh sách nhà máy được chọn trước đó. Kiểm tra cột `Company Code` khi nhập Excel vì ô trống có thể cấp mọi công ty.

Chỉ vai trò hệ thống **Quản trị** được truy cập Admin toàn hệ thống, gồm quản lý tài khoản, sổ, nhật ký và khôi phục. Giới hạn chức danh chỉ áp dụng cho tài khoản người dùng trên Portal và app. Người được xem vẫn có thể chụp màn hình hoặc dùng chức năng in của trình duyệt. Thiết bị ngoại tuyến giữ quyền đã tải gần nhất, máy chủ kiểm tra lại khi đồng bộ.

### Bảo toàn phân quyền

Bảng `public.access_policy` giữ ma trận, ngoại lệ, phạm vi và số phiên bản. Sao lưu bảng này cùng `users`. Hàm `save_access_policy` kiểm tra phiên bản và ghi sự kiện `access.update` trong cùng giao dịch. Nếu log lỗi, quyền không thay đổi. API backend từ chối xử lý nếu thiếu bản ghi cấu hình. Không cấp quyền truy cập bảng hoặc hàm này cho trình duyệt.

Tạm dừng chỉnh quyền khi chuyển phiên bản. Migration khởi tạo từ cấu hình cũ gần nhất nếu có và giữ nguyên log lịch sử. Chạy lại không ghi đè cấu hình đã chuyển. Khi đã vận hành, phục hồi từ bản sao bảng quyền nếu mất dữ liệu, không dùng nhật ký thay bản sao lưu.

## Quy trình kiểm kê

Trong **Admin → Danh mục**, dùng **Sửa** để đổi tên hoặc số lượng kiểm kê mặc định. Mã định danh, mã công ty và nhà máy của bộ phận được giữ cố định.

Khi **Xóa** hoặc **Nhập Excel**, hệ thống chặn bỏ nhà máy còn bộ phận, sổ, giao dịch hoặc quyền gán trực tiếp. Hệ thống cũng chặn bỏ trạng thái hoặc bộ phận còn gắn với tài sản trong DataKK hoặc giao dịch kiểm kê ở bất kỳ kỳ nào, kể cả dữ liệu đã đánh dấu xóa. Mã bộ phận được kiểm tra theo nhà máy. Nếu phát hiện liên kết, toàn bộ lần nhập bị từ chối và danh mục cũ được giữ nguyên.

1. Tại **Admin → Danh mục**, tạo nhà máy và trạng thái trước khi kiểm kê. Chọn nhà máy khi tạo bộ phận sử dụng. Sau đó nhập người dùng và gán phạm vi công ty. Nếu cần nhập hàng loạt, mở **Danh mục → Nhập danh mục** và kiểm tra bản xem trước. Khi lưu, ba sheet `DM Plant`, `DM Trạng thái`, `BP sử dụng` thay thế cả ba danh mục, kể cả các mục đã tạo trực tiếp.
2. Tải sheet `DataKK` theo nhà máy và kỳ `MMYY`. Ví dụ `1226` là tháng 12 năm 2026.
3. Trên ứng dụng kiểm kê, chọn đúng nhà máy, kỳ và chứng từ. Quét hoặc nhập mã, kiểm tra số lượng và trạng thái rồi đồng bộ.
4. Kiểm tra thiết bị còn dòng chờ gửi trong **Kiểm kê → Máy chưa gửi**. Portal chỉ phản ánh dữ liệu đã tới máy chủ.
5. Mở [Báo cáo và đối soát](docs/reports.md). Dùng bản in để rà soát và Excel BBKK để xem chi tiết lượt kiểm.

## Quản lý tài sản trên Portal

- Trong **Danh sách tài sản**, chọn **Tạo tài sản** rồi chọn đúng sổ nhà máy và kỳ. Nếu chưa có sổ, Admin cần nhập DataKK trước. Người dùng chỉ thao tác trong phạm vi công ty được cấp.
- Mở chi tiết để **Sửa tài sản** hoặc **Đánh dấu xóa**. Nhà máy, kỳ, chứng từ và mã tài sản là khóa liên kết lịch sử. Khi xem quý, kiểm tra kỹ kỳ hiển thị trong hộp thoại. Tài sản chỉ có lượt kiểm ngoài chứng từ cần được bổ sung vào sổ trước khi sửa.
- **Người quản lý** và **Người sử dụng** quyết định ai xem được tài sản. Nhập mã tài khoản trong **Sửa tài sản**, hoặc thêm cột `Mã người quản lý`, `Người sử dụng` (từ cột J trở đi) vào DataKK rồi nhập Excel. Ô ghi `NV001` hoặc `NV001 - Họ tên`. Tài sản chưa giao chỉ người có quyền xem toàn nhà máy thấy. Nếu file nhập không có cột này, hệ thống giữ người quản lý đã biết theo mã tài sản, lấy từ sổ đang có hoặc kỳ gần nhất trước đó. Khi đổi mã đăng nhập của một người, cần giao lại tài sản cho mã mới.
- Để giao hoặc chuyển nhiều tài sản từ người A sang người B, lọc theo người, tick tài sản rồi bấm **Giao, bàn giao**. Có thể đổi người quản lý, người sử dụng hoặc cả hai. Người nhận phải là tài khoản đang hoạt động trong công ty. Quản lý nhóm chỉ giao cho người trong nhóm. Việc chuyển có hiệu lực ngay, không cần người nhận xác nhận, và được ghi nhật ký. Nhập sổ bằng Excel cũng ghi từng tài sản bị đổi người so với sổ cũ hoặc kỳ trước. Chi tiết tài sản có mục **Lịch sử bàn giao**, gộp mọi kỳ của nhà máy.
- Đánh dấu xóa giữ dòng gốc và lịch sử quét. Không được tạo trùng mã đã đánh dấu trên cùng chứng từ. Admin tra **Nhật ký → Mọi thay đổi tài sản** theo mã tài sản để xem người thực hiện và dữ liệu trước, sau. Quản trị viên có thể khôi phục tài sản trong mục **Sổ DataKK → Đã đánh dấu xóa**.
- Chọn **In tem QR** trong Portal hoặc từ Admin để mở Portal ở tab mới. Đăng nhập Portal nếu cần, lọc theo phạm vi, chọn từng dòng hoặc tất cả kết quả rồi bấm **In tem** để xem trước. In ở tỷ lệ 100% và quét thử một tem trước khi in cả lô.
- Mã CT là mã công ty. QR chứa cả Mã BP dù mặt tem chỉ hiện tên bộ phận. Ngày lấy từ cột **Ngày đưa vào sử dụng** hoặc **Ngày đưa vào SD** trong 30 cột đầu của DataKK. Nếu thiếu ngày, mặt tem hiện dấu gạch ngang và dòng ngày trong QR để trống.

## Sửa chữa và hủy phế

1. Người dùng báo IT khi thiết bị hỏng. Việc báo diễn ra ngoài hệ thống.
2. Nếu phải giữ máy lâu, IT mở chi tiết tài sản trên Portal, chọn **Cập nhật sửa chữa** và đặt trạng thái sửa chữa.
3. Sửa xong và bàn giao lại thì đặt **Đang sử dụng**. Không sửa được thì đặt **Hủy phế**. IT không đổi lại được sau khi hủy phế, người có quyền sửa tài sản mới đổi được.

Danh mục cần có trạng thái mà tên chứa "Đang sử dụng", "sửa" (ví dụ `Đang sửa chữa`) và "Hủy" (ví dụ `Hủy phế`). Trạng thái áp dụng cho cả dòng, nên thiết bị cần theo dõi riêng phải có mã riêng. Mỗi lần đổi được ghi trong **Nhật ký → Mọi thay đổi tài sản**. Trạng thái nằm trong sổ của kỳ đang xem: khi nhập DataKK kỳ sau hoặc nhập lại sổ, trạng thái lấy theo file Excel.

## Đánh dấu xóa và khôi phục trong Admin

1. Trong **Dữ liệu & Xuất Excel**, chọn **Đánh dấu xóa** ở dòng DataKK đúng nhà máy và kỳ. Sổ sẽ ẩn khỏi danh sách đang dùng, các kỳ trên Portal và báo cáo tổng hợp Portal. Các giao dịch đã ghi nhận vẫn được lưu và có thể xuất BBKK từ Admin.
2. Mở **Đã đánh dấu xóa**. Lọc theo loại sổ hoặc tài sản. Tìm theo nhà máy, kỳ, chứng từ, mã, tên, bộ phận hoặc người đánh dấu.
3. Chọn **Khôi phục** và kiểm tra nhà máy, kỳ trước khi xác nhận. Khôi phục sổ chỉ mở lại các dòng còn hiệu lực trước khi ẩn. Với tài sản đã bị đánh dấu riêng, khôi phục sổ trước rồi khôi phục từng dòng cần dùng.
4. Trong **Nhật ký**, chọn **Mọi thay đổi DataKK** hoặc **Mọi thay đổi tài sản** để xem người thao tác, thời gian, đối tượng và trạng thái trước, sau. Dấu xóa tài sản từ phiên bản cũ có thể thiếu thông tin người đánh dấu và thời gian trên danh sách. Tra cứu nhật ký theo mã khi cần.
5. Khi nhập lại Excel, giữ đủ các tài sản còn hiệu lực và bỏ những dòng đã đánh dấu. Hệ thống giữ các dòng ẩn trong sổ. Nếu muốn dùng lại mã đã đánh dấu trên cùng chứng từ, hãy khôi phục dòng trước. Sổ đã đánh dấu phải được khôi phục trước khi nhập lại.

Chỉ có thể khôi phục dữ liệu còn trong hệ thống. Sổ từng bị xóa vật lý ở phiên bản trước cần lấy từ bản sao lưu hoặc file gốc.

## Chạy bản tích hợp

| Lệnh | Kết quả |
| --- | --- |
| `npm run build:portal` | Thay nội dung `backend/public/portal/`, truy cập [Portal](http://127.0.0.1:8787/portal/) |
| `npm run build:web` | Thay nội dung `backend/public/web/`, truy cập [Flutter Web](http://127.0.0.1:8787/web/) |
| `npm run start:backend` | Chạy API và phục vụ các bản build có sẵn |

Admin Web chạy riêng. Khi dùng thiết bị khác, thay địa chỉ loopback bằng địa chỉ máy chủ có thể truy cập từ thiết bị. Hai web hỗ trợ `VITE_API_BASE_URL` khi cần chỉ định API riêng.

Trên Windows, dùng `./scripts/start-background.ps1` và `./scripts/stop-background.ps1` để chạy hoặc dừng backend nền. Dùng `./scripts/install-startup.ps1` để tự chạy khi đăng nhập Windows, thêm `-Uninstall` để gỡ.

## Dữ liệu mock

`npm --prefix backend run seed:mock` nạp thêm 8 nhà máy, 130 tài khoản, 1.200 tài sản có ảnh và 4 kỳ kiểm kê vào Supabase trong `backend/.env`. Script chỉ bổ sung, không ghi đè dòng cũ, chạy lại không nhân đôi và dừng nếu danh mục có nhà máy lạ. Tài khoản mock dạng `NV671101`, `HCNS6711`, `IT6711`, `QLN6711` (quản lý nhóm 4 người), `QLCT01` (quản lý công ty 6710 và 6720), `QLCT02` (6730 và 6740) dùng chung mật khẩu đặt trong script, chỉ dùng cho môi trường thử. Nguồn và giấy phép ảnh nằm trong [SOURCES.md](backend/public/asset-images/SOURCES.md).

## Phát triển

- [Design System CASLA](design-system/qlts/MASTER.md)
- [Kiểm thử và kiểm tra giao diện](docs/testing.md)
- [Quy ước cho agent](AGENTS.md)
