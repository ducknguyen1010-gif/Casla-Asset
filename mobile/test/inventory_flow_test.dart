import 'dart:async';
import 'dart:convert';

import 'package:casla_asset/src/app.dart';
import 'package:casla_asset/src/auth/session_controller.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/inventory/calc.dart';
import 'package:casla_asset/src/inventory/models.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:casla_asset/src/ui/inventory/count_tab.dart';
import 'package:casla_asset/src/ui/inventory/entry_fields.dart';
import 'package:casla_asset/src/ui/inventory/kit.dart';
import 'package:casla_asset/src/ui/inventory/scanner.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_server.dart';

const _doc = '6711121226_01';

String qr(String asset, {String bp = '671101041', String name = 'Máy ngoài'}) =>
    'CT: $_doc\r\nMã TS: $asset\r\nTên TS: $name\r\nMã BP: $bp\r\nBP Sử dụng: Kho\r\nNgày đưa vào sử dụng: 01/01/2024';

/// The Worker's inventory endpoints over one plant: a data file and a report that grows.
class InventoryServer {
  InventoryServer(this.server) {
    final base = '/inventory/6711/${Period.of(DateTime.now()).code}';
    server.handlers['/inventory/master'] = (_, _) async => jsonResponse(200, {
      'plants': [
        {'company_code': '6710', 'company_name': 'Công ty CASLA', 'plant': '6711', 'plant_name': 'Nhà máy túi CASLA 1'},
        {'company_code': '6710', 'company_name': 'Công ty CASLA', 'plant': '6713', 'plant_name': 'Nhà máy dệt'},
      ],
      'statuses': [
        {'code': '01', 'name': 'Đang sử dụng'},
        {'code': '02', 'name': 'Không sử dụng'},
        // "SLKK" of the master data; a backend from before the CR of 2026-12-15 sends none.
        {'code': '03', 'name': 'Không tìm thấy', 'default_quantity': ?(legacy ? null : 0)},
        {'code': '06', 'name': 'Đang cho mượn', 'default_quantity': ?(legacy ? null : 3)},
        {'code': '07', 'name': 'Không có trong chứng từ KK'},
      ],
      if (!legacy)
        'departments': [
          {'plant': '6711', 'code': '671101099', 'name': 'Kho thành phẩm'},
          {'plant': '6711', 'code': '671101041', 'name': 'Xưởng Cắt quai dệt'},
          {'plant': '6713', 'code': '671301001', 'name': 'Xưởng Dệt'},
          {'plant': '6711', 'code': '671101051', 'name': 'Xưởng PPKD'},
          ...extraDepartments,
        ],
    });
    server.handlers['$base/data'] = (_, _) async {
      if (offline) FakeServer.offline();
      return jsonResponse(200, {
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
          [_doc, 6711, 671101041, 'Xưởng Cắt quai dệt', 'A1', 'Máy dệt số 1', 'Chiếc', 1, '01 - Đang sử dụng'],
          [_doc, 6711, 671101041, 'Xưởng Cắt quai dệt', 'A2', 'Máy dệt số 2', 'Chiếc', 1, '01 - Đang sử dụng'],
          [_doc, 6711, 671101041, 'Xưởng Cắt quai dệt', 'A3', 'Máy dệt số 3', 'Chiếc', 2, '02 - Không sử dụng'],
          ...extraBookRows,
          ['6711121226_02', 6711, 671101051, 'Xưởng PPKD', 'X9', 'Máy ép', 'Cái', 1, '01 - Đang sử dụng'],
        ],
      });
    };
    server.handlers['$base/records'] = (request, body) async {
      if (offline) FakeServer.offline();
      if (request.method == 'GET') {
        reportQueries.add(request.url.query);
        if (!legacy && request.url.queryParameters['layout'] == '2') {
          final header = List<Object?>.filled(21, '')
            ..[0] = 'STT'
            ..[12] = 'Đánh dấu xóa'
            ..[16] = 'Mã giao dịch';
          return jsonResponse(200, {
            'values': [
              header,
              for (final (i, r) in file.indexed)
                [
                  i + 1,
                  r['document'],
                  r['department_code'],
                  r['department_name'],
                  r['asset_code'],
                  r['asset_name'],
                  r['unit'],
                  r['book_quantity'],
                  r['counted_quantity'],
                  '',
                  r['status'],
                  r['note'],
                  marked.contains(r['transaction_id']) ? 'X' : '',
                  '${r['performed_date']} ${r['performed_time']}',
                  '',
                  r['device'],
                  r['transaction_id'],
                  'NV001',
                  marked.contains(r['transaction_id']) ? '03/12/2026 09:00:00' : '',
                  '',
                  '',
                ],
            ],
          });
        }
        final header = List<Object?>.filled(19, '')
          ..[0] = 'STT'
          ..[17] = 'Mã giao dịch';
        return jsonResponse(200, {
          'values': [
            header,
            for (final (i, r) in file.indexed)
              [
                i + 1,
                r['document'],
                r['department_code'],
                r['department_name'],
                r['asset_code'],
                r['asset_name'],
                r['unit'],
                r['book_quantity'],
                r['counted_quantity'],
                '',
                r['status'],
                r['note'],
                r['performed_date'],
                r['performed_time'],
                '',
                '',
                r['device'],
                r['transaction_id'],
                'NV001',
              ],
          ],
        });
      }
      await hold?.future;
      if (refuse) return errorResponse(400, 'invalid_request');
      final records = (body['records'] as List).cast<Map<String, dynamic>>();
      posted.addAll(records);
      final results = <Map<String, String>>[];
      for (final r in records) {
        final known = file.any((f) => f['transaction_id'] == r['transaction_id']);
        if (!known) {
          file.add(r);
          _serveMark(base, r['transaction_id'] as String);
        }
        results.add({'transaction_id': r['transaction_id'] as String, 'status': known ? 'duplicate' : 'written'});
      }
      return jsonResponse(200, {'results': results, 'file_created': false});
    };
    for (final r in file) {
      _serveMark(base, r['transaction_id'] as String);
    }
  }

  /// `POST …/records/{transaction_id}/delete-mark` for a row of the file.
  void _serveMark(String base, String id) {
    server.handlers['$base/records/${Uri.encodeComponent(id)}/delete-mark'] = (request, body) async {
      if (offline) FakeServer.offline();
      if (legacy) return errorResponse(404, 'not_found');
      markRequests.add((id: id, device: body['device'] as String?));
      final code = markError;
      if (code != null) return errorResponse(code == 'record_changed' ? 409 : 404, code);
      final already = !marked.add(id);
      return jsonResponse(200, {'status': already ? 'already_marked' : 'marked'});
    };
  }

  final FakeServer server;
  bool offline = false;

  /// A backend from before the CR of 2026-12-15: the 19-column report whatever is asked, no
  /// default quantities, no departments, no delete marks.
  bool legacy = false;
  final extraDepartments = <Map<String, String>>[];
  final extraBookRows = <List<Object>>[];

  /// The query of every read of the report.
  final reportQueries = <String>[];

  /// Rows marked as deleted in the file, and every mark asked for.
  final marked = <String>{};
  final markRequests = <({String id, String? device})>[];

  /// When set, a delete mark is refused with this code.
  String? markError;

  /// The server finds every row sent invalid.
  bool refuse = false;

  /// While set, a write waits for it: a slow server.
  Completer<void>? hold;
  final posted = <Map<String, dynamic>>[];
  final file = <Map<String, dynamic>>[
    {
      'transaction_id': 'OTHER-20261202080000-000001',
      'document': _doc,
      'department_code': '671101041',
      'department_name': 'Xưởng Cắt quai dệt',
      'asset_code': 'A1',
      'asset_name': 'Máy dệt số 1',
      'unit': 'Chiếc',
      'book_quantity': 1,
      'counted_quantity': 1,
      'status': '01 - Đang sử dụng',
      'note': '',
      'performed_date': '02/12/2026',
      'performed_time': '08:05:00',
      'device': 'PDA #OTHER',
    },
  ];
}

/// A store whose writes and reads can be held and failed, to stop Xác nhận half-way.
class HoldingStore extends MemoryInventoryStore {
  /// While set, a row is not stored until it completes.
  Completer<void>? beforeEnqueue;

  /// When set, storing a row fails with it.
  Object? enqueueError;

  /// While set, the copies of the files are not read until it completes: a row has been
  /// stored, and the form has not been emptied yet.
  Completer<void>? beforeRead;

  @override
  Future<void> enqueue(QueuedRow row) async {
    await beforeEnqueue?.future;
    final error = enqueueError;
    if (error != null) throw error;
    await super.enqueue(row);
  }

  @override
  Future<Snapshot?> snapshot(String key) async {
    await beforeRead?.future;
    return super.snapshot(key);
  }
}

