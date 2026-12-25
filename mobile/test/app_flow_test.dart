import 'package:casla_asset/src/app.dart';
import 'package:casla_asset/src/auth/saved_login.dart';
import 'package:casla_asset/src/auth/session_controller.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/ui/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_server.dart';

void main() {
  late FakeServer server;
  late MemorySessionStore store;
  late MemorySavedLoginStore saved;
  late SessionController controller;

  setUp(() {
    server = FakeServer();
    store = MemorySessionStore();
    saved = MemorySavedLoginStore();
    controller = SessionController(api: makeClient(server, store), store: store, savedLogin: saved);
  });

  Future<void> pumpApp(WidgetTester tester) async {
    await controller.start();
    await tester.pumpWidget(CaslaApp(controller: controller));
    await tester.pumpAndSettle();
  }

  // A field labelled by a LabeledField above it, or inside its own border.
  Finder field(String label) {
    final inside = find.widgetWithText(TextField, label);
    if (inside.evaluate().isNotEmpty) return inside;
    return find.descendant(of: find.widgetWithText(LabeledField, label), matching: find.byType(TextField));
  }

  group('start-up', () {
    test('a stored session opens the app without network', () async {
      store.session = storedSession();
      server.handlers['/auth/refresh'] = (_, _) async => FakeServer.offline();

      await controller.start();
      await Future<void>.delayed(Duration.zero);

      expect(controller.status, AuthStatus.signedIn);
      expect(store.session, isNotNull);
    });

    test('a stored temporary-password user goes straight to the password change', () async {
      store.session = storedSession(mustChange: true);
      server.handlers['/auth/refresh'] = (_, _) async => FakeServer.offline();

      await controller.start();
      expect(controller.status, AuthStatus.mustChangePassword);
    });

    test('a session revoked on the server signs out and says why', () async {
      store.session = storedSession();
      server.handlers['/auth/refresh'] = (_, _) async => errorResponse(401, 'session_invalid');

      await controller.start();
      await controller.revalidate();
      await Future<void>.delayed(Duration.zero);

      expect(controller.status, AuthStatus.signedOut);
      expect(controller.sessionExpired, isTrue);
    });

    test('an admin password reset while signed in brings back the forced change', () async {
      store.session = storedSession();
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens(mustChange: true));
      server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson(mustChangePassword: true)});

      await controller.start();
      await controller.revalidate();
      await Future<void>.delayed(Duration.zero);

      expect(controller.status, AuthStatus.mustChangePassword);
    });
  });

  for (final label in ['Tài khoản', 'Mật khẩu']) {
    testWidgets('both fields and the login button stay visible when tapping $label', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(360, 640);
      addTearDown(tester.view.reset);
      await pumpApp(tester);

      await tester.tap(field(label));
      await tester.pump();
      tester.view.viewInsets = const FakeViewPadding(bottom: 300);
      await tester.pumpAndSettle();

      expect(tester.getTopLeft(find.text('Tài khoản')).dy, greaterThanOrEqualTo(0));
      final button = find.widgetWithText(FilledButton, 'Đăng nhập');
      expect(tester.getBottomLeft(field('Mật khẩu')).dy, lessThanOrEqualTo(tester.getTopLeft(button).dy));
      expect(tester.getBottomLeft(button).dy, lessThanOrEqualTo(340));
      expect(tester.testTextInput.isVisible, isTrue);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.text('Nhập mật khẩu'), findsOneWidget);
      expect(button.hitTestable(), findsOneWidget);
      tester.view.resetViewInsets();
      await tester.pumpAndSettle();
      expect(button, findsOneWidget);
    });
  }

  testWidgets('empty fields are flagged without calling the server', (tester) async {
    await pumpApp(tester);
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.tap(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.pumpAndSettle();

    String? errorOf(String label) => tester.widget<TextField>(field(label)).decoration!.errorText;
    expect(errorOf('Tài khoản'), 'Nhập tài khoản');
    expect(errorOf('Mật khẩu'), 'Nhập mật khẩu');
    expect(server.requests, isEmpty);
  });

  testWidgets('a wrong password shows the shared message and clears the password', (tester) async {
    server.handlers['/auth/login'] = (_, _) async => errorResponse(401, 'invalid_credentials');
    await pumpApp(tester);

    await tester.enterText(field('Tài khoản'), 'NV001');
    await tester.enterText(field('Mật khẩu'), 'sai-mat-khau');
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.tap(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.pumpAndSettle();

    expect(find.text('Mã đăng nhập hoặc mật khẩu không đúng'), findsOneWidget);
    expect(tester.widget<TextField>(field('Mật khẩu')).controller!.text, isEmpty);
    expect(controller.status, AuthStatus.signedOut);
  });

  testWidgets('no network on first sign-in says so', (tester) async {
    server.handlers['/auth/login'] = (_, _) async => FakeServer.offline();
    await pumpApp(tester);

    await tester.enterText(field('Tài khoản'), 'NV001');
    await tester.enterText(field('Mật khẩu'), 'mat-khau-123');
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.tap(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.pumpAndSettle();

    expect(find.text('Không kết nối được máy chủ'), findsOneWidget);
  });

  testWidgets('temporary password: sign in, forced change, confirmation, then the app', (tester) async {
    server.handlers['/auth/login'] = (_, _) async => jsonResponse(200, tokens(mustChange: true));
    server.handlers['/auth/change-password'] = (_, _) async => jsonResponse(200, tokens(refresh: null));
    await pumpApp(tester);

    await tester.enterText(field('Tài khoản'), 'NV001');
    await tester.enterText(field('Mật khẩu'), 'TamThoi123');
    await tester.ensureVisible(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.tap(find.widgetWithText(FilledButton, 'Đăng nhập'));
    await tester.pumpAndSettle();

    expect(find.text('Đặt mật khẩu mới'), findsOneWidget);
    // No way around the change: there is no back route, only sign-out.
    expect(find.text('Đăng xuất'), findsOneWidget);

    final save = find.widgetWithText(FilledButton, 'Lưu mật khẩu mới');
    await tester.enterText(field('Mật khẩu tạm'), 'TamThoi123');
    await tester.enterText(field('Mật khẩu mới'), '12');
    await tester.pump();
    expect(tester.widget<FilledButton>(save).onPressed, isNull);

    await tester.enterText(field('Mật khẩu mới'), 'MatKhauMoi2026');
    await tester.enterText(field('Nhập lại mật khẩu mới'), 'MatKhauMoi2026');
    await tester.pump();
    expect(tester.widget<FilledButton>(save).onPressed, isNotNull);

    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();

    expect(find.text('Đã đổi mật khẩu'), findsOneWidget);
    expect(controller.status, AuthStatus.signedIn);

    final enter = find.widgetWithText(FilledButton, 'Vào ứng dụng');
    await tester.ensureVisible(enter);
    await tester.tap(enter);
    await tester.pumpAndSettle();
    expect(find.text('Biên bản kiểm kê'), findsOneWidget);
    await tester.tap(find.byTooltip('Tài khoản'));
    await tester.pumpAndSettle();
    expect(find.text('Nguyễn Văn A'), findsOneWidget);
  });

  testWidgets('wrong temporary password is flagged on its field', (tester) async {
    store.session = storedSession(mustChange: true);
    server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens(mustChange: true));
    server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson(mustChangePassword: true)});
    server.handlers['/auth/change-password'] = (_, _) async => errorResponse(401, 'invalid_credentials');
    await pumpApp(tester);

    await tester.enterText(field('Mật khẩu tạm'), 'SaiRoi123');
    await tester.enterText(field('Mật khẩu mới'), 'MatKhauMoi2026');
    await tester.enterText(field('Nhập lại mật khẩu mới'), 'MatKhauMoi2026');
    await tester.pump();
    final save = find.widgetWithText(FilledButton, 'Lưu mật khẩu mới');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();

    expect(find.text('Mật khẩu tạm không đúng'), findsOneWidget);
    expect(controller.status, AuthStatus.mustChangePassword);
  });

  testWidgets('signing out offline keeps the user signed in and explains why', (tester) async {
    store.session = storedSession();
    server.handlers['/auth/refresh'] = (_, _) async => FakeServer.offline();
    await pumpApp(tester);

    await tester.tap(find.byTooltip('Tài khoản'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ListTile, 'Đăng xuất'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(TextButton, 'Đăng xuất'));
    await tester.pumpAndSettle();

    expect(find.text('Cần có mạng để đăng xuất. Thử lại khi có kết nối.'), findsOneWidget);
    expect(controller.status, AuthStatus.signedIn);
  });

  group('remembered password', () {
    Future<void> signIn(WidgetTester tester, {required bool remember}) async {
      server.handlers['/auth/login'] = (_, _) async => jsonResponse(200, tokens());
      await pumpApp(tester);
      await tester.enterText(field('Tài khoản'), 'NV001');
      await tester.enterText(field('Mật khẩu'), 'mat-khau-123');
      if (remember) {
        final box = find.widgetWithText(CheckboxListTile, 'Nhớ mật khẩu trên máy này');
        await tester.ensureVisible(box);
        await tester.tap(box);
        await tester.pump();
      }
      final button = find.widgetWithText(FilledButton, 'Đăng nhập');
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(controller.status, AuthStatus.signedIn);
    }

    testWidgets('nothing is kept unless the box is ticked', (tester) async {
      await signIn(tester, remember: false);
      expect(saved.login, isNull);
    });

    testWidgets('signing in without the box forgets an earlier remembered password', (tester) async {
      saved.login = (identifier: 'NV009', password: 'cu-roi-123');
      server.handlers['/auth/login'] = (_, _) async => jsonResponse(200, tokens());
      await pumpApp(tester);

      // The remembered details are filled in and the box starts ticked: untick it.
      expect(tester.widget<TextField>(field('Tài khoản')).controller!.text, 'NV009');
      final box = find.widgetWithText(CheckboxListTile, 'Nhớ mật khẩu trên máy này');
      expect(tester.widget<CheckboxListTile>(box).value, isTrue);
      await tester.ensureVisible(box);
      await tester.tap(box);
      await tester.pump();
      final button = find.widgetWithText(FilledButton, 'Đăng nhập');
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();

      expect(controller.status, AuthStatus.signedIn);
      expect(saved.login, isNull);
    });

    testWidgets('a session ended by the server comes back with the fields filled in', (tester) async {
      await signIn(tester, remember: true);
      expect(saved.login, (identifier: 'NV001', password: 'mat-khau-123'));

      server.handlers['/me'] = (_, _) async => errorResponse(401, 'token_expired');
      server.handlers['/auth/refresh'] = (_, _) async => errorResponse(401, 'session_invalid');
      await controller.revalidate();
      await tester.pumpAndSettle();

      expect(controller.status, AuthStatus.signedOut);
      expect(find.text('Phiên đăng nhập đã kết thúc'), findsOneWidget);
      expect(tester.widget<TextField>(field('Tài khoản')).controller!.text, 'NV001');
      expect(tester.widget<TextField>(field('Mật khẩu')).controller!.text, 'mat-khau-123');
      expect(
        tester.widget<CheckboxListTile>(find.widgetWithText(CheckboxListTile, 'Nhớ mật khẩu trên máy này')).value,
        isTrue,
      );
    });

    test('changing the password updates the remembered one', () async {
      server.handlers['/auth/login'] = (_, _) async => jsonResponse(200, tokens(mustChange: true));
      server.handlers['/auth/change-password'] = (_, _) async => jsonResponse(200, tokens(refresh: null));

      await controller.login('NV001', 'TamThoi123', remember: true);
      await controller.changePassword('TamThoi123', 'MatKhauMoi2026');

      expect(saved.login, (identifier: 'NV001', password: 'MatKhauMoi2026'));
    });

    test('changing the password does not start remembering it', () async {
      server.handlers['/auth/login'] = (_, _) async => jsonResponse(200, tokens(mustChange: true));
      server.handlers['/auth/change-password'] = (_, _) async => jsonResponse(200, tokens(refresh: null));

      await controller.login('NV001', 'TamThoi123');
      await controller.changePassword('TamThoi123', 'MatKhauMoi2026');

      expect(saved.login, isNull);
    });

    test('signing out by hand forgets the remembered password', () async {
      server.handlers['/auth/login'] = (_, _) async => jsonResponse(200, tokens());
      server.handlers['/auth/logout'] = (_, _) async => jsonResponse(200, {'ok': true});

      await controller.login('NV001', 'mat-khau-123', remember: true);
      expect(saved.login, isNotNull);
      await controller.logout();

      expect(controller.status, AuthStatus.signedOut);
      expect(saved.login, isNull);
    });

    test('a failed sign-in keeps nothing', () async {
      server.handlers['/auth/login'] = (_, _) async => errorResponse(401, 'invalid_credentials');

      await expectLater(controller.login('NV001', 'sai-mat-khau', remember: true), throwsA(anything));
      expect(saved.login, isNull);
    });
  });
}
