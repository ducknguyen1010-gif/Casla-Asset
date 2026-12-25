// Read-only role smoke test. Build in a separate application id with temporary QA credentials.
import 'dart:convert';

import 'package:casla_asset/src/app.dart';
import 'package:casla_asset/src/auth/api_client.dart';
import 'package:casla_asset/src/auth/kdf.dart';
import 'package:casla_asset/src/auth/session_controller.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/config.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('three business roles see only their assigned plant', (tester) async {
    expect(apiBaseUrl.host, anyOf('127.0.0.1', '10.0.2.2'));
    const plant = String.fromEnvironment('E2E_PLANT');
    const plantName = String.fromEnvironment('E2E_PLANT_NAME');
    final accounts = jsonDecode(const String.fromEnvironment('E2E_ROLES')) as List;
    expect(accounts, hasLength(3));
    /// Pumps until [finder] matches; real network and native calls take real time.
    Future<void> waitFor(Finder finder, {Duration timeout = const Duration(seconds: 60), String? what}) async {
      final end = DateTime.now().add(timeout);
      while (finder.evaluate().isEmpty) {
        if (DateTime.now().isAfter(end)) {
          fail('Timed out waiting for ${what ?? finder}.');
        }
        await tester.pump(const Duration(milliseconds: 100));
      }
      await tester.pump(const Duration(milliseconds: 200));
    }

    Future<void> tap(Finder finder) async {
      await waitFor(finder);
      await tester.ensureVisible(finder.last);
      await tester.pump(const Duration(milliseconds: 200));
      await tester.tap(finder.last);
      await tester.pump(const Duration(milliseconds: 300));
    }

    final inventoryStore = await SqliteInventoryStore.open();
    final store = SecureSessionStore();
    final api = ApiClient(baseUrl: apiBaseUrl, store: store, kdf: Kdf(), deviceName: deviceName);
    final controller = SessionController(api: api, store: store);
    await controller.start();
    // A session left by an earlier run on this device.
    if (controller.status != AuthStatus.signedOut) await controller.logout();

    await tester.pumpWidget(CaslaApp(controller: controller, inventoryStore: inventoryStore, deviceName: deviceName));
    for (final account in accounts) {
      await waitFor(find.text('Tài khoản'));
      final fields = find.byType(TextField);
      await tester.enterText(fields.at(0), account['identifier'] as String);
      await tester.enterText(fields.at(1), account['password'] as String);
      await tap(find.text('Đăng nhập'));
      await waitFor(find.text('Chọn nhà máy'));
      final master = await api.request('GET', 'inventory/master') as Map;
      expect(master['rights'], unorderedEquals(account['rights'] as List));
      expect((master['plants'] as List).single['plant'], plant);
      await tap(find.text('Chọn nhà máy'));
      await tap(find.text(plantName));
      await tap(find.byTooltip('Đồng bộ chứng từ'));
      final periods = await api.request('GET', 'inventory/periods') as Map;
      expect((periods['periods'] as List).every((p) => p['plant'] == plant), isTrue);
      await waitFor(find.textContaining('BP '));
      expect(await inventoryStore.queued(userId: controller.user!.id), isEmpty);
      debugPrint('RBAC_ANDROID_OK ${account['group']}');
      await controller.logout();
      await tester.pump(const Duration(milliseconds: 500));
    }
    await tester.pumpWidget(const SizedBox());
  });
}
