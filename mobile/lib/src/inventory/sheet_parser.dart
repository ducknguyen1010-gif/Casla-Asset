import 'package:unorm_dart/unorm_dart.dart' as unorm;

import 'models.dart';

/// A sheet that does not have the expected shape (FS: "lỗi đọc file", CT-MSG04).
class SheetFormatException implements Exception {
  const SheetFormatException(this.message, [this.userMessage]);

  final String message;

  /// What to tell the user when the place of the fault is known (row, column), in Vietnamese.
  final String? userMessage;

  @override
  String toString() => 'SheetFormatException: $message';
}

/// Text of a cell: codes may come as numbers (`6711`, `671101041`), text may hold non-breaking
/// spaces (system prompt §9).
String cellText(Object? cell) {
  if (cell == null) return '';
  if (cell is num) {
    if (cell.isFinite && cell == cell.roundToDouble()) return cell.toInt().toString();
    return cell.toString();
  }
  return cell.toString().replaceAll(' ', ' ').replaceAll(RegExp(r'\s+'), ' ').trim();
}

num cellNumber(Object? cell) {
  if (cell is num) return cell;
  return num.tryParse(cellText(cell).replaceAll(',', '.')) ?? 0;
}

int cellInt(Object? cell) => cellNumber(cell).round();

/// A quantity accounting typed into the data file: an empty cell is 0, anything else must be
/// a number. Null for a cell that holds something else ("hai", "2 cái"): reading that as 0
/// would show the asset as surplus and write the wrong book quantity into the report.
num? cellQuantity(Object? cell) {
  if (cell is num) return cell.isFinite ? cell : null;
  final text = cellText(cell);
  if (text.isEmpty) return 0;
  final value = num.tryParse(text.replaceAll(',', '.'));
  return value != null && value.isFinite ? value : null;
}

/// `01 - Đang sử dụng` → (`01`, `Đang sử dụng`): the code is the part before the first `-`.
({String code, String name}) splitStatus(Object? cell) {
  final text = cellText(cell);
  final dash = text.indexOf('-');
  var code = (dash < 0 ? text : text.substring(0, dash)).trim();
  final name = dash < 0 ? '' : text.substring(dash + 1).trim();
  if (RegExp(r'^\d$').hasMatch(code)) code = '0$code';
  return (code: code, name: name);
}

/// Excel serial dates and day fractions, in case someone typed a date into the report by hand.
String _cellDate(Object? cell) {
  if (cell is num) {
    final d = DateTime.utc(1899, 12, 30).add(Duration(days: cell.floor()));
    return '${_two(d.day)}/${_two(d.month)}/${d.year}';
  }
  return cellText(cell);
}

String _cellTime(Object? cell) {
  if (cell is num) {
    final seconds = ((cell - cell.floor()) * 86400).round();
    return '${_two(seconds ~/ 3600 % 24)}:${_two(seconds ~/ 60 % 60)}:${_two(seconds % 60)}';
  }
  return cellText(cell);
}

String _two(int n) => n.toString().padLeft(2, '0');

List<List<Object?>> _rows(Map<String, dynamic> body) {
  final values = body['values'];
  if (values is! List) throw const SheetFormatException('values is missing');
  return [
    for (final row in values)
      if (row is List) row.cast<Object?>() else const <Object?>[],
  ];
}

Object? _at(List<Object?> row, int i) => i < row.length ? row[i] : null;

/// Sheet "DataKK": header on row 1, data from row 2, columns A–I. Blank rows and rows without a
/// document or an asset code are skipped. `values` is empty for a file the server has just made.
///
/// The columns are read by position, so the two titles the lookups hang on are checked first:
/// A "Chứng từ kiểm kê" and E "Mã Tài Sản". A file whose columns were moved would otherwise be
/// read as a document list full of wrong codes instead of being reported as unreadable.
List<BookRow> parseBookRows(Map<String, dynamic> body) {
  final rows = _rows(body);
  if (rows.isEmpty) return const [];
  final header = rows.first;
  if (!_headerKey(_at(header, 0)).contains('chứng từ') || !_headerKey(_at(header, 4)).contains('tài sản')) {
    throw const SheetFormatException('data header is not the template header');
  }
  final out = <BookRow>[];
  for (final (index, row) in rows.indexed.skip(1)) {
    final document = cellText(_at(row, 0));
    final assetCode = cellText(_at(row, 4));
    if (document.isEmpty || assetCode.isEmpty) continue;
    final bookQuantity = cellQuantity(_at(row, 7));
    if (bookQuantity == null) {
      throw SheetFormatException(
        'book quantity in row ${index + 1} is not a number',
        'SL sổ sách ở dòng ${index + 1} (cột H) của file Data không phải là số',
      );
    }
    final status = splitStatus(_at(row, 8));
    out.add(
      BookRow(
        document: document,
        department: Department(cellText(_at(row, 2)), cellText(_at(row, 3))),
        assetCode: assetCode,
        assetName: cellText(_at(row, 5)),
        unit: cellText(_at(row, 6)),
        bookQuantity: bookQuantity,
        statusCode: status.code,
        statusName: status.name,
      ),
    );
  }
  return out;
}

