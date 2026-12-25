import 'models.dart';

/// Rules of entering one inventory row, shared by the Kiểm kê tab (KK04.1–KK04.4) and the manual
/// entry screen (KK04.5). No widgets here: the forms call these and show what they return.

/// [text] on one line: control characters and non-breaking spaces become spaces.
String oneLine(String text) => text.replaceAll(RegExp(r'[\u0000-\u001f\u007f ]'), ' ').trim();

/// Default only the count form, leaving the status in Data unchanged.
String initialCountStatus(String? bookStatus) {
  final code = bookStatus?.trim();
  return code == null || code.isEmpty ? '01' : code;
}

/// Longest Mã Tài Sản and Mã BP the report takes (`asset_code`, `department_code` in the API).
const maxAssetCode = 40;
const maxDepartmentCode = 30;

/// Text written to the report: one line, no leading `= + - @` (the server refuses those, and the
/// whole batch with them), within the column's length.
String safeText(String text, int max) {
  var t = oneLine(text);
  while (t.isNotEmpty && '=+-@'.contains(t[0])) {
    t = t.substring(1).trimLeft();
  }
  return t.length > max ? t.substring(0, max).trimRight() : t;
}

/// Whether [text] would be changed by the report's rule against a leading `= + - @`.
bool startsWithFormulaSign(String text) {
  final t = oneLine(text);
  return t.isNotEmpty && '=+-@'.contains(t[0]);
}

/// Check the exact values serialized by CountRow, including offline submissions.
String? recordProblem(Map<String, dynamic> data) {
  const textFields = {
    'document': ('Chứng từ', 60, true),
    'department_code': ('Mã bộ phận', 30, true),
    'department_name': ('Tên bộ phận', 200, false),
    'asset_code': ('Mã tài sản', 40, true),
    'asset_name': ('Tên tài sản', 300, false),
    'unit': ('Đơn vị tính', 30, false),
    'note': ('Ghi chú', 500, false),
    'device': ('Thiết bị', 100, true),
  };
  for (final field in textFields.entries) {
    final (label, max, required) = field.value;
    final value = data[field.key];
    if (value is! String) return '$label phải là văn bản.';
    final text = value.replaceAll(RegExp(r'[\u0000-\u001f\u007f\u00a0]+'), ' ').trim();
    if (required && text.isEmpty) return '$label không được để trống.';
    if (text.length > max) return '$label vượt quá $max ký tự.';
    if (startsWithFormulaSign(text)) return '$label không được bắt đầu bằng =, +, - hoặc @.';
  }
  final book = data['book_quantity'];
  if (book is! num || !book.isFinite || book < 0 || book > 1000000000) {
    return 'SL sổ sách ($book) phải từ 0 đến 1.000.000.000. Vui lòng kiểm tra file dữ liệu với kế toán.';
  }
  final count = data['counted_quantity'];
  if (count is! int || count.abs() > maxCountedQuantity) {
    return 'SL kiểm kê phải là số nguyên từ -1.000.000 đến 1.000.000.';
  }
  bool matches(String field, String pattern) => data[field] is String && RegExp(pattern).hasMatch(data[field] as String);
  if (!matches('status', r'^[0-9]{2} - [^\u0000-\u001f\u007f]{1,60}$')) {
    return 'Trạng thái không hợp lệ. Chọn lại trạng thái có mã 2 chữ số và tên từ 1 đến 60 ký tự.';
  }
  if (!matches('transaction_id', r'^[A-Za-z0-9][A-Za-z0-9._:#-]{0,63}-[0-9]{14}-[0-9]{6}$')) {
    return 'Mã giao dịch không hợp lệ. Vui lòng báo quản trị viên kiểm tra mã máy.';
  }
  if (!matches('performed_date', r'^(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])/[0-9]{4}$')) {
    return 'Ngày thực hiện phải có dạng DD/MM/YYYY. Kiểm tra ngày trên máy.';
  }
  if (!matches('performed_time', r'^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$')) {
    return 'Giờ thực hiện phải có dạng HH:mm:ss. Kiểm tra giờ trên máy.';
  }
  return null;
}

/// Largest SL kiểm kê the server takes, either way (`counted_quantity` in the API contract).
const maxCountedQuantity = 1000000;

/// A code is never cut or cleaned: one that would be is refused, or two assets would be written
/// under one code.
String? assetCodeProblem(String code) => safeText(code, maxAssetCode) == oneLine(code)
    ? null
    : 'Mã tài sản $code không ghi được vào biên bản (dài quá $maxAssetCode ký tự hoặc bắt đầu '
          'bằng dấu =, +, - hoặc @). Vui lòng báo P. Kế toán kiểm tra lại mã.';

