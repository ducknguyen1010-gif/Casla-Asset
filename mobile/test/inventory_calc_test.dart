import 'package:casla_asset/src/inventory/calc.dart';
import 'package:casla_asset/src/inventory/models.dart';
import 'package:casla_asset/src/inventory/qr.dart';
import 'package:casla_asset/src/inventory/sheet_parser.dart';
import 'package:flutter_test/flutter_test.dart';

const _doc = '6711121226_01';
const _bp = Department('671101041', 'Phòng IT');
const _bp2 = Department('671101042', 'Kho');

BookRow book(String asset, num quantity, {String status = '01', Department department = _bp, String doc = _doc}) =>
    BookRow(
      document: doc,
      department: department,
      assetCode: asset,
      assetName: 'Tài sản $asset',
      unit: 'Cái',
      bookQuantity: quantity,
      statusCode: status,
      statusName: 'Trạng thái $status',
    );

var _seq = 0;

CountRow count(
  String asset,
  int quantity, {
  String status = '01',
  Department department = _bp,
  String time = '08:00:00',
  bool synced = true,
  bool deleted = false,
  String? id,
}) => CountRow(
  transactionId: id ?? 'DEV-20261202080000-${(++_seq).toString().padLeft(6, '0')}',
  document: _doc,
  department: department,
  assetCode: asset,
  assetName: 'Tài sản $asset',
  unit: 'Cái',
  bookQuantity: 0,
  countedQuantity: quantity,
  statusCode: status,
  statusName: 'Trạng thái $status',
  note: '',
  performedDate: '02/12/2026',
  performedTime: time,
  device: 'SM-S901E #DEV',
  synced: synced,
  deleted: deleted,
);

AssetTally tally(BookRow? b, List<CountRow> rows) =>
    AssetTally(assetCode: b?.assetCode ?? rows.first.assetCode, book: b, rows: rows);

