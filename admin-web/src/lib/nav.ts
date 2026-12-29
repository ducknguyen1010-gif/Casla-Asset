/** Every admin function is one page. The id is also the address after "#/". */
export const NAV = [
  { label: 'Tài khoản', icon: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 19v-1a4 4 0 0 0-3-3.8M15.5 4.2a3 3 0 0 1 0 5.6', items: [
    { id: 'users', label: 'Người dùng', about: 'Tạo tài khoản, gán chức danh và phạm vi phụ trách.' },
    { id: 'access', label: 'Chức danh', about: 'Thêm, sửa, xóa chức danh và quyền chung của từng chức danh. Quyền riêng của một người đặt tại trang Người dùng.' },
    { id: 'assign', label: 'Giao tài sản', about: 'Chọn nhân viên, rồi tick các tài sản người đó quản lý hoặc sử dụng.' },
    { id: 'users-import', label: 'Nhập người dùng', about: 'Tạo hoặc cập nhật nhiều tài khoản từ file CSV hay Excel.' },
  ] },
  { label: 'Danh mục', icon: 'M12 3 7.5 10h9zM4 14h6v6H4zM17 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6', items: [
    { id: 'plants', label: 'Nhà máy', about: 'Công ty và nhà máy có tài sản kiểm kê.' },
    { id: 'statuses', label: 'Trạng thái', about: 'Trạng thái tài sản và số lượng kiểm kê mặc định.' },
    { id: 'departments', label: 'Bộ phận sử dụng', about: 'Bộ phận của từng nhà máy.' },
    { id: 'master-import', label: 'Nhập danh mục', about: 'Thay cả ba danh mục bằng một file Excel, có xem trước.' },
  ] },
  { label: 'Sổ DataKK', icon: 'M12 6v14M12 6a5 5 0 0 0-4-2H3v14h6a3 3 0 0 1 3 2 3 3 0 0 1 3-2h6V4h-5a5 5 0 0 0-4 2', items: [
    { id: 'books', label: 'Danh sách sổ', about: 'Sổ tài sản đã tải lên theo nhà máy và kỳ.' },
    { id: 'book-upload', label: 'Tải sổ lên', about: 'Nhập file DataKK cho một nhà máy và một kỳ.' },
    { id: 'archives', label: 'Đã đánh dấu xóa', about: 'Khôi phục sổ trước, sau đó khôi phục từng tài sản.' },
  ] },
  { label: 'Kiểm kê', icon: 'M9 4H5v17h14V4h-4M9 3h6v4H9zM8.5 14l2.5 2.5 4.5-5', items: [
    { id: 'reports', label: 'Biên bản & Xuất Excel', about: 'Kết quả kiểm kê theo nhà máy và kỳ.' },
    { id: 'devices', label: 'Máy chưa gửi', about: 'Thiết bị còn dòng kiểm kê chưa đồng bộ.' },
    { id: 'failures', label: 'Lô ghi lỗi', about: 'Các lần ghi dữ liệu bị máy chủ từ chối gần đây.' },
  ] },
  { label: 'Hệ thống', icon: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5M8 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5', items: [
    { id: 'releases', label: 'Phiên bản app', about: 'Phát hành bản cài đặt cho máy kiểm kê.' },
    { id: 'audit', label: 'Nhật ký', about: 'Ai đã thay đổi gì và vào lúc nào.' },
  ] },
] as const;

export type PageId = (typeof NAV)[number]['items'][number]['id'];

export function findPage(hash: string) {
  const id = hash.replace(/^#\//, '');
  for (const group of NAV) for (const page of group.items) if (page.id === id) return { group: group.label, page };
  return { group: NAV[0].label, page: NAV[0].items[0] };
}