String? departmentCodeProblem(String code) => safeText(code, maxDepartmentCode) == oneLine(code)
    ? null
    : 'Mã BP $code không ghi được vào biên bản (dài quá $maxDepartmentCode ký tự hoặc bắt đầu '
          'bằng dấu =, +, - hoặc @). Vui lòng báo P. Kế toán kiểm tra lại mã.';

/// KK-MSG07, KK-MSG08, KK-MSG09.
const quantityMissingMessage = 'Vui lòng nhập SL kiểm kê.';
const statusMissingMessage = 'Vui lòng chọn Trạng thái kiểm kê.';
const departmentMissingMessage = 'Vui lòng chọn BP sử dụng kiểm kê.';

/// The server refuses anything beyond this, and a refused row is not sent again.
const quantityRangeMessage = 'SL kiểm kê phải nằm trong khoảng từ -1.000.000 đến 1.000.000.';

const noteSignMessage = 'Ghi chú không được bắt đầu bằng dấu =, +, - hoặc @.';

/// KK-MSG18.
String zeroQuantityMessage(AssetStatus status) =>
    'SL kiểm kê = 0 không áp dụng cho trạng thái ${status.code} · ${status.name}. '
    'Vui lòng nhập SL hoặc chọn trạng thái khác.';

/// KK-MSG16.
String negativeTotalMessage(String assetCode, int scanned) =>
    'Tổng SL kiểm kê của $assetCode sau điều chỉnh không được nhỏ hơn 0 (đã quét $scanned).';

/// SL kiểm kê proposed for an asset under [status] (CR 2026-12-15, 2.5): the status's own
/// default from the master data ("SLKK") when it has one; otherwise what is still missing of an
/// asset of the document, at least 1, and 1 for an asset outside it.
int defaultQuantity({
  required AssetStatus? status,
  required bool inDocument,
  required num bookQuantity,
  required int scanned,
}) {
  final fixed = status?.defaultQuantity;
  if (fixed != null) return fixed;
  if (!inDocument) return 1;
  final rest = bookQuantity - scanned;
  return rest > 1 ? rest.ceil() : 1;
}

/// SL kiểm kê after the status went from [from] to [to]: the new status's default when it has
/// one; the normal default when the old status had one and the new one has not; null to keep
/// what is typed.
int? quantityOnStatusChange({
  required AssetStatus? from,
  required AssetStatus to,
  required bool inDocument,
  required num bookQuantity,
  required int scanned,
}) {
  if (to.defaultQuantity != null || from?.defaultQuantity != null) {
    return defaultQuantity(status: to, inDocument: inDocument, bookQuantity: bookQuantity, scanned: scanned);
  }
  return null;
}

/// Whether SL kiểm kê 0 may be saved under [status]: only "03 - Không tìm thấy" and the
/// statuses whose default is 0.
bool zeroAllowed(AssetStatus status) => status.code == AssetStatus.notFound || status.defaultQuantity == 0;

/// The checks of Xác nhận on what was typed into SL kiểm kê, Trạng thái and BP, in the order of
/// CR 2026-12-15, 2.5 "Nút Xác nhận": the first that fails is returned, null when all pass.
/// [checkTotals] is off for an asset outside the document entered by hand (KK04.5, TH2 and TH3),
/// where any whole number goes under any status.
String? entryProblem({
  required String assetCode,
  required String quantityText,
  required AssetStatus? status,
  required Department? department,
  required int scanned,
  bool checkTotals = true,
}) {
  final text = quantityText.trim();
  final quantity = int.tryParse(text);
  if (text.isEmpty || quantity == null) return quantityMissingMessage;
  if (quantity.abs() > maxCountedQuantity) return quantityRangeMessage;
  if (status == null) return statusMissingMessage;
  if (department == null) return departmentMissingMessage;
  final code = departmentCodeProblem(department.code);
  if (code != null) return code;
  if (!checkTotals) return null;
  if (quantity == 0 && !zeroAllowed(status)) return zeroQuantityMessage(status);
  if (scanned + quantity < 0) return negativeTotalMessage(assetCode, scanned);
  return null;
}

/// Why an asset is entered by hand (KK04.5): a fixed list, the second one proposed.
const manualReasons = ['Tem QR bị mất', 'Tem QR hỏng, mờ, rách', 'TS chưa được dán tem QR', 'Thiết bị quét lỗi'];
const defaultManualReason = 1;

/// Written for every asset outside the document.
const outsideNote = 'Không có trong BBKK';

/// Column L "Ghi chú" of a row: "Nhập tay: {reason}" for a row entered by hand, the mark of an
/// asset outside the document, then what the user typed, joined by ". ".
String composeNote({String? manualReason, required bool inDocument, required String typed}) => [
  if (manualReason != null) 'Nhập tay: $manualReason',
  if (!inDocument) outsideNote,
  if (typed.trim().isNotEmpty) typed.trim(),
].join('. ');