void main() {
  late FakeServer server;
  late InventoryServer inventory;
  late MemorySessionStore store;
  late MemoryInventoryStore inventoryStore;
  late SessionController controller;
  String? nextScan;

  setUp(() {
    server = FakeServer();
    inventory = InventoryServer(server);
    store = MemorySessionStore()..session = storedSession();
    inventoryStore = MemoryInventoryStore();
    server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
    server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson()});
    controller = SessionController(api: makeClient(server, store), store: store);
    nextScan = null;
  });

  Future<void> pumpApp(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.6;
    addTearDown(tester.view.reset);
    await controller.start();
    await tester.pumpWidget(
      CaslaApp(
        controller: controller,
        inventoryStore: inventoryStore,
        deviceName: () async => 'SM-S901E',
        scanner: (_) async => nextScan,
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tapText(WidgetTester tester, String text) async {
    final f = find.text(text).last;
    await tester.ensureVisible(f);
    await tester.tap(f);
    await tester.pumpAndSettle();
  }

  /// The round sync button of KK01, which reads the documents of the chosen plant and period.
  Future<void> syncDocuments(WidgetTester tester) async {
    await tester.tap(find.byTooltip('Đồng bộ chứng từ'));
    await tester.pumpAndSettle();
  }

  /// The Kiểm kê tab holds no asset (KK04.1): nothing to drop, and Xác nhận is locked.
  void expectEmptyForm(WidgetTester tester) {
    expect(find.byTooltip('Bỏ tài sản'), findsNothing);
    expect(find.text('Dùng PDA hoặc camera quét QR'), findsOneWidget);
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Xác nhận')).onPressed, isNull);
  }

  /// What the SL kiểm kê field holds.
  String quantityOf(WidgetTester tester) => tester
      .widget<TextField>(find.descendant(of: find.byType(QuantityStepper), matching: find.byType(TextField)))
      .controller!
      .text;

  Future<void> openDocument(WidgetTester tester) async {
    await tester.tap(find.text('Chọn nhà máy'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(KkSheet, 'Chọn nhà máy'), findsOneWidget);
    await tapText(tester, 'Nhà máy túi CASLA 1');
    await syncDocuments(tester);
    expect(find.text(_doc), findsOneWidget);
    expect(find.text('Đang kiểm'), findsOneWidget);
    await tapText(tester, 'BP 671101041 · 1/3');
  }

  /// The heading of the list of scans, which counts every row, the ones marked as deleted too.
  Finder rowsTitle(int rows) => find.text('Chi tiết lần quét · $rows lần'.toUpperCase(), findRichText: true);

  /// "Chi tiết lần quét" of an asset's card on TS đã KK.
  Future<void> openRows(WidgetTester tester, String asset) async {
    final link = find.bySemanticsLabel('Chi tiết lần quét $asset');
    await tester.ensureVisible(link);
    await tester.pumpAndSettle();
    await tester.tap(link);
    await tester.pumpAndSettle();
  }

  Future<void> confirm(WidgetTester tester) async {
    final button = find.widgetWithText(FilledButton, 'Xác nhận');
    await tester.ensureVisible(button);
    await tester.tap(button);
    await tester.pumpAndSettle();
  }

  testWidgets('KK01 asks for a plant before searching', (tester) async {
    await pumpApp(tester);
    expect(find.text('Biên bản kiểm kê'), findsOneWidget);
    expect(find.text('Tìm kiếm'), findsNothing);
    expect(find.text('File dữ liệu'), findsNothing);
    await syncDocuments(tester);
    expect(find.text('Vui lòng chọn Nhà máy.'), findsOneWidget);
  });

  testWidgets('KK02 and KK05 search locally with independent scopes on a narrow phone', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    tester.view.physicalSize = const Size(832, 1664);
    await tester.pumpAndSettle();

    await tester.enterText(find.byType(TextField), ' a2 ');
    await tester.pumpAndSettle();
    expect(find.text('Máy dệt số 2'), findsOneWidget);
    expect(find.text('Máy dệt số 3'), findsNothing);
    await tester.tap(find.byTooltip('Tìm theo'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Trạng thái sổ sách');
    await tapText(tester, 'Tất cả trạng thái');
    await tapText(tester, '01 · Đang sử dụng');
    expect(find.text('Máy dệt số 2'), findsOneWidget);
    expect(find.text('Máy dệt số 3'), findsNothing);
    await tester.tap(find.byTooltip('Tìm theo'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Mã - Tên TS');
    await tester.enterText(find.byType(TextField), 'DỆT SỐ 3');
    await tester.pumpAndSettle();
    expect(find.text('Máy dệt số 3'), findsOneWidget);
    await tapText(tester, 'TS đã KK');
    expect(find.text('Máy dệt số 1'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'A2');
    await tester.pumpAndSettle();
    expect(find.text('Máy dệt số 1'), findsNothing);
    await tapText(tester, 'TS chưa KK');
    expect(find.text('Máy dệt số 3'), findsOneWidget);
    expect(find.text('Máy dệt số 2'), findsNothing);
    await tester.tap(find.byTooltip('Xóa tìm kiếm'));
    await tester.pumpAndSettle();
    expect(find.text('Máy dệt số 2'), findsOneWidget);
    expect(inventory.posted, isEmpty);
  });

  testWidgets('single department documents hide the filter row on both asset lists', (tester) async {
    await pumpApp(tester);
    await tapText(tester, 'Chọn nhà máy');
    await tapText(tester, 'Nhà máy túi CASLA 1');
    await syncDocuments(tester);
    await tapText(tester, _doc);
    expect(find.byType(PillRow), findsNothing);
    expect(find.text('Máy dệt số 2'), findsOneWidget);
    await tapText(tester, 'TS đã KK');
    expect(find.byType(PillRow), findsNothing);
    expect(find.text('Máy dệt số 1'), findsOneWidget);
  });

  testWidgets('document progress opens all departments while a department row scopes the list', (tester) async {
    inventory.extraBookRows.add([
      _doc,
      6711,
      671101051,
      'Xưởng PPKD',
      'A4',
      'Máy cắt',
      'Chiếc',
      1,
      '01 - Đang sử dụng',
    ]);
    await pumpApp(tester);
    await tapText(tester, 'Chọn nhà máy');
    await tapText(tester, 'Nhà máy túi CASLA 1');
    await syncDocuments(tester);
    await tapText(tester, '25%');
    expect(tester.widget<FilterPill>(find.widgetWithText(FilterPill, 'Tất cả · 4')).selected, isTrue);
    expect(find.text('Máy dệt số 2'), findsOneWidget);
    expect(find.text('Máy cắt'), findsOneWidget);
    await tester.tap(find.byTooltip('Quay lại Chọn chứng từ'));
    await tester.pumpAndSettle();
    await tapText(tester, 'BP 671101041 · 1/3');
    expect(tester.widget<FilterPill>(find.widgetWithText(FilterPill, 'Cắt quai dệt · 3')).selected, isTrue);
    expect(find.text('Máy cắt'), findsNothing);
  });

  testWidgets('KK05 code, whitespace and corner icon resume counting without saving', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    for (final target in ['code', 'padding', 'icon']) {
      await tapText(tester, 'TS đã KK');
      final card = find.bySemanticsLabel('Tiếp tục kiểm kê A1');
      switch (target) {
        case 'code':
          await tester.tap(find.text('A1'));
        case 'padding':
          await tester.tapAt(tester.getCenter(card) - Offset(tester.getSize(card).width / 2 - 3, 0));
        case 'icon':
          await tester.tap(find.byIcon(Icons.crop_free));
      }
      await tester.pumpAndSettle();
      expect(find.byTooltip('Bỏ tài sản'), findsOneWidget);
      expect(find.text('Máy dệt số 1'), findsOneWidget);
      expect(inventory.posted, isEmpty);
    }
  });

  testWidgets('Check shows the shortage without a snackbar before the first scan', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');
    await tapText(tester, 'Check');
    expect(find.text('Thiếu 1'), findsOneWidget);
    expect(find.byType(SnackBar), findsNothing);
    expect(inventory.posted, isEmpty);
  });

  testWidgets('search, open a department, count an asset from the list', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);

    // KK02: two of three left.
    expect(find.text('Máy dệt số 2'), findsOneWidget);
    expect(find.text('Máy dệt số 1'), findsNothing);
    await tapText(tester, 'Máy dệt số 2');

    // KK04 with the asset loaded and the defaults of FS KK fields 15–17.
    expect(find.text('BP sử dụng: 671101041 · Xưởng Cắt quai dệt'), findsOneWidget);
    expect(find.textContaining('BP sổ sách: '), findsNothing);
    expect(find.text('01 · Đang sử dụng'), findsWidgets);
    await confirm(tester);

    expect(find.text('Đồng bộ thành công · A2 · Máy dệt số 2'), findsOneWidget);
    expectEmptyForm(tester);
    final row = inventory.posted.single;
    expect(row['asset_code'], 'A2');
    expect(row['counted_quantity'], 1);
    expect(row['status'], '01 - Đang sử dụng');
    expect(row['department_code'], '671101041');
    expect(row['device'], matches(RegExp(r'^SM-S901E #[0-9A-F]{8}$')));
    expect(row['transaction_id'], matches(RegExp(r'^[0-9A-F]{8}-\d{14}-000001$')));
    expect(row.containsKey('inventory_taker'), isFalse);
  });

  testWidgets('a scan with blank Data status defaults to in use and saves 01', (tester) async {
    inventory.extraBookRows.add([_doc, 6711, 671101041, 'Xưởng Cắt quai dệt', 'A4', 'Máy cắt', 'Chiếc', 1, '   ']);
    await pumpApp(tester);
    await tapText(tester, 'Chọn nhà máy');
    await tapText(tester, 'Nhà máy túi CASLA 1');
    await syncDocuments(tester);
    await tapText(tester, _doc);
    await tapText(tester, 'Kiểm kê');
    nextScan = qr('A3');
    await tapText(tester, 'Quét QR');
    expect(tester.widget<StatusField>(find.byType(StatusField)).status, '02');
    nextScan = qr('A4');
    await tapText(tester, 'Quét QR');
    final field = tester.widget<StatusField>(find.byType(StatusField));
    expect(field.bookStatus, isEmpty);
    expect(field.status, '01');
    expect(find.widgetWithText(StatusField, '01 · Đang sử dụng'), findsOneWidget);
    await confirm(tester);
    expect(inventory.posted.single['status'], '01 - Đang sử dụng');
  });

  testWidgets('offline: the row waits on the device and goes later', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    inventory.offline = true;

    nextScan = qr('A3');
    await tapText(tester, 'Kiểm kê');
    await tapText(tester, 'Quét QR');
    expect(find.text('Máy dệt số 3'), findsOneWidget);
    await confirm(tester);

    expect(
      find.text('Không có kết nối mạng. Dữ liệu đã lưu trên máy và sẽ tự đồng bộ khi có kết nối.'),
      findsOneWidget,
    );
    expect(find.byTooltip('1 dòng chờ đồng bộ. Đồng bộ ngay'), findsOneWidget);
    expect((await inventoryStore.queued()).single.row.assetCode, 'A3');

    // The pending state is visible in the separate scan history.
    await tapText(tester, 'TS đã KK');
    expect(find.text('Chờ đồng bộ'), findsNothing);
    await openRows(tester, 'A3');
    expect(find.text('Chờ đồng bộ'), findsOneWidget);
    // A row that is not in the file yet cannot be marked as deleted.
    expect(find.byTooltip('Đánh dấu xóa'), findsNothing);
    await tester.tap(find.byTooltip('Đóng'));
    await tester.pumpAndSettle();

    inventory.offline = false;
    await tester.tap(find.byTooltip('1 dòng chờ đồng bộ. Đồng bộ ngay'));
    await tester.pumpAndSettle();
    expect(inventory.file.map((r) => r['asset_code']), ['A1', 'A3']);
    expect(await inventoryStore.queued(), isEmpty);

    // Back on the count tab the offline warning has turned into success, and the row still
    // counts although the report was not read again.
    await tapText(tester, 'Kiểm kê');
    expect(find.textContaining('Không có kết nối mạng'), findsNothing);
    expect(find.text('Đồng bộ thành công · A3 · Máy dệt số 3'), findsOneWidget);
    await tapText(tester, 'TS đã KK');
    await openRows(tester, 'A3');
    expect(find.text('Đã đồng bộ'), findsOneWidget);
    expect(find.byTooltip('Đánh dấu xóa'), findsOneWidget);
  });

  testWidgets('an asset outside the document is flagged and its note marked', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    nextScan = qr('X9', bp: '671101051', name: 'Máy ép');
    await tapText(tester, 'Kiểm kê');
    await tapText(tester, 'Quét QR');

    expect(find.text('Tài sản nằm ngoài chứng từ kiểm kê!'), findsOneWidget);
    expect(find.text('Tồn tại ở Chứng từ 6711121226_02'), findsOneWidget);
    expect(find.text('BP trên sổ TSCĐ: 671101051 · Kho'), findsOneWidget);
    await confirm(tester);

    final row = inventory.posted.single;
    expect(row['note'], 'Không có trong BBKK');
    expect(row['book_quantity'], 0);
    // The data file lists X9 under another document: name and unit are that row's.
    expect(row['asset_name'], 'Máy ép');
    expect(row['unit'], 'Cái');
    expect(row['department_code'], '671101041');
  });

  testWidgets('a label without department is read and counted', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Kiểm kê');

    // In the document: the department comes from the book, and there is nothing to compare.
    nextScan = 'Mã CT: 6710\nMã TS: A3\nTên TS: Máy dệt số 3\nBP Sử dụng:\nNgày đưa vào sử dụng:';
    await tapText(tester, 'Quét QR');
    expect(find.text('BP sử dụng: 671101041 · Xưởng Cắt quai dệt'), findsOneWidget);
    expect(find.textContaining('BP sổ sách: '), findsNothing);
    expect(find.textContaining('Mã BP trên tem QR'), findsNothing);
    // The chosen department shows its name alone, not cut to one line.
    final chosen = tester.widget<Text>(find.byKey(const ValueKey('count-department')));
    expect(chosen.data, 'Xưởng Cắt quai dệt');
    expect(chosen.maxLines, isNull);
    expect(chosen.overflow, isNull);
    await confirm(tester);
    expect(inventory.posted.last['department_code'], '671101041');

    // Outside the document: no department line, no "BP mới", the audited department is written.
    nextScan = 'Mã CT: 6710\nMã TS: X9\nTên TS: Máy ép\nMã BP:\nBP Sử dụng:\nNgày đưa vào sử dụng:';
    await tapText(tester, 'Quét QR');
    expect(find.text('Tài sản nằm ngoài chứng từ kiểm kê!'), findsOneWidget);
    expect(find.textContaining('BP trên sổ TSCĐ'), findsNothing);
    expect(find.text('BP mới'), findsNothing);
    await confirm(tester);
    final row = inventory.posted.last;
    expect(row['asset_code'], 'X9');
    expect(row['department_code'], '671101041');
  });

  testWidgets('a text that is not an asset label changes nothing', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    nextScan = 'https://example.com';
    await tapText(tester, 'Kiểm kê');
    await tapText(tester, 'Quét QR');
    expect(find.text('QR tài sản sai định dạng. Vui lòng quét lại.'), findsOneWidget);
    expectEmptyForm(tester);
  });

  testWidgets('validation: Xác nhận is locked without an asset, and status 03 brings its default of 0', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Kiểm kê');
    expectEmptyForm(tester);
    // The locked button does nothing: no message, nothing saved.
    await tester.tap(find.widgetWithText(FilledButton, 'Xác nhận'));
    await tester.pumpAndSettle();
    expect(find.text('Vui lòng quét QR tài sản.'), findsNothing);
    expect(await inventoryStore.queued(), isEmpty);

    nextScan = qr('A2');
    await tapText(tester, 'Quét QR');
    await tapText(tester, '01 · Đang sử dụng');
    expect(find.text('Chọn trạng thái kiểm kê'), findsOneWidget);
    expect(find.text('07 · Không có trong chứng từ KK'), findsOneWidget);
    await tapText(tester, '03 · Không tìm thấy');
    expect(find.text('Chọn trạng thái kiểm kê'), findsNothing);
    expect(quantityOf(tester), '0');
    // The quantity is proposed, not locked (KK-MSG15 is gone).
    expect(find.text('Trạng thái 03 - Không tìm thấy. SL kiểm kê = 0'), findsNothing);
    await confirm(tester);
    expect(inventory.posted.single['counted_quantity'], 0);
    expect(inventory.posted.single['status'], '03 - Không tìm thấy');

    // Check is the one place that still asks for a scan (KK-MSG06).
    expectEmptyForm(tester);
    await tapText(tester, 'Check');
    expect(find.text('Vui lòng quét QR tài sản.'), findsOneWidget);
  });

  testWidgets('Xác nhận frees the form at once while the server is slow', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');
    expect(find.text('Số lượng KK vượt quá SL sổ sách'), findsNothing);

    // The write takes a while: the row is in the queue and the form is ready for the next asset.
    final hold = inventory.hold = Completer<void>();
    final button = find.widgetWithText(FilledButton, 'Xác nhận');
    await tester.ensureVisible(button);
    await tester.tap(button);
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(find.text('Đang lưu…'), findsNothing);
    expectEmptyForm(tester);
    expect(find.text('Đã lưu trên máy, đang đồng bộ A2…'), findsOneWidget);
    expect((await inventoryStore.queued()).single.row.assetCode, 'A2');
    expect(inventory.posted, isEmpty);

    hold.complete();
    await tester.pumpAndSettle();
    expect(find.text('Đồng bộ thành công · A2 · Máy dệt số 2'), findsOneWidget);
    expect(await inventoryStore.queued(), isEmpty);
  });

  testWidgets('an asset scanned after the previous row was synced shows its own synced notice', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');
    await confirm(tester);
    expect(find.text('Đồng bộ thành công · A2 · Máy dệt số 2'), findsOneWidget);

    nextScan = qr('A3');
    await tester.tap(find.text('Quét QR').last);
    await tester.pumpAndSettle();
    expect(find.text('Máy dệt số 3'), findsOneWidget);
    await confirm(tester);
    expect(find.text('Đồng bộ thành công · A3 · Máy dệt số 3'), findsOneWidget);
  });

  // Found on a PDA and an emulator (2026-12-09): the form is taller than a small screen, the
  // user scrolls down to the fields, and the notice of Xác nhận is added above what is shown.
  testWidgets('the notice after Xác nhận is on screen although the form was scrolled down', (tester) async {
    await pumpApp(tester);
    tester.view.physicalSize = const Size(1080, 1500);
    await tester.pumpAndSettle();
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');
    await tester.drag(find.text('Quét QR').last, const Offset(0, -600));
    await tester.pumpAndSettle();
    expect(find.text('Quét QR').hitTestable(), findsNothing, reason: 'the form is scrolled down');

    await confirm(tester);
    expect(find.text('Đồng bộ thành công · A2 · Máy dệt số 2').hitTestable(), findsOneWidget);
  });

  testWidgets('a row confirmed while another is being sent goes right after it, once', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');
    final hold = inventory.hold = Completer<void>();
    final button = find.widgetWithText(FilledButton, 'Xác nhận');
    await tester.ensureVisible(button);
    await tester.tap(button);
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }

    // The next asset is scanned and confirmed while the first write has not come back.
    nextScan = qr('A3');
    await tester.tap(find.text('Quét QR').last);
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect(find.text('Máy dệt số 3'), findsOneWidget);
    await tester.ensureVisible(button);
    await tester.tap(button);
    for (var i = 0; i < 5; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
    expect((await inventoryStore.queued()).map((q) => q.row.assetCode), ['A2', 'A3']);
    expect(find.text('Đã lưu trên máy, đang đồng bộ A3…'), findsOneWidget);

    hold.complete();
    await tester.pumpAndSettle();
    expect(inventory.posted.map((r) => r['asset_code']), ['A2', 'A3']);
    expect(inventory.file.map((r) => r['asset_code']), ['A1', 'A2', 'A3']);
    expect(await inventoryStore.queued(), isEmpty);
    expect(find.text('Đồng bộ thành công · A3 · Máy dệt số 3'), findsOneWidget);
  });

  testWidgets('a correction may not take the total below 0', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    nextScan = qr('A1');
    await tapText(tester, 'Kiểm kê');
    await tapText(tester, 'Quét QR');
    expect(find.text('Số lượng KK vượt quá SL sổ sách'), findsOneWidget);

    await tester.enterText(find.bySemanticsLabel('SL kiểm kê').last, '-2');
    await confirm(tester);
    expect(find.text('Tổng SL kiểm kê của A1 sau điều chỉnh không được nhỏ hơn 0 (đã quét 1).'), findsOneWidget);
    expect(inventory.posted, isEmpty);
  });

  testWidgets('a quantity the server would refuse is stopped on the form', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');

    await tester.enterText(find.bySemanticsLabel('SL kiểm kê').last, '1000001');
    await confirm(tester);
    expect(find.text('SL kiểm kê phải nằm trong khoảng từ -1.000.000 đến 1.000.000.'), findsOneWidget);
    expect(await inventoryStore.queued(), isEmpty);
    expect(inventory.posted, isEmpty);
  });

  testWidgets('an asset code too long for the report is refused, not cut short', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    // 41 characters: cut to 40 it would be written as another asset's code.
    final code = 'A' * 41;
    nextScan = qr(code);
    await tapText(tester, 'Kiểm kê');
    await tapText(tester, 'Quét QR');
    await confirm(tester);

    expect(find.textContaining('Mã tài sản $code không ghi được vào biên bản'), findsOneWidget);
    expect(await inventoryStore.queued(), isEmpty);
    expect(inventory.posted, isEmpty);
  });

  testWidgets('a row the server refuses for good is reported, not promised for later', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');
    inventory.refuse = true;
    await confirm(tester);

    expect(find.textContaining('Máy chủ từ chối dòng kiểm kê của A2'), findsOneWidget);
    expect(find.textContaining('sẽ được gửi lại sau'), findsNothing);
    expect(find.textContaining('Đồng bộ thành công'), findsNothing);
    // Set aside on the device, and the asset is still to be counted.
    expect((await inventoryStore.queued()).single.error, 'invalid_request');
    expect(inventory.file.map((r) => r['asset_code']), ['A1']);
  });

  group('a count form closed from outside', () {
    Future<void> fillIn(WidgetTester tester) async {
      await tapText(tester, 'Máy dệt số 3');
      // SL sổ sách 2, nothing counted yet: the form proposes 2.
      await tester.enterText(find.widgetWithText(TextField, '2'), '1');
      await tester.enterText(find.byType(TextField).last, 'vỏ nứt');
      await tester.pumpAndSettle();
    }

    // Start: A3 loaded, quantity and note typed, Xác nhận not pressed. Order: the screen is
    // closed the way a required update closes it (app.dart pops down to the home screen),
    // then the same document is opened again.
    testWidgets('comes back unsaved when the document is opened again, once', (tester) async {
      await pumpApp(tester);
      await openDocument(tester);
      await fillIn(tester);

      tester.state<NavigatorState>(find.byType(Navigator)).popUntil((route) => route.isFirst);
      await tester.pumpAndSettle();
      expect(find.widgetWithText(FilledButton, 'Xác nhận'), findsNothing);
      // Nothing was saved on the user's behalf.
      expect(await inventoryStore.queued(), isEmpty);
      expect(inventory.posted, isEmpty);

      await tapText(tester, 'BP 671101041 · 1/3');
      expect(find.textContaining('Đã khôi phục nội dung đang nhập dở của A3'), findsOneWidget);
      expect(find.text('Máy dệt số 3'), findsOneWidget);
      expect(find.widgetWithText(TextField, 'vỏ nứt'), findsOneWidget);
      expect(inventory.posted, isEmpty);

      await confirm(tester);
      final row = inventory.posted.single;
      expect(row['asset_code'], 'A3');
      expect(row['counted_quantity'], 1);
      expect(row['note'], 'vỏ nứt');

      // The draft was handed out once: opening the document again starts on the list.
      await tester.tap(find.byTooltip('Quay lại, không lưu'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Quay lại Chọn chứng từ'));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('BP 671101041 · ').last);
      await tester.pumpAndSettle();
      expect(find.text('TS chưa KK'), findsWidgets);
      expect(find.textContaining('Đã khôi phục'), findsNothing);
      expect(find.widgetWithText(FilledButton, 'Xác nhận'), findsNothing);
    });

    void closeAsRequiredUpdateDoes(WidgetTester tester) =>
        tester.state<NavigatorState>(find.byType(Navigator)).popUntil((route) => route.isFirst);

    /// Opens the document again and does what the screen offers: Xác nhận, when it is there.
    Future<void> reopenAndFollowTheScreen(WidgetTester tester) async {
      await tester.tap(find.textContaining('BP 671101041 · ').last);
      await tester.pumpAndSettle();
      final button = find.widgetWithText(FilledButton, 'Xác nhận');
      if (button.evaluate().isNotEmpty) await confirm(tester);
    }

    List<Map<String, dynamic>> rowsOfA3() => [
      for (final r in inventory.file)
        if (r['asset_code'] == 'A3') r,
    ];

    // Start: A3 loaded, SL 1 typed. Order: Xác nhận stores the row on the device; before the
    // form is emptied (the copy is being read again) the screen is closed as by a required
    // update; then the read finishes, the row is sent, and the document is opened again.
    testWidgets('is not offered again once Xác nhận has stored the row', (tester) async {
      final holding = HoldingStore();
      inventoryStore = holding;
      await pumpApp(tester);
      await openDocument(tester);
      await fillIn(tester);

      holding.beforeRead = Completer<void>();
      await tester.tap(find.widgetWithText(FilledButton, 'Xác nhận'));
      await tester.pump();
      await tester.pump();
      // Stored, and the form still shows what was typed.
      expect((await holding.queued()).map((q) => q.row.assetCode), ['A3']);
      expect(find.widgetWithText(TextField, 'vỏ nứt'), findsOneWidget);

      closeAsRequiredUpdateDoes(tester);
      await tester.pumpAndSettle();
      holding.beforeRead!.complete();
      holding.beforeRead = null;
      await tester.pumpAndSettle();

      await reopenAndFollowTheScreen(tester);

      expect(
        find.textContaining('Đã khôi phục'),
        findsNothing,
        reason: 'the row is saved; there is nothing to confirm again',
      );
      final rows = rowsOfA3();
      expect(rows.map((r) => r['transaction_id']).toSet(), hasLength(1));
      expect(rows, hasLength(1));
      expect(rows.fold<num>(0, (sum, r) => sum + (r['counted_quantity'] as num)), 1);
      expect(await holding.queued(), isEmpty);
    });

    // Order: Xác nhận has not stored the row yet when the screen is closed; then storing fails.
    testWidgets('comes back when the screen closed before the row was stored, and storing failed', (tester) async {
      final holding = HoldingStore();
      inventoryStore = holding;
      await pumpApp(tester);
      await openDocument(tester);
      await fillIn(tester);

      holding.beforeEnqueue = Completer<void>();
      await tester.tap(find.widgetWithText(FilledButton, 'Xác nhận'));
      await tester.pump();
      await tester.pump();
      expect(await holding.queued(), isEmpty);

      closeAsRequiredUpdateDoes(tester);
      await tester.pumpAndSettle();
      holding.enqueueError = StateError('disk full');
      holding.beforeEnqueue!.complete();
      await tester.pumpAndSettle();
      holding
        ..beforeEnqueue = null
        ..enqueueError = null;
      expect(await holding.queued(), isEmpty);

      await tester.tap(find.textContaining('BP 671101041 · ').last);
      await tester.pumpAndSettle();
      // Nothing was saved, so what was typed is back for the user to confirm.
      expect(find.textContaining('Đã khôi phục nội dung đang nhập dở của A3'), findsOneWidget);
      expect(find.widgetWithText(TextField, 'vỏ nứt'), findsOneWidget);
      await confirm(tester);

      final rows = rowsOfA3();
      expect(rows, hasLength(1));
      expect(rows.single['counted_quantity'], 1);
      expect(rows.single['note'], 'vỏ nứt');
    });

    // Order: the screen is closed while the row is being stored; then storing succeeds.
    testWidgets('is dropped when the row was stored after the screen had closed', (tester) async {
      final holding = HoldingStore();
      inventoryStore = holding;
      await pumpApp(tester);
      await openDocument(tester);
      await fillIn(tester);

      holding.beforeEnqueue = Completer<void>();
      await tester.tap(find.widgetWithText(FilledButton, 'Xác nhận'));
      await tester.pump();
      await tester.pump();
      closeAsRequiredUpdateDoes(tester);
      await tester.pumpAndSettle();
      holding.beforeEnqueue!.complete();
      holding.beforeEnqueue = null;
      await tester.pumpAndSettle();

      await reopenAndFollowTheScreen(tester);

      expect(find.textContaining('Đã khôi phục'), findsNothing);
      final rows = rowsOfA3();
      expect(rows, hasLength(1));
      expect(rows.fold<num>(0, (sum, r) => sum + (r['counted_quantity'] as num)), 1);
    });

    // FS KK field 1: leaving the form with Back discards it.
    testWidgets('is not kept when the user left the form with Back', (tester) async {
      await pumpApp(tester);
      await openDocument(tester);
      await fillIn(tester);

      await tester.tap(find.byTooltip('Quay lại, không lưu'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Quay lại Chọn chứng từ'));
      await tester.pumpAndSettle();
      await tapText(tester, 'BP 671101041 · 1/3');

      expect(find.textContaining('Đã khôi phục'), findsNothing);
      expect(find.widgetWithText(FilledButton, 'Xác nhận'), findsNothing);
    });

    testWidgets('is kept under the user who typed it', (tester) async {
      await pumpApp(tester);
      await openDocument(tester);
      await fillIn(tester);
      tester.state<NavigatorState>(find.byType(Navigator)).popUntil((route) => route.isFirst);
      await tester.pumpAndSettle();

      final period = Period.of(DateTime.now()).code;
      // Kept under the user who typed it; another user of the device has no draft there.
      expect(await inventoryStore.value('draft:${userJson()['id']}:6711:$period:$_doc'), contains('vỏ nứt'));
      expect(await inventoryStore.value('draft:someone-else:6711:$period:$_doc'), isNull);
    });
  });

  testWidgets('the counted tab shows results and the rows of an asset', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'TS đã KK');
    expect(find.text('Máy dệt số 1'), findsOneWidget);
    expect(find.text('Đủ'), findsWidgets);
    await openRows(tester, 'A1');
    expect(rowsTitle(1), findsOneWidget);
    expect(find.text('PDA #OTHER'), findsOneWidget);
    expect(find.text('Đã đồng bộ'), findsOneWidget);
    expect(jsonEncode(inventory.posted), '[]');
  });

  testWidgets('KK05 counts an asset only once for repeated scans in a status or department', (tester) async {
    inventory.file.add({...inventory.file.first, 'transaction_id': 'OTHER-20261202090000-000032'});
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'TS đã KK');
    for (final label in ['Trạng thái TS sau KK', 'BP kiểm kê']) {
      await tester.tap(find.byTooltip('Tìm theo'));
      await tester.pumpAndSettle();
      await tapText(tester, label);
      await tester.tap(find.byTooltip('Chọn giá trị lọc'));
      await tester.pumpAndSettle();
      final items = find.byType(PopupMenuItem<String>);
      // The all row and the one matching option both count one asset.
      expect(find.descendant(of: items, matching: find.text('1')), findsNWidgets(2));
      expect(find.descendant(of: items, matching: find.text('2')), findsNothing);
      await tester.tap(items.first);
      await tester.pumpAndSettle();
    }
    expect(inventory.posted, isEmpty);
  });

  testWidgets('KK05 long department menu stays below the selector and scrolls on a narrow device', (tester) async {
    for (var i = 0; i < 30; i++) {
      inventory.extraDepartments.add({'plant': '6711', 'code': '6711021$i', 'name': 'Bộ phận $i'});
    }
    await pumpApp(tester);
    tester.view.physicalSize = const Size(1080, 2160);
    tester.view.devicePixelRatio = 3;
    await tester.pumpAndSettle();
    await openDocument(tester);
    await tapText(tester, 'TS đã KK');
    final selector = find.byTooltip('Tìm theo');
    final bottom = tester.getBottomLeft(selector).dy;
    await tester.tap(selector);
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.text('Mã - Tên TS').last).dy, greaterThanOrEqualTo(bottom));
    await tapText(tester, 'BP kiểm kê');
    await tester.tap(find.byTooltip('Chọn giá trị lọc'));
    await tester.pumpAndSettle();
    final options = find.byType(PopupMenuItem<String>);
    expect(tester.getTopLeft(options.first).dy, greaterThanOrEqualTo(bottom));
    await tapText(tester, 'Bộ phận 29 · 671102129');
    expect(find.text('Không có tài sản ở mục này'), findsOneWidget);
    await tester.tap(find.byTooltip('Chọn giá trị lọc'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Tất cả BP');
    expect(find.text('Máy dệt số 1'), findsOneWidget);
    expect(inventory.posted, isEmpty);
  });

  // ---- CR 2026-12-15 ----

  /// Scrolls to what [finder] finds, then taps it.
  Future<void> tapOn(WidgetTester tester, Finder finder) async {
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  Future<void> chooseStatus(WidgetTester tester, String label) async {
    await tapOn(tester, find.byType(StatusField));
    expect(find.text('Chọn trạng thái kiểm kê'), findsOneWidget);
    await tapText(tester, label);
  }

  Future<void> typeQuantity(WidgetTester tester, String text) async {
    final field = find.descendant(of: find.byType(QuantityStepper), matching: find.byType(TextField));
    await tester.ensureVisible(field);
    await tester.pumpAndSettle();
    await tester.enterText(field, text);
    await tester.pumpAndSettle();
  }

  testWidgets('KK01: another period empties the list until the next sync, the same one changes nothing', (
    tester,
  ) async {
    await pumpApp(tester);
    await tester.tap(find.text('Chọn nhà máy'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Nhà máy túi CASLA 1');
    final now = Period.of(DateTime.now());
    final before = now.shift(-1);
    // The file line names the file of the chosen plant and period, without its extension.
    expect(find.text('Data-6711-${now.code}'), findsOneWidget);
    await syncDocuments(tester);
    expect(find.text(_doc), findsOneWidget);
    expect(find.text('Chứng từ kiểm kê'), findsNothing, reason: 'the list has no frame or title of its own');

    await tapText(tester, now.label);
    expect(find.text('Chọn kỳ kiểm kê'), findsOneWidget);
    expect(find.text('Kỳ trước'), findsOneWidget);
    expect(find.text('Kỳ hiện tại'), findsOneWidget);
    expect(find.text('Kỳ sau'), findsOneWidget);
    expect(find.text('Kỳ ${before.label}'), findsOneWidget);
    expect(find.text('Kỳ ${now.shift(1).label}'), findsOneWidget);

    // The period already chosen: nothing changes.
    await tapText(tester, 'Kỳ ${now.label}');
    expect(find.text('Chọn kỳ kiểm kê'), findsNothing);
    expect(find.text(_doc), findsOneWidget);

    await tapText(tester, now.label);
    await tapText(tester, 'Kỳ ${before.label}');
    expect(find.text(_doc), findsNothing, reason: 'the documents listed were of the other period');
    expect(find.text('Data-6711-${before.code}'), findsOneWidget);
    expect(find.text(before.label), findsOneWidget);
    // Nothing is read until the user asks.
    expect(server.count('/inventory/6711/${before.code}/data'), 0);
    await syncDocuments(tester);
    expect(server.count('/inventory/6711/${before.code}/data'), 1);
    expect(find.text(_doc), findsNothing);

    // Back to the current period: its documents again, after a sync.
    await tapText(tester, before.label);
    await tapText(tester, 'Kỳ ${now.label}');
    expect(find.text(_doc), findsNothing);
    await syncDocuments(tester);
    expect(find.text(_doc), findsOneWidget);
  });

  testWidgets('SL kiểm kê follows the default of the status, and the checks of Xác nhận come in order', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    nextScan = qr('A3');
    await tapText(tester, 'Kiểm kê');
    await tapText(tester, 'Quét QR');
    // SL sổ sách 2, nothing scanned, a status without a default: what is missing.
    expect(quantityOf(tester), '2');

    await chooseStatus(tester, '03 · Không tìm thấy');
    expect(quantityOf(tester), '0');
    await chooseStatus(tester, '06 · Đang cho mượn');
    expect(quantityOf(tester), '3');
    // From a status with a default to one without: the normal default.
    await chooseStatus(tester, '01 · Đang sử dụng');
    expect(quantityOf(tester), '2');
    // Between two statuses without a default, what is typed stays.
    await typeQuantity(tester, '5');
    await chooseStatus(tester, '02 · Không sử dụng');
    expect(quantityOf(tester), '5');

    // KK-MSG07.
    await typeQuantity(tester, '');
    await confirm(tester);
    expect(find.text('Vui lòng nhập SL kiểm kê.'), findsOneWidget);
    // KK-MSG18: 0 under a status that is not 03 and has no default of 0.
    await typeQuantity(tester, '0');
    await confirm(tester);
    expect(
      find.text(
        'SL kiểm kê = 0 không áp dụng cho trạng thái 02 · Không sử dụng. '
        'Vui lòng nhập SL hoặc chọn trạng thái khác.',
      ),
      findsOneWidget,
    );
    expect(await inventoryStore.queued(), isEmpty);
    expect(inventory.posted, isEmpty);

    // Status 03 is not locked: it takes a quantity.
    await chooseStatus(tester, '03 · Không tìm thấy');
    expect(quantityOf(tester), '0');
    await typeQuantity(tester, '2');
    await tester.tap(find.byTooltip('Tăng 1'));
    await tester.pumpAndSettle();
    expect(quantityOf(tester), '3');
    await tester.tap(find.byTooltip('Giảm 1'));
    await tester.pumpAndSettle();
    await confirm(tester);
    expect(inventory.posted.single['counted_quantity'], 2);
    expect(inventory.posted.single['status'], '03 - Không tìm thấy');
  });

  test('KK-MSG04 shows whenever what was scanned has reached the book quantity', () {
    BookRow book(num quantity) => BookRow(
      document: _doc,
      department: const Department('671101041', 'Xưởng Cắt quai dệt'),
      assetCode: 'A1',
      assetName: 'Máy',
      unit: 'Chiếc',
      bookQuantity: quantity,
      statusCode: '01',
      statusName: 'Đang sử dụng',
    );
    CountRow row(String id, int quantity, {bool deleted = false}) => CountRow(
      transactionId: id,
      document: _doc,
      department: const Department('671101041', 'Xưởng Cắt quai dệt'),
      assetCode: 'A1',
      assetName: 'Máy',
      unit: 'Chiếc',
      bookQuantity: 0,
      countedQuantity: quantity,
      statusCode: '01',
      statusName: 'Đang sử dụng',
      note: '',
      performedDate: '02/12/2026',
      performedTime: '08:00:00',
      device: '',
      synced: true,
      deleted: deleted,
    );
    String? banner(num bookQuantity, List<CountRow> rows, {String? savingId}) => earlierScansBanner(
      AssetTally(assetCode: 'A1', book: book(bookQuantity), rows: rows),
      savingId: savingId,
    )?.text;

    // A book quantity of 0 with no earlier scan at all.
    expect(banner(0, const []), 'Số lượng KK vượt quá SL sổ sách');
    expect(banner(2, const []), isNull);
    expect(banner(2, [row('a', 1)]), 'Tài sản đã được quét trong chứng từ');
    expect(banner(2, [row('a', 1), row('b', 1)]), 'Số lượng KK vượt quá SL sổ sách');
    expect(banner(2, [row('a', 1), row('b', 2)]), 'Số lượng KK vượt quá SL sổ sách');
    // A row marked as deleted is not a scan; the row being saved right now is not an earlier one.
    expect(banner(2, [row('a', 1), row('b', 1, deleted: true)]), 'Tài sản đã được quét trong chứng từ');
    expect(banner(1, [row('a', 1, deleted: true)]), isNull);
    expect(banner(1, [row('a', 1)], savingId: 'a'), isNull);
    // "Thừa" is orange everywhere.
    expect(resultPalette(ResultKind.over).fg, Kk.orange);
    expect(resultPalette(ResultKind.over).bg, const Color(0xFFFFF4ED));
  });

  testWidgets('the X of the asset card drops the asset without saving', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');
    await tester.enterText(find.byType(TextField).last, 'vỏ nứt');
    await tester.pumpAndSettle();
    // Xác nhận is unlocked while an asset is loaded.
    expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Xác nhận')).onPressed, isNotNull);

    expect(find.text('Nhập tay'), findsNothing);
    expect(find.text('Dùng PDA hoặc camera quét QR'), findsNothing);
    await tester.tap(find.byTooltip('Bỏ tài sản'));
    await tester.pumpAndSettle();
    expectEmptyForm(tester);
    expect(find.text('Máy dệt số 2'), findsNothing);
    expect(find.widgetWithText(TextField, 'vỏ nứt'), findsNothing);
    expect(find.text('Thông tin kiểm kê'), findsOneWidget, reason: 'still on the Kiểm kê tab');
    expect(await inventoryStore.queued(), isEmpty);
    expect(inventory.posted, isEmpty);
  });

  testWidgets('BP is chosen among the departments of the document, or among all of the plant', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'Máy dệt số 2');

    await tapOn(tester, find.byType(DepartmentField));
    expect(find.text('Chọn BP sử dụng kiểm kê'), findsOneWidget);
    expect(find.text('Bộ phận trong chứng từ $_doc'), findsOneWidget);
    expect(find.text('671101041'), findsOneWidget);
    expect(find.text('671101099'), findsNothing);

    await tapText(tester, 'Tất cả bộ phận');
    expect(find.text('Chọn bộ phận'), findsOneWidget);
    // The departments of this plant alone, by code.
    expect(find.text('671301001'), findsNothing);
    final tops = [
      for (final code in ['671101041', '671101051', '671101099']) tester.getTopLeft(find.text(code)).dy,
    ];
    expect(tops, [...tops]..sort());
    expect(tops.toSet(), hasLength(3));

    await tester.enterText(find.widgetWithText(TextField, 'Tìm mã hoặc tên bộ phận'), 'không có');
    await tester.pumpAndSettle();
    expect(find.text('Không tìm thấy bộ phận'), findsOneWidget);
    // By name, whatever the case; then by code.
    await tester.enterText(find.byType(TextField).last, 'KHO');
    await tester.pumpAndSettle();
    expect(find.text('Kho thành phẩm'), findsOneWidget);
    expect(find.text('Xưởng PPKD'), findsNothing);
    await tester.enterText(find.byType(TextField).last, '1099');
    await tester.pumpAndSettle();
    expect(find.text('Không tìm thấy bộ phận'), findsNothing);
    await tapText(tester, 'Kho thành phẩm');

    expect(tester.widget<Text>(find.byKey(const ValueKey('count-department'))).data, 'Kho thành phẩm');
    expect(find.text('BP mới'), findsOneWidget);
    await confirm(tester);
    // Written to columns C and D of the report.
    expect(inventory.posted.single['department_code'], '671101099');
    expect(inventory.posted.single['department_name'], 'Kho thành phẩm');
  });

  testWidgets('a backend from before the change request still works', (tester) async {
    inventory.legacy = true;
    await pumpApp(tester);
    // The 19-column report is read: A1 is counted, as openDocument checks.
    await openDocument(tester);
    expect(inventory.reportQueries, isNotEmpty);
    expect(inventory.reportQueries.every((q) => q == 'layout=2'), isTrue);

    await tapText(tester, 'Máy dệt số 2');
    // No default quantities in the master data: status 03 is a status like the others.
    await chooseStatus(tester, '03 · Không tìm thấy');
    expect(quantityOf(tester), '1');
    // No departments in the master data: no way to all of them.
    await tapOn(tester, find.byType(DepartmentField));
    expect(find.text('Chọn BP sử dụng kiểm kê'), findsOneWidget);
    expect(find.text('Tất cả bộ phận'), findsNothing);
    await tester.tap(find.byTooltip('Đóng'));
    await tester.pumpAndSettle();
    await confirm(tester);
    expect(inventory.posted.single['counted_quantity'], 1);
    expect(inventory.posted.single['status'], '03 - Không tìm thấy');
    // The row just written joins the copy in the old layout and is read back from it.
    await tapText(tester, 'TS đã KK');
    expect(find.text('Máy dệt số 2'), findsOneWidget);

    // The server has no delete mark: DKK-MSG06, and nothing changes.
    await openRows(tester, 'A1');
    await tester.tap(find.byTooltip('Đánh dấu xóa'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Xóa'));
    await tester.pumpAndSettle();
    expect(find.text('Không đánh dấu xóa được: Máy chủ chưa hỗ trợ đánh dấu xóa. Vui lòng thử lại.'), findsOneWidget);
    expect(find.text('Đã đánh dấu xóa'), findsNothing);
  });

  testWidgets('a scan is marked as deleted from Chi tiết lần quét', (tester) async {
    await pumpApp(tester);
    await openDocument(tester);
    await tapText(tester, 'TS đã KK');
    await openRows(tester, 'A1');
    expect(rowsTitle(1), findsOneWidget);

    // DKK-MSG04, and Hủy sends nothing.
    await tester.tap(find.byTooltip('Đánh dấu xóa'));
    await tester.pumpAndSettle();
    expect(find.text('Bạn chắc chắn muốn đánh dấu xóa dữ liệu kiểm kê không?'), findsOneWidget);
    expect(find.text('A1 · Lần 1 · 02/12/2026 08:05 · SL 1'), findsOneWidget);
    await tapText(tester, 'Hủy');
    expect(inventory.markRequests, isEmpty);
    expect(find.byTooltip('Đánh dấu xóa'), findsOneWidget);

    // DKK-MSG06: the server refuses, nothing changes.
    inventory.markError = 'record_changed';
    await tester.tap(find.byTooltip('Đánh dấu xóa'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Xóa'));
    await tester.pumpAndSettle();
    expect(
      find.text('Không đánh dấu xóa được: Dòng kiểm kê trong file BBKK vừa thay đổi. Vui lòng thử lại.'),
      findsOneWidget,
    );
    expect(find.text('Đã đánh dấu xóa'), findsNothing);
    expect(find.byTooltip('Đánh dấu xóa'), findsOneWidget);
    expect(find.text('Đủ'), findsWidgets);

    // DKK-MSG05: marked in the file, and the row reads as deleted at once.
    inventory.markError = null;
    await tester.tap(find.byTooltip('Đánh dấu xóa'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Xóa'));
    await tester.pumpAndSettle();
    expect(find.text('Đã đánh dấu X vào cột Đánh dấu xóa trong file BBKK'), findsOneWidget);
    expect(find.text('Đã đánh dấu xóa'), findsOneWidget);
    expect(find.byTooltip('Đánh dấu xóa'), findsNothing);
    // Still listed, and still counted in the title of the list.
    expect(rowsTitle(1), findsOneWidget);
    expect(inventory.marked, {'OTHER-20261202080000-000001'});
    expect(inventory.markRequests.last.id, 'OTHER-20261202080000-000001');
    expect(inventory.markRequests.last.device, matches(RegExp(r'^SM-S901E #[0-9A-F]{8}$')));
    expect(await inventoryStore.queued(), isEmpty, reason: 'a delete mark is never queued');

    // The asset is uncounted again, here and on the list of TS chưa KK.
    await tester.tap(find.byTooltip('Đóng'));
    await tester.pumpAndSettle();
    expect(find.text('Chưa có tài sản đã kiểm'), findsOneWidget);
    await tapText(tester, 'TS chưa KK');
    expect(find.text('Máy dệt số 1'), findsOneWidget);
    // The file says the same when it is read again.
    await tapText(tester, 'Làm mới');
    expect(find.text('Máy dệt số 1'), findsOneWidget);
    await tester.tap(find.byTooltip('Quay lại Chọn chứng từ'));
    await tester.pumpAndSettle();
    expect(find.text('BP 671101041 · 0/3'), findsOneWidget);
  });

  testWidgets('TS đã KK: Đổi BP, and Tiếp tục kiểm kê for an asset of the document and one outside it', (tester) async {
    Map<String, dynamic> fileRow(String id, String asset, String name, String bp, String bpName, int quantity) => {
      'transaction_id': id,
      'document': _doc,
      'department_code': bp,
      'department_name': bpName,
      'asset_code': asset,
      'asset_name': name,
      'unit': '',
      'book_quantity': 0,
      'counted_quantity': quantity,
      'status': '01 - Đang sử dụng',
      'note': '',
      'performed_date': '02/12/2026',
      'performed_time': '09:00:00',
      'device': 'PDA #OTHER',
    };
    inventory.file.addAll([
      // A3 counted under a department other than its book department.
      fileRow('OTHER-20261202090000-000002', 'A3', 'Máy dệt số 3', '671101051', 'Xưởng PPKD', 1),
      // X9 is outside this document; the data file lists it under another one, as "Máy ép", "Cái".
      fileRow('OTHER-20261202090000-000003', 'X9', '', '671101041', 'Xưởng Cắt quai dệt', 2),
    ]);
    await pumpApp(tester);
    await tester.tap(find.text('Chọn nhà máy'));
    await tester.pumpAndSettle();
    await tapText(tester, 'Nhà máy túi CASLA 1');
    await syncDocuments(tester);
    await tapText(tester, 'BP 671101041 · 2/3');
    await tapText(tester, 'TS đã KK');

    // Name and unit of the asset outside the document come from the data file.
    expect(find.text('Máy ép'), findsOneWidget);
    // Tap the name, outside the small corner icon.
    await tapText(tester, 'Máy dệt số 3');
    expect(find.byTooltip('Bỏ tài sản'), findsOneWidget);
    expect(find.textContaining('CHI TIẾT LẦN QUÉT · ', findRichText: true), findsNothing);
    await tapText(tester, 'TS đã KK');

    await tapOn(tester, find.byTooltip('Tìm theo'));
    await tapText(tester, 'Trạng thái TS sau KK');
    await tapOn(tester, find.byTooltip('Chọn giá trị lọc'));
    await tapText(tester, '02 · Không sử dụng');
    expect(find.text('Máy dệt số 3'), findsNothing, reason: 'The book status is not the counted status');
    await tapOn(tester, find.byTooltip('Tìm theo'));
    await tapText(tester, 'BP kiểm kê');
    await tapOn(tester, find.byTooltip('Chọn giá trị lọc'));
    await tapText(tester, 'Xưởng PPKD · 671101051');
    expect(find.text('Máy dệt số 3'), findsOneWidget);
    expect(find.text('Máy dệt số 1'), findsNothing);
    await tapOn(tester, find.byTooltip('Tìm theo'));
    await tapText(tester, 'Trạng thái KK');
    await tapOn(tester, find.byTooltip('Chọn giá trị lọc'));
    await tapOn(tester, find.widgetWithText(PopupMenuItem<String>, 'Đổi BP'));
    expect(find.text('Máy dệt số 3'), findsOneWidget);
    expect(find.text('Máy dệt số 1'), findsNothing);
    expect(find.text('Máy ép'), findsNothing, reason: 'an asset outside the document is never Đổi BP');
    await tapOn(tester, find.byTooltip('Chọn giá trị lọc'));
    await tapText(tester, 'Tất cả trạng thái KK');

    await openRows(tester, 'A3');
    expect(find.text('02 · Không sử dụng'), findsOneWidget);
    expect(find.text('01 · Đang sử dụng'), findsOneWidget);
    expect(find.text('Thực tế'), findsNothing);
    expect(find.text('→ BP mới: 671101051 · Xưởng PPKD'), findsOneWidget);
    await tester.tap(find.byTooltip('Đóng'));
    await tester.pumpAndSettle();

    // Tiếp tục kiểm kê: the asset on the Kiểm kê tab as if scanned.
    await tapOn(tester, find.bySemanticsLabel('Tiếp tục kiểm kê A3'));
    expect(find.text('BP sử dụng: 671101041 · Xưởng Cắt quai dệt'), findsOneWidget);
    expect(find.text('Tài sản đã được quét trong chứng từ'), findsOneWidget);
    expect(quantityOf(tester), '1');

    // An asset outside the document is loaded from its rows and the data file.
    await tapText(tester, 'TS đã KK');
    await tapOn(tester, find.bySemanticsLabel('Tiếp tục kiểm kê X9'));
    expect(find.text('Tài sản nằm ngoài chứng từ kiểm kê!'), findsOneWidget);
    expect(find.text('Máy ép'), findsOneWidget);
    expect(quantityOf(tester), '1');
    await confirm(tester);
    final row = inventory.posted.single;
    expect(row['asset_code'], 'X9');
    expect(row['asset_name'], 'Máy ép');
    expect(row['unit'], 'Cái');
    expect(row['book_quantity'], 0);
    expect(row['note'], 'Không có trong BBKK');
  });

  group('KK04.5 Nhập mã tài sản', () {
    Future<void> openManual(WidgetTester tester) async {
      await openDocument(tester);
      await tapText(tester, 'Kiểm kê');
      await tapText(tester, 'Nhập tay');
      expect(find.text('Nhập mã tài sản'), findsOneWidget);
      expect(find.text('$_doc · Xưởng Cắt quai dệt'), findsOneWidget);
    }

    Future<void> typeCode(WidgetTester tester, String code) async {
      await tester.enterText(find.byKey(const ValueKey('manual-code')), code);
      await tester.pumpAndSettle();
    }

    VoidCallback? confirmAction(WidgetTester tester) =>
        tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Xác nhận')).onPressed;

    testWidgets('manual Check shows the shortage without a snackbar before the first scan', (tester) async {
      await pumpApp(tester);
      await openManual(tester);
      await typeCode(tester, 'A3');
      await tapText(tester, 'Check');
      expect(find.text('Thiếu 2'), findsOneWidget);
      expect(find.byType(SnackBar), findsNothing);
      expect(inventory.posted, isEmpty);
    });

    testWidgets('TH1: an asset of the open document is entered like a scan, with the reason in its note', (
      tester,
    ) async {
      await pumpApp(tester);
      await openManual(tester);
      expect(confirmAction(tester), isNull, reason: 'locked while the code is empty');
      expect(find.text('Tem QR hỏng, mờ, rách'), findsOneWidget);

      // Already counted up to its book quantity: KK-MSG04.
      await typeCode(tester, 'A1');
      expect(find.text('Số lượng KK vượt quá SL sổ sách'), findsOneWidget);

      // Trimmed, and found whatever the case.
      await typeCode(tester, '  a3 ');
      expect(find.text('Số lượng KK vượt quá SL sổ sách'), findsNothing);
      expect(find.text('Tài sản nằm ngoài chứng từ kiểm kê!'), findsNothing);
      expect(find.text('Máy dệt số 3'), findsOneWidget);
      expect(find.text('BP sử dụng: 671101041 · Xưởng Cắt quai dệt'), findsOneWidget);
      expect(find.text('Kết quả kiểm kê'), findsOneWidget);
      expect(find.byKey(const ValueKey('manual-name')), findsNothing);
      // Defaults: the book status, the book department, what is missing.
      expect(find.text('02 · Không sử dụng'), findsWidgets);
      expect(tester.widget<Text>(find.byKey(const ValueKey('count-department'))).data, 'Xưởng Cắt quai dệt');
      expect(quantityOf(tester), '2');

      // KK-MSG18 under the quantity; the row is not written and what was typed stays.
      await typeQuantity(tester, '0');
      await confirm(tester);
      expect(
        find.text(
          'SL kiểm kê = 0 không áp dụng cho trạng thái 02 · Không sử dụng. '
          'Vui lòng nhập SL hoặc chọn trạng thái khác.',
        ),
        findsOneWidget,
      );
      expect(await inventoryStore.queued(), isEmpty);
      // KK-MSG16.
      await typeQuantity(tester, '-1');
      expect(find.textContaining('không áp dụng cho trạng thái'), findsNothing, reason: 'a new quantity hides it');
      await confirm(tester);
      expect(find.text('Tổng SL kiểm kê của A3 sau điều chỉnh không được nhỏ hơn 0 (đã quét 0).'), findsOneWidget);
      expect(await inventoryStore.queued(), isEmpty);
      // An empty quantity locks Xác nhận.
      await typeQuantity(tester, '');
      expect(confirmAction(tester), isNull);

      await typeQuantity(tester, '1');
      await tester.enterText(find.byType(TextField).last, 'ở kho');
      await tester.pumpAndSettle();
      await confirm(tester);

      expect(find.text('Nhập mã tài sản'), findsNothing);
      expectEmptyForm(tester);
      final row = inventory.posted.single;
      expect(row['asset_code'], 'A3', reason: 'written as the data file spells it');
      expect(row['asset_name'], 'Máy dệt số 3');
      expect(row['unit'], 'Chiếc');
      expect(row['book_quantity'], 2);
      expect(row['counted_quantity'], 1);
      expect(row['status'], '02 - Không sử dụng');
      expect(row['department_code'], '671101041');
      expect(row['note'], 'Nhập tay: Tem QR hỏng, mờ, rách. ở kho');
      expect(row['device'], matches(RegExp(r'^SM-S901E #[0-9A-F]{8}$')));
      expect(row['transaction_id'], matches(RegExp(r'^[0-9A-F]{8}-\d{14}-000001$')));
      expect(row['performed_date'], matches(RegExp(r'^\d{2}/\d{2}/\d{4}$')));
      expect(row['performed_time'], matches(RegExp(r'^\d{2}:\d{2}:\d{2}$')));

      await tapText(tester, 'TS đã KK');
      expect(find.text('Máy dệt số 3'), findsOneWidget);
    });

    testWidgets('TH2: an asset of another document is outside the document, under any quantity', (tester) async {
      await pumpApp(tester);
      await openManual(tester);
      await typeCode(tester, 'x9');
      // NT-MSG01; name and unit from the data file; no book figures, no Check.
      expect(find.text('Tài sản nằm ngoài chứng từ kiểm kê!'), findsOneWidget);
      expect(find.text('Máy ép'), findsOneWidget);
      expect(find.text('Kết quả kiểm kê'), findsNothing);
      expect(find.byKey(const ValueKey('manual-name')), findsNothing);
      expect(find.text('01 · Đang sử dụng'), findsOneWidget);
      expect(tester.widget<Text>(find.byKey(const ValueKey('count-department'))).data, 'Xưởng Cắt quai dệt');
      expect(quantityOf(tester), '1');

      await tapText(tester, 'Tem QR hỏng, mờ, rách');
      expect(find.text('TS chưa được dán tem QR'), findsOneWidget);
      expect(find.text('Thiết bị quét lỗi'), findsOneWidget);
      await tapText(tester, 'Tem QR bị mất');

      // No KK-MSG18 and no KK-MSG16 outside the document.
      await typeQuantity(tester, '0');
      await tester.enterText(find.byType(TextField).last, 'tầng 2');
      await tester.pumpAndSettle();
      await confirm(tester);
      expectEmptyForm(tester);
      final row = inventory.posted.single;
      expect(row['asset_code'], 'X9');
      expect(row['asset_name'], 'Máy ép');
      expect(row['unit'], 'Cái');
      expect(row['book_quantity'], 0);
      expect(row['counted_quantity'], 0);
      expect(row['status'], '01 - Đang sử dụng');
      expect(row['department_code'], '671101041');
      expect(row['note'], 'Nhập tay: Tem QR bị mất. Không có trong BBKK. tầng 2');

      await tapText(tester, 'Nhập tay');
      expect(find.text('Nhập mã tài sản'), findsOneWidget);
      expect(find.text('Đã ghi vào biên bản kiểm kê'), findsNothing);
      expect(tester.widget<TextField>(find.byKey(const ValueKey('manual-code'))).controller!.text, '');
      expect(find.text('Tem QR hỏng, mờ, rách'), findsOneWidget);
      expect(find.text('Tem QR bị mất'), findsNothing);
      expect(find.widgetWithText(TextField, 'tầng 2'), findsNothing);
      expect(confirmAction(tester), isNull);
      expect(inventory.posted, hasLength(1));
    });

    testWidgets('TH3: an asset the data file does not know needs a name', (tester) async {
      await pumpApp(tester);
      await openManual(tester);
      await typeCode(tester, 'NEW-01');
      expect(find.text('Tài sản nằm ngoài chứng từ kiểm kê!'), findsNothing);
      expect(find.text('Kết quả kiểm kê'), findsNothing);
      expect(find.byKey(const ValueKey('manual-name')), findsOneWidget);
      expect(find.byKey(const ValueKey('manual-unit')), findsOneWidget);
      expect(quantityOf(tester), '1');
      // The unit next to the quantity while none is typed.
      expect(find.text('ĐVT'), findsOneWidget);
      expect(confirmAction(tester), isNull, reason: 'locked until the asset has a name');

      await tester.enterText(find.byKey(const ValueKey('manual-name')), 'Máy khâu');
      await tester.enterText(find.byKey(const ValueKey('manual-unit')), 'Bộ');
      await tester.pumpAndSettle();
      expect(confirmAction(tester), isNotNull);
      expect(find.text('ĐVT'), findsNothing);
      await typeQuantity(tester, '-2');
      await confirm(tester);

      expectEmptyForm(tester);
      final row = inventory.posted.single;
      expect(row['asset_code'], 'NEW-01', reason: 'written as typed');
      expect(row['asset_name'], 'Máy khâu');
      expect(row['unit'], 'Bộ');
      expect(row['book_quantity'], 0);
      expect(row['counted_quantity'], -2);
      expect(row['note'], 'Nhập tay: Tem QR hỏng, mờ, rách. Không có trong BBKK');
    });

    testWidgets('a code or a note the report cannot take is refused, not cleaned', (tester) async {
      await pumpApp(tester);
      await openManual(tester);
      await typeCode(tester, '=1+1');
      await tester.enterText(find.byKey(const ValueKey('manual-name')), 'Máy');
      await tester.pumpAndSettle();
      await confirm(tester);
      expect(find.textContaining('Mã tài sản =1+1 không ghi được vào biên bản'), findsOneWidget);

      await typeCode(tester, 'A' * 41);
      await tester.enterText(find.byKey(const ValueKey('manual-name')), 'Máy');
      await tester.pumpAndSettle();
      await confirm(tester);
      expect(find.textContaining('Mã tài sản ${'A' * 41} không ghi được vào biên bản'), findsOneWidget);

      await typeCode(tester, 'A2');
      await tester.enterText(find.byType(TextField).last, '=SUM(A1)');
      await tester.pumpAndSettle();
      await confirm(tester);
      expect(find.text('Ghi chú không được bắt đầu bằng dấu =, +, - hoặc @.'), findsOneWidget);
      expect(await inventoryStore.queued(), isEmpty);
      expect(inventory.posted, isEmpty);
    });

    testWidgets('a label read meanwhile is ignored, and Back saves nothing', (tester) async {
      await pumpApp(tester);
      await openManual(tester);
      await typeCode(tester, 'A3');

      // The PDA reads a label while KK04.5 is on top of the document.
      tester.widget<PdaScanListener>(find.byType(PdaScanListener, skipOffstage: false)).onScan(qr('A2'));
      await tester.pumpAndSettle();
      expect(find.text('Nhập mã tài sản'), findsOneWidget);
      expect(find.text('Máy dệt số 3'), findsOneWidget);

      await tester.tap(find.byTooltip('Quay lại, không lưu'));
      await tester.pumpAndSettle();
      expect(find.text('Nhập mã tài sản'), findsNothing);
      // KK04.1: the label read meanwhile did not load A2 underneath.
      expectEmptyForm(tester);
      expect(find.text('Máy dệt số 2'), findsNothing);
      expect(await inventoryStore.queued(), isEmpty);
      expect(inventory.posted, isEmpty);
      // Nothing is kept as a draft either.
      tester.state<NavigatorState>(find.byType(Navigator)).popUntil((route) => route.isFirst);
      await tester.pumpAndSettle();
      await tapText(tester, 'BP 671101041 · 1/3');
      expect(find.textContaining('Đã khôi phục'), findsNothing);
    });

    testWidgets('the tab bar is the same height on every screen of a document', (tester) async {
      await tester.binding.setSurfaceSize(const Size(390, 844));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await pumpApp(tester);
      await openDocument(tester);
      double bar() => tester.getSize(find.byType(DocTabBar)).height;
      final onList = bar();
      final tabs = find.byType(DocTabBar);
      final firstTab = find.descendant(of: tabs, matching: find.byType(InkWell)).first;
      // Top border plus eight logical pixels of padding.
      expect(tester.getTopLeft(firstTab) - tester.getTopLeft(tabs), const Offset(9, 9));
      await tapText(tester, 'Kiểm kê');
      final onCount = bar();
      expect(tester.getSize(find.byType(ConfirmBar)).height, 51);
      await tapText(tester, 'Nhập tay');
      expect(find.text('Nhập mã tài sản'), findsOneWidget);
      final onManual = bar();
      // Its tabs lead out of KK04.5, to the tab picked.
      await tapText(tester, 'TS đã KK');
      expect(find.text('Nhập mã tài sản'), findsNothing);
      expect(find.text('Máy dệt số 1'), findsOneWidget);
      final onCounted = bar();
      expect({onList, onCount, onManual, onCounted}, hasLength(1));
      expect(onList, 49);
    });
  });
}
