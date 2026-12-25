// Run on Android with a separate applicationIdSuffix (.smoke).
// SQLite and the UI are real. The session and inventory API use test fixtures.
import 'package:casla_asset/src/app.dart';
import 'package:casla_asset/src/auth/session_controller.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:casla_asset/src/ui/inventory/entry_fields.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/inventory_flow_test.dart' show InventoryServer;
import '../test/support/fake_server.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('Manual count uses the selected plant and status default, then drains the SQLite queue', (tester) async {
    final server = FakeServer();
    final inventory = InventoryServer(server);
    final store = MemorySessionStore()..session = storedSession();
    server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
    server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson()});
    final controller = SessionController(api: makeClient(server, store), store: store);
    final db = await SqliteInventoryStore.open();
    await controller.start();
    await tester.pumpWidget(
      CaslaApp(controller: controller, inventoryStore: db, deviceName: () async => 'Android test'),
    );

    Future<void> waitFor(Finder target) async {
      final deadline = DateTime.now().add(const Duration(seconds: 15));
      // KK01 briefly shows the placeholder before loading the master lists.
      do {
        if (DateTime.now().isAfter(deadline)) fail('Timed out waiting for $target');
        await tester.pump(const Duration(milliseconds: 100));
        if (target.evaluate().isNotEmpty) await tester.pumpAndSettle();
      } while (target.evaluate().isEmpty);
    }

    Future<void> tap(Finder target) async {
      await waitFor(target);
      await tester.ensureVisible(target.last);
      await tester.pumpAndSettle();
      await tester.tap(target.last);
      await tester.pumpAndSettle();
    }

    await tap(find.text('Chọn nhà máy'));
    await tap(find.text('Nhà máy túi CASLA 1'));
    await tap(find.byTooltip('Đồng bộ chứng từ'));
    await tap(find.text('BP 671101041 · 1/3'));
    await tap(find.text('Kiểm kê'));
    await tap(find.text('Nhập tay'));
    await tester.enterText(find.byKey(const ValueKey('manual-code')), '  a3 ');
    await waitFor(find.text('Máy dệt số 3'));
    final quantity = find.descendant(of: find.byType(QuantityStepper), matching: find.byType(TextField));
    expect(tester.widget<TextField>(quantity).controller!.text, '2');
    await tap(find.byType(DepartmentField));
    await tap(find.text('Tất cả bộ phận'));
    expect(find.text('671301001'), findsNothing);
    await tap(find.text('Kho thành phẩm'));
    await tap(find.byType(StatusField));
    await tap(find.text('03 · Không tìm thấy'));
    expect(tester.widget<TextField>(quantity).controller!.text, '0');
    await tap(find.widgetWithText(FilledButton, 'Xác nhận'));
    await waitFor(find.text('Nhập tay'));
    final deadline = DateTime.now().add(const Duration(seconds: 15));
    while ((await db.queued()).isNotEmpty && DateTime.now().isBefore(deadline)) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(await db.queued(), isEmpty);
    final row = inventory.posted.single;
    expect(row['asset_code'], 'A3');
    expect(row['department_code'], '671101099');
    expect(row['status'], '03 - Không tìm thấy');
    expect(row['counted_quantity'], 0);
    await tester.pumpWidget(const SizedBox());
  });
}
