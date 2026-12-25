import 'dart:async';
import 'dart:math';

import 'package:casla_asset/src/auth/api_client.dart';
import 'package:casla_asset/src/auth/session_controller.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/inventory/api.dart';
import 'package:casla_asset/src/inventory/models.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:casla_asset/src/inventory/sync.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'support/fake_server.dart';

// The device changes hands while a request is out. These tests go through the real ApiClient
// with a fake HTTP server, because the resend after `token_expired` happens inside it: a fake
// of InventoryApi would sit above the code under test.

const _period = Period(12, 2026);
const _records = '/inventory/6711/1226/records';
const _idA = '00000000-0000-4000-8000-00000000000a';
const _idB = '00000000-0000-4000-8000-00000000000b';

Map<String, dynamic> _user(String id, String identifier) => {...userJson(), 'id': id, 'identifier': identifier};

CountRow _row(String id) => CountRow(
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
  note: '',
  performedDate: '02/12/2026',
  performedTime: '08:21:05',
  device: 'SM #D',
  synced: false,
);

void main() {
  late FakeServer server;
  late MemorySessionStore sessions;
  late ApiClient api;
  late MemoryInventoryStore store;
  late SyncEngine sync;

  /// The user the app shows as signed in (what SessionController.user is in the app).
  late String user;

  /// Access tokens handed out so far, per identifier: `access-A-1`, `access-A-2`, …
  final issued = <String, int>{};
  String nextAccess(String identifier) => 'access-$identifier-${issued[identifier] = (issued[identifier] ?? 0) + 1}';

  /// Every write that reached the server: the token it carried, then its transaction ids.
  List<String> writes() => [
    for (final r in server.requests)
      if (r.path == _records)
        [r.auth, for (final record in r.body['records'] as List) (record as Map)['transaction_id']].join(' '),
  ];

  http.Response written(Map<String, dynamic> body) => jsonResponse(200, {
    'results': [
      for (final record in body['records'] as List) {'transaction_id': (record as Map)['transaction_id'], 'status': 'written'},
    ],
    'file_created': false,
  });

  Future<void> signIn(String identifier) async {
    await api.login(identifier, 'mat-khau');
    user = identifier == 'A' ? _idA : _idB;
  }

  setUp(() {
    issued.clear();
    server = FakeServer();
    sessions = MemorySessionStore();
    api = makeClient(server, sessions);
    store = MemoryInventoryStore();
    sync = SyncEngine(
      api: InventoryApi(api),
      store: store,
      userId: () => user,
      now: () => DateTime(2026, 12, 2, 8),
      random: Random(1),
    );

    server.handlers['/auth/login'] = (_, body) async {
      final identifier = body['identifier'] as String;
      return jsonResponse(200, {
        'access_token': nextAccess(identifier),
        'expires_in': 900,
        'refresh_token': 'sid-$identifier.refresh-1',
        'user': _user(identifier == 'A' ? _idA : _idB, identifier),
      });
    };
    server.handlers['/auth/refresh'] = (_, body) async {
      final identifier = (body['refresh_token'] as String).startsWith('sid-A') ? 'A' : 'B';
      return jsonResponse(200, {
        'access_token': nextAccess(identifier),
        'expires_in': 900,
        'refresh_token': body['refresh_token'],
        'user': _user(identifier == 'A' ? _idA : _idB, identifier),
      });
    };
    server.handlers['/auth/logout'] = (_, _) async => jsonResponse(200, {'ok': true});
  });

  // Start: A signed in. Order: the app asks /me for A and the server holds its 200; A signs
  // out; B signs in and the sign-in is complete; only then does A's answer arrive.
  test('the answer to /me for A that arrives after B signed in does not put A back', () async {
    final controller = SessionController(api: api, store: sessions);
    addTearDown(controller.dispose);
    await controller.login('A', 'mat-khau');
    final answer = Completer<http.Response>();
    server.handlers['/me'] = (_, _) => answer.future;
    final asking = controller.revalidate();
    await pumpEventQueue();
    expect(server.requests.last.path, '/me');
    expect(server.requests.last.auth, 'Bearer access-A-1');

    await controller.logout();
    await controller.login('B', 'mat-khau');
    expect(controller.user!.id, _idB);

    answer.complete(jsonResponse(200, {'user': _user(_idA, 'A')}));
    await asking;
    await pumpEventQueue();

    // The stored session is B's, whole: B's user next to B's refresh token.
    expect(sessions.session!.user.id, _idB);
    expect(sessions.session!.refreshToken, 'sid-B.refresh-1');
    expect(controller.user!.id, _idB);

    // And it is B who is there when the app is opened again from what is stored.
    server.handlers['/me'] = (_, _) async => FakeServer.offline();
    final reopened = SessionController(api: makeClient(server, sessions), store: sessions);
    addTearDown(reopened.dispose);
    await reopened.start();
    await pumpEventQueue();
    expect(reopened.user!.id, _idB);
    expect(reopened.user!.identifier, 'B');
  });

  test('a batch of A whose token expired while B signed in is not sent again as B', () async {
    await signIn('A');
    await sync.enqueue('6711', _period, _row('T-A'));

    // A's write reaches the server, which has not answered yet.
    final answer = Completer<http.Response>();
    var first = true;
    server.handlers[_records] = (_, body) async {
      if (first) {
        first = false;
        return answer.future;
      }
      return written(body);
    };
    final pushing = sync.push();
    await pumpEventQueue();
    expect(writes(), ['Bearer access-A-1 T-A']);

    // A signs out and B signs in on the same device.
    await api.logout();
    await signIn('B');

    // Only now does the server answer A's request: its access token has expired.
    answer.complete(errorResponse(401, 'token_expired'));
    final outcome = await pushing;

    // Nothing of A's went out under B's sign-in.
    expect(writes(), ['Bearer access-A-1 T-A'], reason: 'A\'s rows carry A\'s token or are not sent');
    expect(server.count('/auth/refresh'), 0, reason: 'B\'s refresh token is not spent on A\'s request');
    expect(sessions.session!.user.id, _idB);
    // The row waits for A.
    expect((await store.queued(userId: _idA)).map((q) => q.transactionId), ['T-A']);
    expect(outcome.delivered, isEmpty);
    expect(outcome.error, isA<ApiException>().having((e) => e.code, 'code', 'session_changed'));

    // B's own round has nothing of A's to send.
    await sync.push();
    expect(writes(), hasLength(1));

    // A signs in again and the row goes, under A.
    await api.logout();
    await signIn('A');
    final again = await sync.push();
    expect(again.delivered, {'T-A'});
    expect(writes().last, 'Bearer access-A-2 T-A');
    expect(await store.queued(userId: _idA), isEmpty);
  });

  test('a late session_invalid for A\'s request does not end B\'s session', () async {
    await signIn('A');
    final answer = Completer<http.Response>();
    server.handlers['/inventory/master'] = (_, _) => answer.future;
    final asking = api.request('GET', 'inventory/master');
    await pumpEventQueue();

    await api.logout();
    await signIn('B');
    var ended = 0;
    final listening = api.sessionEnded.listen((_) => ended++);
    addTearDown(listening.cancel);

    answer.complete(errorResponse(401, 'session_invalid'));
    await expectLater(asking, throwsA(isA<ApiException>()));
    await pumpEventQueue();

    expect(sessions.session?.user.id, _idB, reason: 'B stays signed in');
    expect(ended, 0);
  });

  test('a request that waited for a token while the device changed hands is not sent as the new user', () async {
    // A's session is restored from storage: there is no access token yet, so the first
    // request starts with a refresh. That refresh is still out when B signs in.
    sessions.session = storedSession(refresh: 'sid-A.refresh-1');
    user = _idA;
    await sync.enqueue('6711', _period, _row('T-A'));
    final refreshed = Completer<void>();
    final refresh = server.handlers['/auth/refresh']!;
    server.handlers['/auth/refresh'] = (request, body) async {
      await refreshed.future;
      return refresh(request, body);
    };
    server.handlers[_records] = (_, body) async => written(body);

    final pushing = sync.push();
    await pumpEventQueue();
    await signIn('B');
    refreshed.complete();
    await pushing;

    expect(writes(), isEmpty);
    expect(sessions.session!.user.id, _idB, reason: 'the late refresh of A must not replace B\'s session');
    expect((await store.queued(userId: _idA)).map((q) => q.transactionId), ['T-A']);
  });
}
