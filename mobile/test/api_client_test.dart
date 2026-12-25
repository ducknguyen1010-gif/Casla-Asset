import 'dart:async';

import 'package:casla_asset/src/auth/api_client.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/inventory/api.dart';
import 'package:casla_asset/src/inventory/models.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'support/fake_server.dart';

void main() {
  late FakeServer server;
  late MemorySessionStore store;
  late ApiClient api;

  setUp(() {
    server = FakeServer();
    store = MemorySessionStore();
    api = makeClient(server, store);
  });

  group('login', () {
    test('sends identifier and password directly and stores the session', () async {
      server.handlers['/auth/login'] = (_, _) async => jsonResponse(200, tokens());

      final user = await api.login('NV001', 'mat-khau-bi-mat');

      expect(user.identifier, 'NV001');
      final login = server.requests.firstWhere((r) => r.path == '/auth/login').body;
      expect(login['client_type'], 'mobile');
      expect(login['device_name'], 'Test Phone');
      expect(login['identifier'], 'NV001');
      expect(login['password'], 'mat-khau-bi-mat');
      expect(server.count('/auth/prelogin'), 0);
      expect(store.session?.refreshToken, 'sid.refresh-2');
    });

    test('invalid_credentials stores nothing', () async {
      server.handlers['/auth/login'] = (_, _) async => errorResponse(401, 'invalid_credentials');

      await expectLater(
        api.login('NV001', 'sai'),
        throwsA(isA<ApiException>().having((e) => e.code, 'code', 'invalid_credentials')),
      );
      expect(store.session, isNull);
    });
  });

  group('access token renewal', () {
    setUp(() => store.session = storedSession());

    test('a call with no access token refreshes first and stores the rotated token', () async {
      server.handlers['/auth/refresh'] = (_, _) async =>
          jsonResponse(200, tokens(access: 'access-2', refresh: 'sid.refresh-2'));
      server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson()});

      await api.me();

      expect(server.requests.map((r) => r.path), ['/auth/refresh', '/me']);
      expect(server.requests.first.body['refresh_token'], 'sid.refresh-1');
      expect(server.requests.last.auth, 'Bearer access-2');
      expect(store.session?.refreshToken, 'sid.refresh-2');
    });

    test('a refresh reports the rows waiting on the device, and works without the count', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
      server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson()});

      await api.refreshSession();
      expect(server.requests.last.body.containsKey('pending_rows'), isFalse);

      api.pendingRows = () async => 3;
      await api.refreshSession();
      expect(server.requests.last.body['pending_rows'], 3);

      // A queue that cannot be read must not cost the session.
      api.pendingRows = () async => throw StateError('store closed');
      await api.refreshSession();
      expect(server.requests.last.body.containsKey('pending_rows'), isFalse);
      expect(store.session, isNotNull);
    });

    test('token_expired triggers one refresh and one retry', () async {
      var refreshes = 0;
      server.handlers['/auth/refresh'] = (_, _) async {
        refreshes++;
        return jsonResponse(200, tokens(access: 'access-$refreshes', refresh: 'sid.refresh-${refreshes + 1}'));
      };
      var calls = 0;
      server.handlers['/me'] = (_, _) async {
        calls++;
        return calls == 1 ? errorResponse(401, 'token_expired') : jsonResponse(200, {'user': userJson()});
      };

      await api.me();

      expect(refreshes, 2); // once for the missing token, once after token_expired
      expect(calls, 2);
    });

    test('a second token_expired after the retry is not retried again', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
      server.handlers['/me'] = (_, _) async => errorResponse(401, 'token_expired');

      await expectLater(api.me(), throwsA(isA<ApiException>()));
      expect(server.count('/me'), 2);
      expect(store.session, isNotNull);
    });

    test('concurrent calls share one refresh: refresh tokens are single-use', () async {
      final gate = Completer<void>();
      server.handlers['/auth/refresh'] = (_, _) async {
        await gate.future;
        return jsonResponse(200, tokens());
      };
      server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson()});

      final calls = [api.me(), api.me(), api.me()];
      await Future<void>.delayed(Duration.zero);
      gate.complete();
      await Future.wait(calls);

      expect(server.count('/auth/refresh'), 1);
      expect(server.count('/me'), 3);
    });

    test('refresh_conflict waits and retries with the newest stored token', () async {
      var n = 0;
      server.handlers['/auth/refresh'] = (_, body) async {
        n++;
        if (n == 1) {
          // Meanwhile another request stored a newer token.
          store.session = storedSession(refresh: 'sid.refresh-newer');
          return errorResponse(409, 'refresh_conflict');
        }
        return jsonResponse(200, tokens());
      };
      server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson()});

      await api.me();

      final sent = server.requests.where((r) => r.path == '/auth/refresh').map((r) => r.body['refresh_token']).toList();
      expect(sent, ['sid.refresh-1', 'sid.refresh-newer']);
    });

    test('session_invalid clears the device and announces the end of the session', () async {
      server.handlers['/auth/refresh'] = (_, _) async => errorResponse(401, 'session_invalid');
      var ended = 0;
      api.sessionEnded.listen((_) => ended++);

      await expectLater(api.me(), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'session_invalid')));
      await Future<void>.delayed(Duration.zero);

      expect(store.session, isNull);
      expect(ended, 1);
    });

    for (final (name, respond) in [
      ('no network', () async => FakeServer.offline()),
      ('a 5xx', () async => errorResponse(503, 'internal')),
      ('a quota error', () async => errorResponse(429, 'rate_limited')),
      ('an unexpected code', () async => errorResponse(400, 'invalid_request')),
    ]) {
      test('$name keeps the session', () async {
        server.handlers['/auth/refresh'] = (_, _) => respond();
        var ended = 0;
        api.sessionEnded.listen((_) => ended++);

        await expectLater(api.me(), throwsA(anyOf(isA<NetworkException>(), isA<ApiException>())));
        await Future<void>.delayed(Duration.zero);

        expect(store.session?.refreshToken, 'sid.refresh-1');
        expect(ended, 0);
      });
    }

    test('the data read names the content it holds and hears "not modified"', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
      final asked = <String?>[];
      final queries = <String>[];
      server.handlers['/inventory/6711/1226/data'] = (request, _) async {
        asked.add(request.headers['If-None-Match']);
        queries.add(request.url.query);
        if (request.headers['If-None-Match'] == '"v1"') return http.Response('', 304, headers: {'etag': '"v1"'});
        return http.Response('{"values":[["a"]]}', 200, headers: {'content-type': 'application/json', 'etag': '"v1"'});
      };
      final inventory = InventoryApi(api);
      const period = Period(12, 2026);
      final first = await inventory.data('6711', period);
      expect(first, {
        'values': [
          ['a'],
        ],
        'etag': '"v1"',
      });
      expect(await inventory.data('6711', period, heldTag: '"v1"'), isNull);
      expect(asked, [null, '"v1"']);
      // Asking for the file as it is now: said in the query, and no content is named.
      expect(await inventory.data('6711', period, heldTag: '"v1"', fresh: true), isNotNull);
      expect(asked.last, isNull);
      expect(queries, ['', '', 'fresh=true']);
      // A 304 nobody asked for is not a sheet.
      server.handlers['/inventory/6711/1226/data'] = (_, _) async => http.Response('', 304);
      await expectLater(inventory.data('6711', period), throwsA(isA<ApiException>()));
      // Other calls do not take 304 for an answer.
      server.handlers['/me'] = (_, _) async => http.Response('', 304);
      await expectLater(api.me(), throwsA(isA<ApiException>()));
    });

    test('an error carries the wait the server asked for', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
      server.handlers['/me'] = (_, _) async => http.Response(
        '{"error":{"code":"onedrive_unavailable","message":"busy"}}',
        502,
        headers: {'content-type': 'application/json', 'retry-after': '12'},
      );
      await expectLater(
        api.me(),
        throwsA(isA<ApiException>().having((e) => e.retryAfter, 'retryAfter', const Duration(seconds: 12))),
      );
      expect(retryAfterOf({'retry-after': 'Wed, 09 Dec 2026 07:28:00 GMT'}), isNull);
      expect(retryAfterOf({'retry-after': '0'}), isNull);
      // A wait of more than an hour is kept as asked.
      expect(retryAfterOf({'retry-after': '7200'}), const Duration(hours: 2));
      expect(retryAfterOf({'retry-after': '86400'}), const Duration(days: 1));
      expect(retryAfterOf({'retry-after': '99999999999'}), const Duration(days: 1));
      expect(retryAfterOf(const {}), isNull);
    });

    test('renews ahead of expiry instead of sending a token about to lapse', () async {
      var clock = DateTime(2026, 12, 7, 8);
      api = makeClient(server, store, now: () => clock);
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
      server.handlers['/me'] = (_, _) async => jsonResponse(200, {'user': userJson()});

      await api.me();
      clock = clock.add(const Duration(minutes: 10));
      await api.me();
      expect(server.count('/auth/refresh'), 1);

      clock = clock.add(const Duration(minutes: 4, seconds: 40)); // 20 s before expiry
      await api.me();
      expect(server.count('/auth/refresh'), 2);
    });
  });

  group('change password', () {
    setUp(() => store.session = storedSession(mustChange: true));

    test('sends old_password and new_password and keeps the refresh token', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens(mustChange: true));
      server.handlers['/auth/change-password'] = (_, _) async =>
          jsonResponse(200, tokens(access: 'access-9', refresh: null));

      final user = await api.changePassword('NV001', 'TamThoi123', 'MatKhauMoi!');

      expect(user.mustChangePassword, isFalse);
      final body = server.requests.firstWhere((r) => r.path == '/auth/change-password').body;
      expect(body, {'old_password': 'TamThoi123', 'new_password': 'MatKhauMoi!'});
      expect(server.count('/auth/prelogin'), 0);
      // Rotated once by the refresh; change-password returns no refresh token.
      expect(store.session?.refreshToken, 'sid.refresh-2');
      expect(store.session?.user.mustChangePassword, isFalse);
    });

    test('a wrong old password does not end the session', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens(mustChange: true));
      server.handlers['/auth/change-password'] = (_, _) async => errorResponse(401, 'invalid_credentials');

      await expectLater(api.changePassword('NV001', 'sai', 'MatKhauMoi!'), throwsA(isA<ApiException>()));
      expect(store.session, isNotNull);
      expect(server.count('/auth/refresh'), 1);
    });
  });

  group('logout', () {
    setUp(() => store.session = storedSession());

    test('revokes on the server, then forgets the session', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
      server.handlers['/auth/logout'] = (_, _) async => jsonResponse(200, {'ok': true});

      await api.logout();

      expect(server.count('/auth/logout'), 1);
      expect(store.session, isNull);
    });

    test('offline: keeps the session, since the server could not revoke it', () async {
      server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
      server.handlers['/auth/logout'] = (_, _) async => FakeServer.offline();

      await expectLater(api.logout(), throwsA(isA<NetworkException>()));
      expect(store.session, isNotNull);
    });

    test('a session already revoked on the server is simply forgotten', () async {
      server.handlers['/auth/refresh'] = (_, _) async => errorResponse(401, 'session_invalid');

      await api.logout();
      expect(store.session, isNull);
    });
  });
}