String _headerKey(Object? cell) => cellText(cell).toLowerCase();

/// The two shapes of sheet "Mẫu BBKK" the app reads, told apart by where the title "Mã giao
/// dịch" stands in the header row:
///  - [v1], 19 columns A–S (FS 2026-12-05): M date and N time performed, O and P synced, Q device,
///    R transaction id, S taker. What a server from before the CR of 2026-12-15 answers, and what
///    a copy kept on the device before that holds.
///  - [v2], 21 columns A–U (CR 2026-12-15): M "Đánh dấu xóa", N performed and O synced as
///    "dd/MM/yyyy HH:mm:ss", P device, Q transaction id, R taker, S–U time, device and user of
///    the delete mark.
enum ReportLayout {
  v1(columns: 19, device: 16, transactionId: 17, taker: 18),
  v2(columns: 21, device: 15, transactionId: 16, taker: 17);

  const ReportLayout({required this.columns, required this.device, required this.transactionId, required this.taker});

  final int columns;
  final int device;
  final int transactionId;
  final int taker;

  /// Columns of [v2] only.
  static const deletedMark = 12;
  static const performedAt = 13;
  static const deletedAt = 18;
  static const deletedDevice = 19;
}

const _transactionTitle = 'mã giao dịch';

/// A title as it is compared: trimmed, composed (NFC), lower case.
String _titleKey(Object? cell) => unorm.nfc(cellText(cell)).toLowerCase();

/// The layout of a report sheet from its header row; null when it is neither.
ReportLayout? reportLayoutOf(List<Object?> header) {
  if (_titleKey(_at(header, 0)) != 'stt') return null;
  for (final layout in [ReportLayout.v2, ReportLayout.v1]) {
    if (_titleKey(_at(header, layout.transactionId)) == _transactionTitle) return layout;
  }
  return null;
}

/// The layout of the report sheet in [body]; [ReportLayout.v2] for one with no rows at all (no
/// file yet), which is the layout a copy started on the device gets.
ReportLayout reportLayoutOfBody(Map<String, dynamic> body) {
  final rows = _rows(body);
  if (rows.isEmpty) return ReportLayout.v2;
  final layout = reportLayoutOf(rows.first);
  if (layout == null) throw const SheetFormatException('report header is not the template header');
  return layout;
}

/// The report sheet's header row as [parseCountRows] checks it, for a copy made on the device.
List<Object?> reportHeaderRow([ReportLayout layout = ReportLayout.v2]) => List<Object?>.filled(layout.columns, '')
  ..[0] = 'STT'
  ..[layout.transactionId] = 'Mã giao dịch'
  ..[layout.taker] = 'Người kiểm kê';

/// [row] laid out as a line of the report sheet in [layout], so a row the server has just
/// written can join the device's copy of the report until the report is read again.
List<Object?> reportSheetRow(CountRow row, [ReportLayout layout = ReportLayout.v2]) {
  final line = List<Object?>.filled(layout.columns, '')
    ..[1] = row.document
    ..[2] = row.department.code
    ..[3] = row.department.name
    ..[4] = row.assetCode
    ..[5] = row.assetName
    ..[6] = row.unit
    ..[7] = row.bookQuantity
    ..[8] = row.countedQuantity
    ..[10] = '${row.statusCode} - ${row.statusName}'
    ..[11] = row.note
    ..[layout.device] = row.device
    ..[layout.transactionId] = row.transactionId;
  switch (layout) {
    case ReportLayout.v1:
      line
        ..[12] = row.performedDate
        ..[13] = row.performedTime;
    case ReportLayout.v2:
      line
        ..[ReportLayout.deletedMark] = row.deleted ? 'X' : ''
        ..[ReportLayout.performedAt] = '${row.performedDate} ${row.performedTime}'.trim()
        ..[ReportLayout.deletedAt] = row.deletedAt
        ..[ReportLayout.deletedDevice] = row.deletedDevice;
  }
  return line;
}

/// A line of a [ReportLayout.v1] sheet moved to the columns of [ReportLayout.v2].
List<Object?> _upgradedLine(List<Object?> line, {required bool header}) {
  const from = ReportLayout.v1;
  const to = ReportLayout.v2;
  final out = List<Object?>.filled(to.columns, '');
  for (var i = 0; i < 12; i++) {
    out[i] = _at(line, i) ?? '';
  }
  out[to.device] = _at(line, from.device) ?? '';
  out[to.transactionId] = _at(line, from.transactionId) ?? '';
  out[to.taker] = _at(line, from.taker) ?? '';
  if (!header) {
    out[ReportLayout.performedAt] = '${_cellDate(_at(line, 12))} ${_cellTime(_at(line, 13))}'.trim();
    out[14] = '${_cellDate(_at(line, 14))} ${_cellTime(_at(line, 15))}'.trim();
  }
  return out;
}

