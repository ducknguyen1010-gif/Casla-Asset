import 'dart:async';
import 'dart:io';

import 'package:casla_asset/src/app.dart';
import 'package:casla_asset/src/auth/saved_login.dart';
import 'package:casla_asset/src/auth/session_controller.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/update/update_checker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'support/fake_server.dart';

const apkBytes = [80, 75, 3, 4, 1, 2, 3, 4, 5, 6];
final apkSha256 = 'a' * 64;

Map<String, dynamic> versionJson({int build = 7, int minBuild = 0, String notes = ''}) => {
  'latest': {
    'version': '1.3.0',
    'build': build,
    'notes': notes,
    'mandatory': minBuild == build,
    'size': apkBytes.length,
    'sha256': apkSha256,
  },
  'min_build': minBuild,
  'download_page_url': 'https://elsewhere.example/app/download/latest.apk',
};

void main() {
  final base = Uri.parse('http://worker.test/');

  group('UpdateChecker', () {
    late int calls;
    late http.Response Function() answer;
    late DateTime clock;
    final opened = <Uri>[];

    UpdateChecker checker({int? installed = 5}) => UpdateChecker(
      baseUrl: base,
      installedBuild: () async => installed,
      open: (url) async {
        opened.add(url);
        return true;
      },
      now: () => clock,
      httpClient: MockClient((request) async {
        expect(request.url.path, '/app/version');
        expect(request.headers.containsKey('Authorization'), isFalse);
        calls++;
        return answer();
      }),
    );

    setUp(() {
      calls = 0;
      clock = DateTime(2026, 12, 8, 8);
      opened.clear();
      answer = () => jsonResponse(200, versionJson());
    });

    test('offers a newer build as optional', () async {
      final update = await checker().check();
      expect(update?.version, '1.3.0');
      expect(update?.build, 7);
      expect(update?.required, isFalse);
    });

    test('requires the update when the installed build is below min_build', () async {
      answer = () => jsonResponse(200, versionJson(minBuild: 6));
      expect((await checker().check())?.required, isTrue);
      // An installed build at the minimum is still allowed.
      expect((await checker(installed: 6).check())?.required, isFalse);
    });

    test('offers nothing when up to date, before the first release, or without a build number', () async {
      expect(await checker(installed: 7).check(), isNull);
      expect(await checker(installed: 8).check(), isNull);
      answer = () => jsonResponse(200, {'latest': null, 'min_build': 0});
      expect(await checker().check(), isNull);
      answer = () => jsonResponse(200, versionJson());
      expect(await checker(installed: null).check(), isNull);
    });

    test('treats every failure as no update', () async {
      answer = () => errorResponse(500, 'internal');
      expect(await checker().check(), isNull);
      answer = () => http.Response('<html>', 200);
      expect(await checker().check(), isNull);
      answer = () => throw const SocketException('offline');
      expect(await checker().check(), isNull);
    });

    test('keeps a required update while the server cannot be reached', () async {
      final updates = checker();
      answer = () => jsonResponse(200, versionJson(minBuild: 7));
      expect((await updates.check())?.required, isTrue);
      answer = () => throw const SocketException('offline');
      expect((await updates.check(force: true))?.required, isTrue);
    });

    test('asks the server at most once per interval unless forced', () async {
      final updates = checker();
      await updates.check();
      await updates.check();
      expect(calls, 1);
      await updates.check(force: true);
      expect(calls, 2);
      clock = clock.add(const Duration(hours: 2));
      await updates.check();
      expect(calls, 3);
    });

    test('opens only the configured Worker APK route and makes no APK request itself', () async {
      final updates = checker();
      await updates.check();
      expect(await updates.openDownload(), isTrue);
      expect(calls, 1);
      expect(opened.single, Uri.parse('http://worker.test/app/download/latest.apk'));
    });
  });

  group('in the app', () {
    late SessionController controller;

    Future<UpdateChecker> pumpWith(
      WidgetTester tester,
      Map<String, dynamic> version, {
      List<Uri>? opened,
      bool signedIn = false,
      bool browserAvailable = true,
    }) async {
      final server = FakeServer();
      final store = MemorySessionStore();
      if (signedIn) {
        store.session = storedSession();
        server.handlers['/auth/refresh'] = (_, _) async => FakeServer.offline();
      }
      controller = SessionController(api: makeClient(server, store), store: store, savedLogin: MemorySavedLoginStore());
      final updates = UpdateChecker(
        baseUrl: base,
        installedBuild: () async => 5,
        open: (url) async {
          opened?.add(url);
          return browserAvailable;
        },
        httpClient: MockClient((_) async => jsonResponse(200, version)),
      );
      await controller.start();
      await tester.pumpWidget(CaslaApp(controller: controller, updates: updates));
      await tester.pumpAndSettle();
      return updates;
    }

    testWidgets('a required update replaces every screen', (tester) async {
      final opened = <Uri>[];
      await pumpWith(tester, versionJson(minBuild: 7, notes: 'Sửa lỗi đồng bộ'), opened: opened);

      expect(find.text('Cần cập nhật ứng dụng'), findsOneWidget);
      expect(find.text('Sửa lỗi đồng bộ'), findsOneWidget);
      expect(find.text('Đăng nhập'), findsNothing);

      await tester.tap(find.text('Cập nhật'));
      await tester.pumpAndSettle();
      expect(opened.single, base.resolve('app/download/latest.apk'));
      expect(find.text('Cần cập nhật ứng dụng'), findsOneWidget);
      expect(find.text('Đăng nhập'), findsNothing);
    });

    testWidgets('a failed browser launch keeps the prompt with a copyable trusted URL', (tester) async {
      await pumpWith(tester, versionJson(), browserAvailable: false);
      await tester.tap(find.text('Cập nhật'));
      await tester.pumpAndSettle();
      expect(find.text('http://worker.test/app/download/latest.apk'), findsOneWidget);
      expect(find.text('Để sau'), findsOneWidget);
    });

    testWidgets('a required update also closes a screen that was open on top', (tester) async {
      final server = FakeServer();
      final store = MemorySessionStore()..session = storedSession();
      server.handlers['/auth/refresh'] = (_, _) async => FakeServer.offline();
      controller = SessionController(api: makeClient(server, store), store: store, savedLogin: MemorySavedLoginStore());
      // Nothing newer at first; the release becomes mandatory while the app is in the background.
      var version = versionJson(build: 5);
      final updates = UpdateChecker(
        baseUrl: base,
        installedBuild: () async => 5,
        open: (_) async => true,
        minInterval: Duration.zero,
        httpClient: MockClient((_) async => jsonResponse(200, version)),
      );
      await controller.start();
      await tester.pumpWidget(CaslaApp(controller: controller, updates: updates));
      await tester.pumpAndSettle();
      expect(find.text('Cần cập nhật ứng dụng'), findsNothing);

      // A screen on top of the home screen, as an open document is.
      unawaited(
        tester
            .state<NavigatorState>(find.byType(Navigator))
            .push(MaterialPageRoute<void>(builder: (_) => const Scaffold(body: Text('chứng từ đang mở')))),
      );
      await tester.pumpAndSettle();
      expect(find.text('chứng từ đang mở'), findsOneWidget);

      version = versionJson(minBuild: 7);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(find.text('Cần cập nhật ứng dụng'), findsOneWidget);
      expect(find.text('chứng từ đang mở'), findsNothing);
    });

    testWidgets('an optional update is a prompt the user can postpone', (tester) async {
      await pumpWith(tester, versionJson(notes: '- Quét nhanh hơn'));

      expect(find.text('Có bản mới 1.3.0'), findsOneWidget);
      expect(find.text('Quét nhanh hơn'), findsOneWidget);

      await tester.tap(find.text('Để sau'));
      await tester.pumpAndSettle();
      expect(find.text('Có bản mới 1.3.0'), findsNothing);
      expect(find.text('Cần cập nhật ứng dụng'), findsNothing);
    });

    testWidgets('a postponed update stays as a header button that reopens the prompt', (tester) async {
      final opened = <Uri>[];
      await pumpWith(tester, versionJson(), opened: opened, signedIn: true);
      await tester.tap(find.text('Để sau'));
      await tester.pumpAndSettle();

      final button = find.byTooltip('Có bản mới 1.3.0');
      expect(button, findsOneWidget);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.text('Có bản mới 1.3.0'), findsOneWidget);

      await tester.tap(find.text('Cập nhật'));
      await tester.pumpAndSettle();
      expect(opened.single, base.resolve('app/download/latest.apk'));
      expect(find.text('Để sau'), findsNothing);
      expect(button, findsOneWidget);
    });

    testWidgets('the sign-in screen has the same button in its corner', (tester) async {
      await pumpWith(tester, versionJson());
      await tester.tap(find.text('Để sau'));
      await tester.pumpAndSettle();

      expect(find.text('Đăng nhập'), findsWidgets);
      await tester.tap(find.byTooltip('Có bản mới 1.3.0'));
      await tester.pumpAndSettle();
      expect(find.text('Cập nhật'), findsOneWidget);
    });

    testWidgets('no header button when the app is up to date', (tester) async {
      await pumpWith(tester, versionJson(build: 5), signedIn: true);
      expect(find.byIcon(Icons.download), findsNothing);
    });

    testWidgets('nothing is shown when the app is up to date', (tester) async {
      await pumpWith(tester, versionJson(build: 5));
      expect(find.textContaining('Có bản mới'), findsNothing);
      expect(find.text('Cần cập nhật ứng dụng'), findsNothing);
    });
  });
}
