import 'dart:async';

import 'package:casla_asset/src/auth/session_controller.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/inventory/api.dart';
import 'package:casla_asset/src/inventory/controller.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:casla_asset/src/inventory/sync.dart';
import 'package:casla_asset/src/ui/inventory/kk01_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_server.dart';

// The same plant, document and asset in two periods. Only the book quantity differs: 1 in
// December 2026, 22 in January 2027. A row for January that carries 1 is December's number
// written into January's report.
const _doc = '6711120001_01';

Map<String, dynamic> _data(int bookQuantity) => {
  'values': [
    ['Chứng từ kiểm kê', 'Plant', 'Mã BP sử dụng', 'BP sử dụng', 'Mã Tài Sản', 'Tên tài sản', 'ĐVT', 'SL sổ sách', 'Trạng thái TSCD'],
    [_doc, 6711, 671101041, 'Xưởng Cắt', 'A1', 'Máy dệt số 1', 'Chiếc', bookQuantity, '01 - Đang sử dụng'],
  ],
};

void main() {
  late FakeServer server;
  late InventoryController inventory;
  late SessionController session;
  late DateTime clock;

  /// Every row the write endpoint received, with the period of the URL it was sent to.
  final written = <({String period, num book, num counted})>[];

  /// While set, January's data file does not answer.
  Completer<void>? januaryData;

  setUp(() {
    written.clear();
    januaryData = null;
    clock = DateTime(2026, 12, 31, 23, 40);
    server = FakeServer();
    final store = MemorySessionStore()..session = storedSession();
    server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
    server.handlers['/inventory/master'] = (_, _) async => jsonResponse(200, {
      'plants': [
        {'company_code': '6710', 'company_name': 'Công ty CASLA', 'plant': '6711', 'plant_name': 'Nhà máy túi CASLA 1'},
      ],
      'statuses': [
        {'code': '01', 'name': 'Đang sử dụng'},
        {'code': '03', 'name': 'Không tìm thấy'},
      ],
    });
    server.handlers['/inventory/6711/1226/data'] = (_, _) async => jsonResponse(200, _data(1));
    server.handlers['/inventory/6711/0127/data'] = (_, _) async {
      await januaryData?.future;
      return jsonResponse(200, _data(22));
    };
    for (final period in ['1226', '0127']) {
      server.handlers['/inventory/6711/$period/records'] = (request, body) async {
        if (request.method == 'GET') return jsonResponse(200, {'values': <Object?>[]});
        final records = (body['records'] as List).cast<Map<String, dynamic>>();
        for (final r in records) {
          written.add((period: period, book: r['book_quantity'] as num, counted: r['counted_quantity'] as num));
        }
        return jsonResponse(200, {
          'results': [
            for (final r in records) {'transaction_id': r['transaction_id'], 'status': 'written'},
          ],
          'file_created': false,
        });
      };
    }
    final api = makeClient(server, store);
    session = SessionController(api: api, store: store);
    final sync = SyncEngine(api: InventoryApi(api), store: MemoryInventoryStore(), userId: () => userJson()['id'] as String);
    inventory = InventoryController(sync: sync, now: () => clock);
  });

  Future<void> pumpKk01(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.6;
    addTearDown(tester.view.reset);
    await session.start();
    await inventory.start(deviceName: () async => 'SM-S901E');
    await tester.pumpWidget(MaterialApp(home: DocumentPickerScreen(session: session, inventory: inventory)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Chọn nhà máy'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Nhà máy túi CASLA 1').last);
    await tester.pumpAndSettle();
  }

  /// Takes the screen down before the controller and its retry timer.
  Future<void> finish(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    inventory.dispose();
  }

  Future<void> tapSearch(WidgetTester tester) async {
    // The sync button of KK01 (CR 2026-12-15: it replaces "Tìm kiếm").
    await tester.tap(find.byTooltip('Đồng bộ chứng từ'));
    await tester.pump();
    await tester.pump();
  }

  /// Opens the department of the document on KK01, when the screen lets it.
  Future<bool> tryOpenDocument(WidgetTester tester) async {
    final chip = find.textContaining('BP 671101041 · ');
    if (chip.evaluate().isEmpty) return false;
    await tester.tap(chip.last, warnIfMissed: false);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    return find.text('TS chưa KK').evaluate().isNotEmpty;
  }

  /// Loads the asset into the count form, when the list shows it.
  Future<void> tryLoadAsset(WidgetTester tester) async {
    final asset = find.text('Máy dệt số 1');
    if (asset.evaluate().isEmpty) return;
    await tester.tap(asset.last, warnIfMissed: false);
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
  }

  Future<void> tryConfirm(WidgetTester tester) async {
    final button = find.widgetWithText(FilledButton, 'Xác nhận');
    if (button.evaluate().isEmpty) return;
    await tester.ensureVisible(button);
    await tester.tap(button, warnIfMissed: false);
    await tester.pumpAndSettle();
  }

  // Start: December's result on KK01 (book quantity 1), the period left on "the current month".
  // Order: after midnight the sync asks for January and the answer is held; meanwhile the user tries to open the December document
  // and load the asset; then January (book quantity 22) answers and the user presses Xác nhận.
  testWidgets('a form opened while the next period is being searched never sends last month\'s book quantity to the new month', (
    tester,
  ) async {
    await pumpKk01(tester);
    await tapSearch(tester);
    await tester.pumpAndSettle();
    expect(find.textContaining('BP 671101041 · 0/1'), findsOneWidget);

    clock = DateTime(2027, 1, 1, 0, 10);
    januaryData = Completer<void>();
    await tapSearch(tester);
    expect(inventory.searching, isTrue);

    final opened = await tryOpenDocument(tester);
    await tryLoadAsset(tester);

    januaryData!.complete();
    januaryData = null;
    await tester.pumpAndSettle();
    await tryConfirm(tester);

    expect(
      written.where((w) => w.period == '0127' && w.book == 1),
      isEmpty,
      reason: 'December\'s book quantity went to January\'s report',
    );
    // The list is closed while a search is out.
    expect(opened, isFalse, reason: 'a document of the result being replaced was opened');

    // Once January is on screen the user counts against January's book.
    expect(await tryOpenDocument(tester), isTrue);
    await tryLoadAsset(tester);
    await tryConfirm(tester);
    expect(written, [(period: '0127', book: 22, counted: 22)]);
    await finish(tester);
  });

  // The document stays open across midnight: its rows still belong to December.
  testWidgets('a December document left open across midnight still writes to December', (tester) async {
    await pumpKk01(tester);
    await tapSearch(tester);
    await tester.pumpAndSettle();
    expect(await tryOpenDocument(tester), isTrue);
    await tester.pumpAndSettle();

    clock = DateTime(2027, 1, 1, 0, 10);
    await tryLoadAsset(tester);
    await tryConfirm(tester);

    expect(written, [(period: '1226', book: 1, counted: 1)]);
    await finish(tester);
  });
}
