import { ApiError, NetworkError } from './api';

const ERROR_TEXT: Record<string, string> = {
  invalid_credentials: 'Sai mã định danh hoặc mật khẩu, hoặc tài khoản đang bị khoá.',
  admin_only: 'Chỉ tài khoản quản trị mới đăng nhập được vào trang này.',
  forbidden: 'Bạn không có quyền thực hiện thao tác này.',
  session_invalid: 'Phiên đăng nhập đã kết thúc. Hãy đăng nhập lại.',
  invalid_people: 'Có nhân viên đã bị xóa hoặc khác công ty. Hãy chọn lại nhân viên phụ trách.',
  invalid_titles: 'Tên chức danh bị trùng, quá 50 chức danh hoặc thiếu chức danh mặc định.',
  access_conflict: 'Quyền đã thay đổi. Đóng cửa sổ và tải lại danh sách trước khi lưu.',
  password_conflict: 'Mật khẩu vừa được đổi ở một tab hoặc thao tác khác của bạn.',
  password_change_required: 'Bạn cần đổi mật khẩu tạm trước khi tiếp tục.',
  identifier_taken: 'Mã định danh này đã có người dùng khác sử dụng.',
  last_admin: 'Đây là quản trị viên cuối cùng còn hoạt động nên không thể hạ quyền, khoá hoặc xoá.',
  not_found: 'Không tìm thấy dữ liệu. Có thể nó đã bị xoá.',
  invalid_request: 'Dữ liệu gửi lên không hợp lệ.',
  duplicate_in_batch: 'Có mã định danh bị trùng trong cùng một lô.',
  record_not_found: 'Biên bản không có dòng kiểm kê này.',
  record_changed: 'Dòng kiểm kê vừa thay đổi. Hãy tải lại biên bản rồi thử lại.',
  payload_too_large: 'Dữ liệu gửi lên quá lớn.',
  internal: 'Máy chủ gặp lỗi. Hãy thử lại sau.',
  release_exists: 'Số build này đã được phát hành. Hãy dùng số build lớn hơn.',
  checksum_mismatch: 'File nhận được không khớp với file đã chọn. Hãy tải lên lại.',
};

export function describeError(error: unknown): string {
  if (error instanceof NetworkError) return `${error.message} Kiểm tra backend local đang chạy.`;
  if (error instanceof ApiError) {
    // The server names the people still holding the title.
    if (error.code === 'title_in_use') return `${error.message} Gán họ sang chức danh khác rồi mới xóa.`;
    const text = ERROR_TEXT[error.code] ?? `Lỗi ${error.status}: ${error.message}`;
    if (error.code === 'invalid_request' && Array.isArray(error.details)) {
      const fields = (error.details as { path?: string; message?: string }[])
        .map((issue) => `${issue.path || 'dữ liệu'}: ${issue.message ?? ''}`)
        .join('; ');
      return `${text} (${fields})`;
    }
    return text;
  }
  return error instanceof Error ? error.message : String(error);
}

export const ROLE_LABEL = { admin: 'Quản trị', user: 'Người dùng' } as const;

export const ACTION_LABEL: Record<string, string> = {
  'access.update': 'Cập nhật phân quyền',
  'auth.login': 'Đăng nhập',
  'auth.login_failed': 'Đăng nhập thất bại',
  'auth.logout': 'Đăng xuất',
  'user.create': 'Tạo người dùng',
  'user.update': 'Sửa người dùng',
  'user.disable': 'Khoá người dùng',
  'user.enable': 'Mở khoá người dùng',
  'user.delete': 'Xoá người dùng',
  'user.import': 'Import người dùng',
  'user.reset_password': 'Đặt lại mật khẩu',
  'user.password_changed': 'Tự đổi mật khẩu',
  'session.revoke': 'Thu hồi thiết bị',
  'app_release.publish': 'Phát hành bản app',
  'app_release.update': 'Sửa bản app',
  'app_release.delete': 'Xoá bản app',
  'inventory.write_accepted': 'Đã nhận lô kiểm kê',
  'inventory.queue_report': 'Hàng đợi trên thiết bị',
  'inventory.write_failed': 'Ghi dòng kiểm kê lỗi',
  'master_data.updated': 'Cập nhật danh mục',
  'asset.create': 'Tạo tài sản',
  'asset.update': 'Sửa tài sản',
  'asset.archive': 'Đánh dấu xóa tài sản',
  'asset.repair': 'Cập nhật sửa chữa, hủy phế',
  'asset.transfer': 'Giao, bàn giao tài sản',
  'book.uploaded': 'Tải lên dữ liệu DataKK',
  'book.deleted': 'Xóa DataKK (nhật ký cũ)',
  'book.archive': 'Đánh dấu xóa DataKK',
  'book.restore': 'Khôi phục DataKK',
  'asset.restore': 'Khôi phục tài sản',
};

export const WRITE_FAILURE_LABEL: Record<string, string> = {
  file_not_found: 'Chưa tải danh mục lên (tab Danh mục)',
  plant_not_found: 'Plant không có trong danh mục plant (tab Danh mục)',
  forbidden: 'Người dùng không được kiểm kê plant này',
  invalid_request: 'Dữ liệu app gửi không hợp lệ',
  duplicate_in_batch: 'Lô có hai dòng trùng mã giao dịch',
  record_not_found: 'Biên bản không có dòng cần đánh dấu xoá',
  internal: 'Lỗi trong server',
};

export function formatAge(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return 'vừa xong';
  if (minutes < 60) return `${minutes} phút trước`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} giờ trước`;
  return `${Math.floor(minutes / (24 * 60))} ngày trước`;
}

const dateTime = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
export const formatDateTime = (timestamp: number) => dateTime.format(new Date(timestamp));