void main() {
  group('FS examples (Mapping đọc dữ liệu, D)', () {
    test('two rows of 1 against a book of 1 is Thừa 1', () {
      final t = tally(book('20000146-0', 1), [count('20000146-0', 1), count('20000146-0', 1)]);
      expect(t.counted, isTrue);
      expect(t.result.label, 'Thừa 1');
      expect(t.statusChanged, isFalse);
    });

    test('8 in use, 1 broken, 1 lent against 10 in use is Đủ and Đổi trạng thái', () {
      final t = tally(book('20000147-0', 10), [
        count('20000147-0', 8),
        count('20000147-0', 1, status: '05'),
        count('20000147-0', 1, status: '06'),
      ]);
      expect(t.result.label, 'Đủ');
      expect(t.statusChanged, isTrue);
      expect([for (final g in t.statusGroups) (g.code, g.quantity)], [('01', 8), ('05', 1), ('06', 1)]);
    });

    test('18 against 20 is Thiếu 2', () {
      final t = tally(book('20000148-0', 20), [count('20000148-0', 18)]);
      expect(t.result.label, 'Thiếu 2');
      expect(t.result.kind, ResultKind.short);
    });

    test('SL 0 with status 03 counts the asset, is Thiếu 1 and no status change', () {
      final t = tally(book('20000149-0', 1), [count('20000149-0', 0, status: '03')]);
      expect(t.counted, isTrue);
      expect(t.result.label, 'Thiếu 1');
      expect(t.statusChanged, isFalse);
      expect(t.statusGroups, isEmpty);
    });

    test('SL 0 under a status of default quantity 0 counts the asset; rows that cancel out do not', () {
      final zero = tally(book('A6', 1, status: '06'), [count('A6', 0, status: '06')]);
      expect(zero.counted, isTrue);
      expect(zero.result.label, 'Thiếu 1');

      final deleted = tally(book('A6', 1, status: '06'), [count('A6', 0, status: '06', deleted: true)]);
      expect(deleted.counted, isFalse);

      final cancelled = tally(book('A7', 5), [count('A7', 5), count('A7', -5)]);
      expect(cancelled.counted, isFalse);
    });

    test('1 waiting for disposal against 1 unused is Đủ and Đổi trạng thái', () {
      final t = tally(book('20000150-0', 1, status: '02'), [count('20000150-0', 1, status: '04')]);
      expect(t.result.label, 'Đủ');
      expect(t.statusChanged, isTrue);
    });

    test('counted in another department is BP mới', () {
      final t = tally(book('20000151-0', 1), [count('20000151-0', 1, department: _bp2)]);
      expect(t.result.label, 'Đủ');
      expect(t.newDepartments, [_bp2]);
    });

    test('a moved row corrected back does not leave BP mới', () {
      final t = tally(book('20000151-0', 1), [
        count('20000151-0', 1, department: _bp2),
        count('20000151-0', -1, department: _bp2),
        count('20000151-0', 1),
      ]);
      expect(t.newDepartments, isEmpty);
    });

    test('an asset outside the document is Ngoài KK', () {
      final t = tally(null, [count('20000160-0', 1)]);
      expect(t.result.label, 'Ngoài KK');
      expect(t.statusChanged, isFalse);
      expect(t.newDepartments, isEmpty);
    });

    test('1 then -1 is not counted', () {
      final t = tally(book('20000146-0', 1), [count('20000146-0', 1), count('20000146-0', -1)]);
      expect(t.counted, isFalse);
      expect(t.total, 0);
    });

    test('no rows is not counted', () {
      expect(tally(book('20000146-0', 1), const []).counted, isFalse);
    });
  });

  group('rows marked as deleted (CR 2026-12-15)', () {
    test('count in no figure and stay in the list of scans', () {
      final t = tally(book('A1', 3), [
        count('A1', 2, time: '08:00:00'),
        count('A1', 5, status: '05', department: _bp2, time: '09:00:00', deleted: true),
        count('A1', 1, time: '10:00:00'),
      ]);
      expect(t.rows, hasLength(3), reason: 'Chi tiết lần quét lists every row');
      expect(t.valid, hasLength(2));
      expect(t.total, 3);
      expect(t.result.kind, ResultKind.full);
      expect(t.statusChanged, isFalse);
      expect(t.departmentChanged, isFalse);
      expect([for (final g in t.statusGroups) '${g.code}:${g.quantity}'], ['01:3']);
    });

    test('a deleted status 03 row does not count the asset', () {
      final t = tally(book('A1', 1), [count('A1', 0, status: '03', deleted: true)]);
      expect(t.hasNotFound, isFalse);
      expect(t.counted, isFalse);
    });

    test('an asset whose rows are all deleted is uncounted again', () {
      final b = InventoryBook(
        bookRows: [book('A1', 1), book('A2', 1)],
        fileRows: [count('A1', 1, deleted: true), count('A2', 1), count('X1', 4, deleted: true)],
        pendingRows: const [],
      );
      final view = b.document(_doc);
      expect(view.asset('A1')!.counted, isFalse);
      expect(view.asset('A1')!.rows, hasLength(1));
      expect(view.progress().counted, 1);
      expect(view.progress().remaining, 1);
      expect(view.outside, isEmpty, reason: 'an outside asset with only deleted rows is not listed');
      expect(view.progress().state, DocumentState.inProgress);
    });

    test('a deleted row no longer makes Thừa', () {
      final t = tally(book('A1', 1), [count('A1', 1), count('A1', 1, deleted: true)]);
      expect(t.result.kind, ResultKind.full);
    });
  });

  group('Đổi BP', () {
    test('an asset of the document counted under another department', () {
      final t = tally(book('A1', 2), [count('A1', 1), count('A1', 1, department: _bp2)]);
      expect(t.departmentChanged, isTrue);
    });

    test('not when the rows of the other department add up to 0', () {
      final t = tally(book('A1', 2), [count('A1', 1, department: _bp2), count('A1', -1, department: _bp2)]);
      expect(t.departmentChanged, isFalse);
    });

    test('not when the row of the other department is deleted', () {
      final t = tally(book('A1', 2), [count('A1', 1), count('A1', 1, department: _bp2, deleted: true)]);
      expect(t.departmentChanged, isFalse);
    });

    test('never for an asset outside the document', () {
      final t = tally(null, [count('X1', 1, department: _bp2)]);
      expect(t.departmentChanged, isFalse);
    });
  });

  group('assets outside the document', () {
    final bookRows = [book('A1', 1), book('A3', 1, department: _bp2), book('B1', 1, doc: '6711121226_02')];

    test('belong to the departments their valid rows were taken under', () {
      final b = InventoryBook(
        bookRows: bookRows,
        fileRows: [
          count('X1', 1),
          count('X1', 1, department: _bp2),
          count('X2', 1, department: _bp2),
          count('X3', 1),
          count('X3', 1, department: _bp2, deleted: true),
        ],
        pendingRows: const [],
      );
      final view = b.document(_doc);
      expect([for (final a in view.outsideOf(null)) a.assetCode], ['X1', 'X2', 'X3']);
      expect([for (final a in view.outsideOf(_bp)) a.assetCode], ['X1', 'X3']);
      expect([for (final a in view.outsideOf(_bp2)) a.assetCode], ['X1', 'X2']);
    });

    test('TS đã KK under a department is its counted assets and its outside assets', () {
      final b = InventoryBook(
        bookRows: bookRows,
        fileRows: [
          count('A1', 1),
          count('A3', 1, department: _bp2),
          count('X2', 1, department: _bp2),
        ],
        pendingRows: const [],
      );
      final view = b.document(_doc);
      expect([for (final a in view.countedOf(null)) a.assetCode], ['A1', 'A3', 'X2']);
      expect([for (final a in view.countedOf(_bp)) a.assetCode], ['A1']);
      expect([for (final a in view.countedOf(_bp2)) a.assetCode], ['A3', 'X2']);
    });

    test('take name and unit from the data file when another document lists them', () {
      final b = InventoryBook(
        bookRows: bookRows,
        fileRows: [
          CountRow(
            transactionId: 'T-B1',
            document: _doc,
            department: _bp,
            assetCode: 'B1',
            assetName: 'typed name',
            unit: 'Bộ',
            bookQuantity: 0,
            countedQuantity: 1,
            statusCode: '01',
            statusName: '',
            note: '',
            performedDate: '02/12/2026',
            performedTime: '08:00:00',
            device: '',
            synced: true,
          ),
          count('X9', 1),
        ],
        pendingRows: const [],
      );
      final outside = b.document(_doc).outside;
      final b1 = outside.firstWhere((a) => a.assetCode == 'B1');
      expect(b1.inDocument, isFalse);
      expect(b1.assetName, 'Tài sản B1');
      expect(b1.unit, 'Cái');
      expect(b1.bookQuantity, 0, reason: 'the book quantity of another document is not this one\'s');
      // Not in the data file at all: what the row says.
      expect(outside.firstWhere((a) => a.assetCode == 'X9').assetName, 'Tài sản X9');
    });

    test('a typed code is found in the whole data file without regard to case', () {
      final b = InventoryBook(
        bookRows: [
          book('ab-1', 1),
          book('ab-1', 1, doc: '6711121226_02'),
          book('Cd-2', 1, doc: '6711121226_02'),
        ],
        fileRows: const [],
        pendingRows: const [],
      );
      expect(b.findTyped(' AB-1 ', _doc)!.document, _doc, reason: 'the open document first');
      expect(b.findTyped('cD-2', _doc)!.document, '6711121226_02');
      expect(b.findTyped('cD-2', _doc)!.assetCode, 'Cd-2', reason: 'written as the data file has it');
      expect(b.findTyped('zz', _doc), isNull);
      expect(b.findTyped('  ', _doc), isNull);
    });
  });

  group('InventoryBook', () {
    final bookRows = [
      book('A1', 1),
      book('A2', 2),
      book('A3', 1, department: _bp2),
      book('B1', 1, doc: '6711121226_02'),
      book('A1', 1, doc: '6711121226_02'),
    ];

    test('documents are distinct and sorted', () {
      final b = InventoryBook(bookRows: bookRows.reversed.toList(), fileRows: const [], pendingRows: const []);
      expect(b.documents, ['6711121226_01', '6711121226_02']);
    });

    test('progress by document and by department', () {
      final b = InventoryBook(
        bookRows: bookRows,
        fileRows: [
          count('A1', 1),
          count('A3', 0, status: '03'),
        ],
        pendingRows: [count('A2', 1, synced: false)],
      );
      final d = b.document(_doc);
      expect(d.departments, [_bp, _bp2]);
      expect(d.progress().counted, 3);
      expect(d.progress().total, 3);
      expect(d.progress().state, DocumentState.done);
      expect(d.progress(_bp).counted, 2);
      expect(d.progress(_bp2).percent, 100);
    });

    test('a pending row already in the file is counted once', () {
      final row = count('A2', 1, id: 'DEV-20261202080000-000999');
      final b = InventoryBook(bookRows: bookRows, fileRows: [row], pendingRows: [row]);
      expect(b.document(_doc).asset('A2')!.total, 1);
    });

    test('outside assets adjusted back to 0 are hidden', () {
      final b = InventoryBook(
        bookRows: bookRows,
        fileRows: [count('X1', 1), count('X1', -1), count('X2', 2)],
        pendingRows: const [],
      );
      expect([for (final a in b.document(_doc).outside) a.assetCode], ['X2']);
    });

    test('other documents listing an asset', () {
      final b = InventoryBook(bookRows: bookRows, fileRows: const [], pendingRows: const []);
      expect(b.otherDocumentsWith('A1', _doc), ['6711121226_02']);
      expect(b.otherDocumentsWith('B1', _doc), ['6711121226_02']);
      expect(b.otherDocumentsWith('A2', _doc), isEmpty);
    });

    test('state is not started, in progress, done', () {
      expect(const Progress(0, 3).state, DocumentState.notStarted);
      expect(const Progress(1, 3).state, DocumentState.inProgress);
      expect(const Progress(1, 3).percent, 33);
      expect(const Progress(3, 3).state, DocumentState.done);
    });
  });

  group('sheet parser', () {
    test('DataKK: codes as numbers, non-breaking spaces, status split', () {
      final rows = parseBookRows({
        'values': [
          [
            'Chứng từ kiểm kê',
            'Plant',
            'Mã BP sử dụng',
            'BP sử dụng',
            'Mã Tài Sản',
            'Tên tài sản',
            'ĐVT',
            'SL sổ sách',
            'Trạng thái TSCD',
          ],
          [_doc, 6711, 671101041, 'Phòng  IT ', '20000146-0', 'Máy tính', 'Cái', 2, '01 - Đang sử dụng'],
          ['', '', '', '', '', '', '', '', ''],
          [_doc, 6711, 671101041, 'Phòng IT', 20000147, 'Bàn', 'Cái', 1.0, '5-Hỏng'],
        ],
      });
      expect(rows, hasLength(2));
      expect(rows[0].department, _bp);
      expect(rows[0].department.name, 'Phòng IT');
      expect(rows[0].statusCode, '01');
      expect(rows[0].statusName, 'Đang sử dụng');
      expect(rows[1].assetCode, '20000147');
      expect(rows[1].statusCode, '05');
    });

    test('report: header check, dedupe by transaction id, blank tail rows skipped', () {
      List<Object?> row(String id, String asset, int qty) => [
        1,
        _doc,
        671101041,
        'Phòng IT',
        asset,
        'Máy',
        'Cái',
        1,
        qty,
        '=I15-H15',
        '01 - Đang sử dụng',
        '',
        '02/12/2026',
        '08:21:05',
        '',
        '',
        'SM #D',
        id,
        'NV01',
      ];
      final header = [
        'STT',
        'Số CT',
        'Mã BP',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        'Mã giao dịch',
        'Người kiểm kê',
      ];
      final rows = parseCountRows({
        'values': [
          header,
          row('D-20261202082105-000001', 'A1', 1),
          row('D-20261202082105-000001', 'A1', 1),
          row('', 'A2', 2),
          ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
        ],
      });
      expect([for (final r in rows) r.assetCode], ['A1', 'A2']);
      expect(rows[0].department.code, '671101041');
      expect(rows[0].performedSortKey, '20261202 08:21:05');
      expect(rows[1].countedQuantity, 2);
      expect(rows.every((r) => r.synced), isTrue);
    });

    test('DataKK with moved columns is rejected, an empty one is read as no rows', () {
      expect(parseBookRows({'values': <Object?>[]}), isEmpty);
      // The asset code column pushed one to the right.
      expect(
        () => parseBookRows({
          'values': [
            [
              'Chứng từ kiểm kê',
              'Plant',
              'Mã BP sử dụng',
              'BP sử dụng',
              'Ghi chú',
              'Mã Tài Sản',
              'Tên tài sản',
              'ĐVT',
              'SL',
            ],
            [_doc, 6711, 671101041, 'Phòng IT', '', '20000146-0', 'Máy tính', 'Cái', 2],
          ],
        }),
        throwsA(isA<SheetFormatException>()),
      );
      expect(
        () => parseBookRows({
          'values': [
            [''],
          ],
        }),
        throwsA(isA<SheetFormatException>()),
      );
    });

    test('a book quantity that is not a number makes the data file unreadable, an empty one is 0', () {
      const header = [
        'Chứng từ kiểm kê',
        'Plant',
        'Mã BP sử dụng',
        'BP sử dụng',
        'Mã Tài Sản',
        'Tên tài sản',
        'ĐVT',
        'SL sổ sách',
        'Trạng thái',
      ];
      List<Object?> line(Object? quantity) => [
        _doc,
        6711,
        671101041,
        'Phòng IT',
        '20000146-0',
        'Máy tính',
        'Cái',
        quantity,
        '01 - Đang sử dụng',
      ];
      final read = parseBookRows({
        'values': [header, line(2), line(''), line(null), line('3'), line('1,5')],
      });
      expect([for (final r in read) r.bookQuantity], [2, 0, 0, 3, 1.5]);

      // Read as 0, the asset would show as surplus and 0 would go into the report.
      expect(
        () => parseBookRows({
          'values': [header, line(2), line('hai')],
        }),
        throwsA(
          isA<SheetFormatException>().having(
            (e) => e.userMessage,
            'userMessage',
            'SL sổ sách ở dòng 3 (cột H) của file Data không phải là số',
          ),
        ),
      );
    });

    test('report with a wrong header is rejected', () {
      expect(
        () => parseCountRows({
          'values': [
            ['Số CT'],
          ],
        }),
        throwsA(isA<SheetFormatException>()),
      );
    });

    group('report in the 21-column layout', () {
      List<Object?> header() => List<Object?>.filled(21, '')
        ..[0] = 'STT'
        ..[12] = 'Đánh dấu xóa'
        ..[16] = '  MÃ GIAO DỊCH '
        ..[17] = 'Người kiểm kê';
      List<Object?> line(String id, {Object mark = '', Object performed = '02/12/2026 08:21:05'}) =>
          List<Object?>.filled(21, '')
            ..[1] = '6711121226_01'
            ..[2] = 671101041
            ..[3] = 'Phòng IT'
            ..[4] = 'A1'
            ..[5] = 'Máy'
            ..[6] = 'Cái'
            ..[7] = 1
            ..[8] = 2
            ..[10] = '05 - Hỏng chờ sửa chữa'
            ..[11] = 'Nhập tay: Tem QR bị mất'
            ..[12] = mark
            ..[13] = performed
            ..[14] = '02/12/2026 08:22:00'
            ..[15] = 'TC22 #D1'
            ..[16] = id
            ..[17] = 'NV01'
            ..[18] = mark == '' ? '' : '03/12/2026 09:00:00'
            ..[19] = mark == '' ? '' : 'TC22 #D2'
            ..[20] = mark == '' ? '' : 'NV02';

      test('is told from the title of column Q, whatever its case and spacing', () {
        expect(reportLayoutOf(header()), ReportLayout.v2);
        // A decomposed title (as some keyboards type it) is the same title.
        final decomposed = header()..[16] = 'Ma\u0303 giao di\u0323ch';
        expect(reportLayoutOf(decomposed), ReportLayout.v2);
        expect(reportLayoutOf(reportHeaderRow(ReportLayout.v1)), ReportLayout.v1);
        expect(reportLayoutOf(reportHeaderRow()), ReportLayout.v2);
      });

      test('reads the row from its new columns', () {
        final r = parseCountRows({
          'values': [header(), line('D-1')],
        }).single;
        expect(r.transactionId, 'D-1');
        expect(r.performedDate, '02/12/2026');
        expect(r.performedTime, '08:21:05');
        expect(r.performedSortKey, '20261202 08:21:05');
        expect(r.device, 'TC22 #D1');
        expect(r.countedQuantity, 2);
        expect(r.statusCode, '05');
        expect(r.note, 'Nhập tay: Tem QR bị mất');
        expect(r.deleted, isFalse);
        expect(r.canBeMarkedDeleted, isTrue);
      });

      test('X in any case marks a row as deleted, anything else does not', () {
        final rows = parseCountRows({
          'values': [header(), line('D-1', mark: 'X'), line('D-2', mark: ' x '), line('D-3', mark: 'no'), line('D-4')],
        });
        expect([for (final r in rows) r.deleted], [true, true, false, false]);
        expect(rows[0].deletedAt, '03/12/2026 09:00:00');
        expect(rows[0].deletedDevice, 'TC22 #D2');
        expect(rows[0].canBeMarkedDeleted, isFalse);
      });

      test('a row without a transaction id cannot be marked from the app', () {
        final r = parseCountRows({
          'values': [header(), line('')],
        }).single;
        expect(r.transactionId, startsWith(CountRow.rowIdPrefix));
        expect(r.canBeMarkedDeleted, isFalse);
      });

      test('a performed time typed as an Excel serial', () {
        final r = parseCountRows({
          'values': [header(), line('D-1', performed: 46358.5)],
        }).single;
        expect(r.performedDate, '02/12/2026');
        expect(r.performedTime, '12:00:00');
      });

      test('a row written back by the device is read the same', () {
        final r = parseCountRows({
          'values': [header(), line('D-1', mark: 'X')],
        }).single;
        for (final layout in ReportLayout.values) {
          final again = parseCountRows({
            'values': [reportHeaderRow(layout), reportSheetRow(r, layout)],
          }).single;
          expect(again.transactionId, 'D-1');
          expect(again.performedSortKey, r.performedSortKey);
          expect(again.device, 'TC22 #D1');
          expect(again.department.code, '671101041');
          expect(again.deleted, layout == ReportLayout.v2, reason: 'the old layout has no column for the mark');
        }
      });
    });

    group('marking a row in a copy of the report', () {
      CountRow sample(String id) => CountRow(
        transactionId: id,
        document: 'CT1',
        department: const Department('671101041', 'Phòng IT'),
        assetCode: 'A1',
        assetName: 'Máy',
        unit: 'Cái',
        bookQuantity: 1,
        countedQuantity: 1,
        statusCode: '01',
        statusName: 'Đang sử dụng',
        note: 'n',
        performedDate: '02/12/2026',
        performedTime: '08:21:05',
        device: 'SM #D',
        synced: true,
      );

      for (final layout in ReportLayout.values) {
        test('a copy in layout ${layout.name}', () {
          final values = [
            reportHeaderRow(layout),
            reportSheetRow(sample('T-1'), layout),
            reportSheetRow(sample('T-2'), layout),
          ];
          final marked = reportValuesWithDeleteMark(
            values,
            transactionId: 'T-2',
            deletedAt: '03/12/2026 09:00:00',
            deletedDevice: 'TC22 #D2',
          )!;
          final rows = parseCountRows({'values': marked});
          expect([for (final r in rows) r.transactionId], ['T-1', 'T-2']);
          expect([for (final r in rows) r.deleted], [false, true]);
          expect(rows[1].deletedAt, '03/12/2026 09:00:00');
          expect(rows[1].deletedDevice, 'TC22 #D2');
          // Nothing else of the rows moved.
          for (final r in rows) {
            expect(r.performedSortKey, '20261202 08:21:05');
            expect(r.device, 'SM #D');
            expect(r.note, 'n');
            expect(r.countedQuantity, 1);
          }
        });
      }

      test('a row the copy does not hold changes nothing', () {
        expect(
          reportValuesWithDeleteMark(
            [reportHeaderRow(), reportSheetRow(sample('T-1'))],
            transactionId: 'T-9',
            deletedAt: '',
            deletedDevice: '',
          ),
          isNull,
        );
        expect(reportValuesWithDeleteMark(const [], transactionId: 'T-1', deletedAt: '', deletedDevice: ''), isNull);
      });

      test('a mark already in the file keeps its time and device', () {
        final once = reportValuesWithDeleteMark(
          [reportHeaderRow(), reportSheetRow(sample('T-1'))],
          transactionId: 'T-1',
          deletedAt: 'first',
          deletedDevice: 'd1',
        )!;
        final twice = reportValuesWithDeleteMark(once, transactionId: 'T-1', deletedAt: 'second', deletedDevice: 'd2')!;
        expect(parseCountRows({'values': twice}).single.deletedAt, 'first');
      });
    });

    test('report with no file is empty', () {
      expect(parseCountRows({'values': <Object?>[]}), isEmpty);
    });

    test('dates typed as Excel serials', () {
      final header = List<Object?>.filled(19, '')
        ..[0] = 'STT'
        ..[17] = 'Mã giao dịch';
      final r = List<Object?>.filled(19, '')
        ..[4] = 'A1'
        ..[8] = 1
        ..[12] = 46358
        ..[13] = 0.5;
      final rows = parseCountRows({
        'values': [header, r],
      });
      expect(rows.single.performedDate, '02/12/2026');
      expect(rows.single.performedTime, '12:00:00');
    });
  });

  group('QR', () {
    test('reads the six labelled lines', () {
      final qr = parseAssetQr(
        'CT: 6711121226_01\r\nMã TS: 20000146-0\r\nTên TS: Máy tính\r\nMã BP: 671101041\r\nBP Sử dụng: Phòng IT\r\nNgày đưa vào sử dụng: 01/01/2024',
      )!;
      expect(qr.assetCode, '20000146-0');
      expect(qr.departmentCode, '671101041');
      expect(qr.assetName, 'Máy tính');
      expect(qr.departmentName, 'Phòng IT');
    });

    // The text decoded from a label printed by the Gen QR file (sample of 2026-12-09). The
    // printed label shows no "Mã BP", but the code holds it; the text ends in padding spaces.
    const printedLabel =
        'Mã CT: 6710\nMã TS: 10000000-0\n'
        'Tên TS: Máy dán túi vải PP không dệt model: ZW-FMF600- Zhengwei; HD 0002849\n'
        'Mã BP: 671101021\nBP Sử dụng: Xưởng Kéo sợi quai\nNgày đưa vào sử dụng: 31/03/2020';

    test('reads a label printed by the Gen QR file, padding and all', () {
      for (final raw in [
        '$printedLabel${' ' * 180}',
        // A PDA may end lines with CR LF, or add a line break of its own after the read.
        '${printedLabel.replaceAll('\n', '\r\n')}\r\n',
      ]) {
        final qr = parseAssetQr(raw)!;
        expect(qr.assetCode, '10000000-0');
        expect(qr.departmentCode, '671101021');
        // The name has a colon of its own: only the first one ends the label.
        expect(qr.assetName, 'Máy dán túi vải PP không dệt model: ZW-FMF600- Zhengwei; HD 0002849');
        expect(qr.departmentName, 'Xưởng Kéo sợi quai');
      }
    });

    test('labels without accents, any order, LF only', () {
      final qr = parseAssetQr('Ma BP: 671101041\nMA TS:  X-1 \nTen TS: Bàn')!;
      expect(qr.assetCode, 'X-1');
      expect(qr.departmentCode, '671101041');
    });

    // Labels printed before the Gen QR file had a "Mã BP" line, or for an asset with no
    // department yet: only the asset code identifies the asset, so the rest may be missing.
    test('reads a label without department or date', () {
      for (final raw in [
        'Mã CT: 6710\nMã TS: 10000330-0\nTên TS: TEST LẦN 1 sd Servo\nBP Sử dụng:\nNgày đưa vào sử dụng:',
        'Mã CT: 6710\nMã TS: 10000330-0\nTên TS: TEST LẦN 1 sd Servo\nMã BP:\nBP Sử dụng:   \nNgày đưa vào sử dụng:',
        'Mã CT: 6710\r\nMã TS: 10000330-0\r\nTên TS: TEST LẦN 1 sd Servo${' ' * 40}',
      ]) {
        final qr = parseAssetQr(raw)!;
        expect(qr.assetCode, '10000330-0');
        expect(qr.assetName, 'TEST LẦN 1 sd Servo');
        expect(qr.departmentCode, '');
        expect(qr.departmentName, '');
      }
      expect(parseAssetQr('Mã TS: 1')!.assetCode, '1');
    });

    test('not an asset label', () {
      expect(parseAssetQr('https://example.com'), isNull);
      expect(parseAssetQr('10000330-0'), isNull);
      // The asset code is mandatory: a "Mã TS:" line without a value is a missing code.
      expect(parseAssetQr('Mã TS:\nMã BP: 1'), isNull);
      expect(parseAssetQr('Mã TS:   \nTên TS: Bàn'), isNull);
    });
  });
}
