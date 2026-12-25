// End to end on a device or emulator, against a backend that is NOT production: the real
// app (native PBKDF2, secure storage, SQLite, HTTP) signs in, searches, opens a document,
// takes each asset given through the scanner and confirms it, and waits for the row to be
// written to the report. Run it on several devices at once to have them write to the same
// report at the same moment; E2E_GATE_URL lines their first Xác nhận up.
//
//   adb -s <device> reverse tcp:8787 tcp:8787
//   flutter build apk --debug --target=integration_test/inventory_e2e_test.dart //     --android-project-arg e2eIdSuffix=.e2e --dart-define-from-file=<file.json>
//   flutter drive -d <device> --driver=test_driver/integration_test.dart //     --use-application-binary=build/app/outputs/flutter-apk/app-debug.apk
//
// Build first and hand the APK over, as above. `flutter drive` uninstalls the app it is
// about to install, and without --use-application-binary it takes the package name from
// whatever APK an earlier build left in build/: on 2026-12-09 that removed the released app
// (vn.casla.casla_asset) from a PDA, with its session and its local data, before the
// `.e2e` build went on. With the APK given, only vn.casla.casla_asset.e2e is touched.
//
// The file gives API_BASE_URL (http://127.0.0.1:8787 with the reverse above), E2E_USER,
// E2E_PASSWORD, E2E_PLANT_NAME, E2E_DEPARTMENT, E2E_DOCUMENT, E2E_ASSETS ("code|name" joined
// by ";") and optionally E2E_GATE_URL (each device waits until a GET of it answers 200). Keep it out of git. It writes real
// rows through that backend: every asset given gets one row in the report of the current month.

import 'dart:io';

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

const _user = String.fromEnvironment('E2E_USER');
const _password = String.fromEnvironment('E2E_PASSWORD');
const _plantName = String.fromEnvironment('E2E_PLANT_NAME');
const _department = String.fromEnvironment('E2E_DEPARTMENT');
const _document = String.fromEnvironment('E2E_DOCUMENT');
const _assets = String.fromEnvironment('E2E_ASSETS');
const _gate = String.fromEnvironment('E2E_GATE_URL');