/// The lines of a report sheet with the row of [transactionId] marked as deleted, the way the
/// server has just marked it in the file. A sheet in the older layout has no column for the
/// mark, so it is moved to the newer one first. Null when the sheet does not hold the row (or
/// is not a report sheet): there is nothing to mark.
List<Object?>? reportValuesWithDeleteMark(
  List<Object?> values, {
  required String transactionId,
  required String deletedAt,
  required String deletedDevice,
}) {
  if (values.isEmpty || values.first is! List) return null;
  final layout = reportLayoutOf((values.first as List).cast<Object?>());
  if (layout == null) return null;
  var found = false;
  final out = <Object?>[];
  for (final (index, raw) in values.indexed) {
    final source = raw is List ? raw.cast<Object?>() : const <Object?>[];
    var line = layout == ReportLayout.v2
        ? [...source, for (var i = source.length; i < ReportLayout.v2.columns; i++) '']
        : _upgradedLine(source, header: index == 0);
    if (index > 0 && cellText(line[ReportLayout.v2.transactionId]) == transactionId) {
      found = true;
      // A mark already in the file keeps the time and device it was made with.
      if (!_isDeleteMark(line[ReportLayout.deletedMark])) {
        line = [...line]
          ..[ReportLayout.deletedMark] = 'X'
          ..[ReportLayout.deletedAt] = deletedAt
          ..[ReportLayout.deletedDevice] = deletedDevice;
      }
    }
    out.add(line);
  }
  return found ? out : null;
}

/// "X" in any letter case marks a row as deleted.
bool _isDeleteMark(Object? cell) => cellText(cell).toLowerCase() == 'x';

/// "02/12/2026 08:21:05" (or an Excel serial, in case someone typed a date into the report by
/// hand) as the date and the time of a row.
({String date, String time}) _splitPerformedAt(Object? cell) {
  if (cell is num) return (date: _cellDate(cell), time: _cellTime(cell));
  final text = cellText(cell);
  final space = text.indexOf(' ');
  if (space < 0) return (date: text, time: '');
  return (date: text.substring(0, space), time: text.substring(space + 1).trim());
}

/// Sheet "Mẫu BBKK" from row 14: `values[0]` is the header, rows 15… follow, in either
/// [ReportLayout]. A row counts only with a transaction id or an asset code (E); duplicates by
/// transaction id are dropped. Rows marked as deleted are returned too, with
/// [CountRow.deleted] set: the screens list them, the figures leave them out.
List<CountRow> parseCountRows(Map<String, dynamic> body) {
  final rows = _rows(body);
  if (rows.isEmpty) return const [];
  final layout = reportLayoutOf(rows.first);
  if (layout == null) throw const SheetFormatException('report header is not the template header');
  final v2 = layout == ReportLayout.v2;
  final seen = <String>{};
  final out = <CountRow>[];
  var index = 0;
  for (final row in rows.skip(1)) {
    index++;
    final transactionId = cellText(_at(row, layout.transactionId));
    final assetCode = cellText(_at(row, 4));
    if (transactionId.isEmpty && assetCode.isEmpty) continue;
    if (transactionId.isNotEmpty && !seen.add(transactionId)) continue;
    final status = splitStatus(_at(row, 10));
    final performed = v2
        ? _splitPerformedAt(_at(row, ReportLayout.performedAt))
        : (date: _cellDate(_at(row, 12)), time: _cellTime(_at(row, 13)));
    final deleted = v2 && _isDeleteMark(_at(row, ReportLayout.deletedMark));
    out.add(
      CountRow(
        transactionId: transactionId.isEmpty ? '${CountRow.rowIdPrefix}$index' : transactionId,
        document: cellText(_at(row, 1)),
        department: Department(cellText(_at(row, 2)), cellText(_at(row, 3))),
        assetCode: assetCode,
        assetName: cellText(_at(row, 5)),
        unit: cellText(_at(row, 6)),
        bookQuantity: cellNumber(_at(row, 7)),
        countedQuantity: cellInt(_at(row, 8)),
        statusCode: status.code,
        statusName: status.name,
        note: cellText(_at(row, 11)),
        performedDate: performed.date,
        performedTime: performed.time,
        device: cellText(_at(row, layout.device)),
        synced: true,
        deleted: deleted,
        deletedAt: v2 ? _splitDeletedAt(_at(row, ReportLayout.deletedAt)) : '',
        deletedDevice: v2 ? cellText(_at(row, ReportLayout.deletedDevice)) : '',
      ),
    );
  }
  return out;
}

String _splitDeletedAt(Object? cell) {
  final at = _splitPerformedAt(cell);
  return '${at.date} ${at.time}'.trim();
}