void _log(String message) {
  // The run log is how the two devices' timelines are compared afterwards.
  // ignore: avoid_print
  print('E2E ${DateTime.now().toIso8601String()} $message');
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('sign in, open the document, scan and confirm each asset, see it synced', (tester) async {
    expect(_user, isNotEmpty, reason: 'E2E_USER is not set');
    expect(apiBaseUrl.host, anyOf('127.0.0.1', 'localhost', '10.0.2.2'), reason: 'this test only runs against a local backend');
    final assets = [
      for (final item in _assets.split(';').where((item) => item.isNotEmpty)) (code: item.split('|').first, name: item.split('|').last),
    ];
    expect(assets, isNotEmpty, reason: 'E2E_ASSETS is not set');

    List<String> onScreen() => [
      for (final element in find.byType(Text).evaluate())
        (element.widget as Text).data ?? (element.widget as Text).textSpan?.toPlainText() ?? '',
    ].where((text) => text.isNotEmpty).take(60).toList();

    /// Pumps until [finder] matches; real network and native calls take real time.
    Future<void> waitFor(Finder finder, {Duration timeout = const Duration(seconds: 60), String? what}) async {
      final end = DateTime.now().add(timeout);
      while (finder.evaluate().isEmpty) {
        if (DateTime.now().isAfter(end)) {
          fail('Timed out waiting for ${what ?? finder}. On screen: ${onScreen()}');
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

    String? nextScan;
    await tester.pumpWidget(
      CaslaApp(controller: controller, inventoryStore: inventoryStore, deviceName: deviceName, scanner: (_) async => nextScan),
    );

    // Sign in through the form: prelogin, PBKDF2 on the device, login.
    await waitFor(find.text('Tài khoản'), what: 'the sign-in form');
    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), _user);
    await tester.enterText(fields.at(1), _password);
    await tester.pump(const Duration(milliseconds: 200));
    final signInAt = DateTime.now();
    await tap(find.text('Đăng nhập'));
    await waitFor(find.text('Chọn nhà máy'), what: 'KK01 after signing in');
    _log('signed in as $_user on ${await deviceName()} in ${DateTime.now().difference(signInAt).inMilliseconds} ms');

    // KK01: plant, sync (the current period is the default), open the department of the document.
    // The placeholder gives way to "Đang tải danh mục…" while the master data is read, and
    // the menu only opens once it is there.
    final menuEnd = DateTime.now().add(const Duration(seconds: 60));
    while (find.text(_plantName).evaluate().isEmpty) {
      expect(DateTime.now().isBefore(menuEnd), isTrue, reason: 'the plant list never opened');
      if (find.text('Chọn nhà máy').evaluate().isNotEmpty) await tester.tap(find.text('Chọn nhà máy').last);
      await tester.pump(const Duration(milliseconds: 500));
    }
    await tap(find.text(_plantName));
    await tap(find.byTooltip('Đồng bộ chứng từ'));
    await waitFor(find.text(_document), what: 'document $_document in the search result');
    await tap(find.textContaining('BP $_department · '));
    await waitFor(find.text('TS chưa KK'), what: 'the document screen');
    _log('document $_document open');

    // The Kiểm kê tab; every asset arrives through the scanner, as from the camera.
    await tap(find.text('Kiểm kê'));
    await waitFor(find.widgetWithText(FilledButton, 'Xác nhận'), what: 'the count form');

    if (_gate.isNotEmpty) {
      // Every device waits here until the host opens the gate, so their first rows go out together.
      _log('ready, waiting at the gate');
      final client = HttpClient()..connectionTimeout = const Duration(seconds: 2);
      final end = DateTime.now().add(const Duration(minutes: 15));
      var open = false;
      while (!open) {
        expect(DateTime.now().isBefore(end), isTrue, reason: 'the gate never opened');
        try {
          final response = await (await client.getUrl(Uri.parse(_gate))).close();
          await response.drain<void>();
          open = response.statusCode == 200;
        } on Object {
          open = false;
        }
        if (!open) await tester.pump(const Duration(milliseconds: 100));
      }
      client.close(force: true);
    }

    for (final asset in assets) {
      {
        nextScan = 'CT: $_document\r\nMã TS: ${asset.code}\r\nTên TS: ${asset.name}\r\nMã BP: $_department\r\nBP Sử dụng: e2e\r\nNgày đưa vào sử dụng: 01/01/2024';
        await tap(find.text('Quét QR'));
        await waitFor(find.text(asset.name), what: 'asset ${asset.code} on the form after the scan');
      }
      final confirmedAt = DateTime.now();
      _log('confirm ${asset.code}');
      await tap(find.widgetWithText(FilledButton, 'Xác nhận'));
      // Every notice the form shows on the way is logged once, with the time it appeared.
      final synced = find.text('Đồng bộ thành công · ${asset.code} · ${asset.name}');
      final seen = <String>{};
      final end = DateTime.now().add(const Duration(seconds: 120));
      while (synced.evaluate().isEmpty) {
        for (final text in onScreen().where((text) => text.contains('đồng bộ') || text.contains('Đồng bộ') || text.contains('Chờ'))) {
          if (seen.add(text)) _log('notice: $text');
        }
        if (DateTime.now().isAfter(end)) fail('No synced notice for ${asset.code}. On screen: ${onScreen()}');
        await tester.pump(const Duration(milliseconds: 100));
      }
      _log('synced ${asset.code} after ${DateTime.now().difference(confirmedAt).inMilliseconds} ms');
    }

    // Nothing of this user is left waiting on the device.
    final user = controller.user!;
    expect(await inventoryStore.queued(userId: user.id), isEmpty);
    _log('done, queue empty');

    await controller.logout();
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 300));
  });
}
