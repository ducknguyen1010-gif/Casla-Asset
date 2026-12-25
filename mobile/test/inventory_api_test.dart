import 'dart:math';

import 'package:casla_asset/src/auth/api_client.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:casla_asset/src/inventory/api.dart';
import 'package:casla_asset/src/inventory/controller.dart';
import 'package:casla_asset/src/inventory/models.dart';
import 'package:casla_asset/src/inventory/sheet_parser.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:casla_asset/src/inventory/sync.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'support/fake_server.dart';

const _period = Period(12, 2026);
const _base = '/inventory/6711/1226';
const _markPath = '$_base/records/D1-20261202082105-000001/delete-mark';

CountRow _row(String id) => CountRow(
  transactionId: id,
  document: 'CT1',
  department: const Department('671101041', 'Phòng IT'),
  assetCode: 'A1',
  assetName: 'Máy',
  unit: 'Cái',
  bookQuantity: 2,
  countedQuantity: 1,
  statusCode: '01',
  statusName: 'Đang sử dụng',
  note: '',
  performedDate: '02/12/2026',
  performedTime: '08:21:05',
  device: 'SM #D',
  synced: true,
);

void main() {
  late FakeServer server;
  late MemorySessionStore session;
  late ApiClient client;
  late InventoryApi api;
  final queries = <String>[];

  setUp(() {
    server = FakeServer();
    session = MemorySessionStore()..session = storedSession();
    server.handlers['/auth/refresh'] = (_, _) async => jsonResponse(200, tokens());
    client = makeClient(server, session);
    api = InventoryApi(client);
    queries.clear();
  });

  test('reporting a saved rejection retries independently and never posts it to records', () async {
    const path = '/inventory/queue-report';
    final user = testUser().id;
    final store = MemoryInventoryStore();
    final sync = SyncEngine(api: api, store: store, userId: () => user);
    final controller = InventoryController(sync: sync);
    addTearDown(controller.dispose);
    await sync.enqueue('6711', _period, _row('T-1'));
    await store.markFailed(['T-1'], 'invalid_request');
    server.handlers[path] = (_, _) async => errorResponse(503, 'unavailable');
    Future<void> push() async {
      expect((await controller.pushNow())?.error, isNull);
      await Future<void>.delayed(Duration.zero);
    }

    await push();
    server.handlers[path] = (_, _) async => jsonResponse(200, {'received': true});
    await push();
    await push();
    expect(server.count(path), 2);
    expect(server.requests.last.body['rejected'], 1);
    expect(server.requests.last.auth, 'Bearer access-1');
    expect((await store.queued()).single.error, 'invalid_request');
    await store.remove(['T-1']);
    await push();
    expect(server.requests.last.body, {'total': 0, 'rejected': 0, 'items': []});
    expect(server.count('$_base/records'), 0);
  });

  /// The report as the server answers it: old layout unless it honours `layout=2`.
  void serveReport({required bool newLayout}) {
    server.handlers['$_base/records'] = (http.Request request, _) async {
      queries.add(request.url.query);
      final layout = newLayout && request.url.queryParameters['layout'] == '2' ? ReportLayout.v2 : ReportLayout.v1;
      return jsonResponse(200, {
        'values': [
          reportHeaderRow(layout),
          reportSheetRow(_row('D1-20261202082105-000001'), layout),
          reportSheetRow(_row('D1-20261202082105-000002'), layout),
        ],
      });
    };
    server.handlers['$_base/data'] = (_, _) async => jsonResponse(200, {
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
        ['CT1', 6711, 671101041, 'Phòng IT', 'A1', 'Máy', 'Cái', 2, '01 - Đang sử dụng'],
      ],
    });
  }

  test('the report is always asked for in the new layout, and both answers are read', () async {
    for (final newLayout in [true, false]) {
      serveReport(newLayout: newLayout);
      final body = await api.records('6711', _period);
      expect(queries.last, 'layout=2');
      expect(reportLayoutOfBody(body), newLayout ? ReportLayout.v2 : ReportLayout.v1);
      final rows = parseCountRows(body);
      expect([for (final r in rows) r.transactionId], ['D1-20261202082105-000001', 'D1-20261202082105-000002']);
      expect(rows.first.performedSortKey, '20261202 08:21:05');
      expect(rows.first.device, 'SM #D');
    }
  });

  test('a delete mark posts the device to the row, and both answers are success', () async {
    for (final status in ['marked', 'already_marked']) {
      server.handlers[_markPath] = (request, _) async {
        expect(request.method, 'POST');
        return jsonResponse(200, {'status': status});
      };
      await api.markDeleted('6711', _period, 'D1-20261202082105-000001', device: 'TC22 #D1');
    }
    final sent = server.requests.where((r) => r.path == _markPath).toList();
    expect(sent, hasLength(2));
    expect(sent.first.body, {'device': 'TC22 #D1'});
    expect(sent.first.auth, startsWith('Bearer '));
  });

  test('a transaction id is one path segment whatever it holds', () async {
    String? asked;
    server.handlers['$_base/records/a%2Fb%20c/delete-mark'] = (request, _) async {
      asked = request.url.toString();
      return jsonResponse(200, {'status': 'marked'});
    };
    await api.markDeleted('6711', _period, 'a/b c', device: 'd');
    expect(asked, contains('/records/a%2Fb%20c/delete-mark'));
  });

  test('an answer that is not a mark is a failure', () async {
    server.handlers[_markPath] = (_, _) async => jsonResponse(200, {'status': 'queued'});
    await expectLater(
      api.markDeleted('6711', _period, 'D1-20261202082105-000001', device: 'd'),
      throwsA(isA<ApiException>()),
    );
  });

  group('through the app, against the fake server', () {
    late MemoryInventoryStore store;
    late InventoryController inventory;

    setUp(() async {
      serveReport(newLayout: true);
      store = MemoryInventoryStore();
      final sync = SyncEngine(
        api: api,
        store: store,
        userId: () => session.session!.user.id,
        now: () => DateTime(2026, 12, 3, 9),
        random: Random(1),
      );
      inventory = InventoryController(sync: sync, now: () => DateTime(2026, 12, 3, 9));
      addTearDown(inventory.dispose);
      inventory.master = const MasterData(plants: [], statuses: []);
      inventory.selectPlant('6711');
      await inventory.search();
      expect(inventory.data!.book.document('CT1').asset('A1')!.total, 2);
    });

    CountRow second() =>
        inventory.data!.book.document('CT1').asset('A1')!.rows.firstWhere((r) => r.transactionId.endsWith('000002'));

    test('view-only cannot save a count or mark a count deleted', () async {
      inventory.master = const MasterData(plants: [], statuses: [], canCount: false);
      final before = server.requests.length;
      expect(await inventory.markDeleted(second()), InventoryController.readOnly);
      await expectLater(inventory.confirm(second()), throwsFormatException);
      expect(server.requests, hasLength(before));
      expect(inventory.pending, 0);
    });

    test('success marks the row in the copy and the figures follow', () async {
      const path = '$_base/records/D1-20261202082105-000002/delete-mark';
      server.handlers[path] = (_, _) async => jsonResponse(200, {'status': 'marked'});
      expect(await inventory.markDeleted(second()), isNull);
      expect(server.requests.where((r) => r.path == path).single.body['device'], matches(RegExp(r'^.+ #.+$')));

      final asset = inventory.data!.book.document('CT1').asset('A1')!;
      expect(asset.total, 1);
      expect(asset.result.label, 'Thiếu 1');
      expect(asset.rows, hasLength(2));
      expect(second().deleted, isTrue);
      expect(second().deletedAt, '03/12/2026 09:00:00');
      // The copy on the device holds the mark: it is there after the screens are rebuilt.
      await inventory.reloadLocal();
      expect(inventory.data!.book.document('CT1').asset('A1')!.total, 1);
    });

    for (final (status, code, detail) in [
      (404, 'record_not_found', 'Không tìm thấy dòng kiểm kê trong file BBKK'),
      (409, 'record_changed', 'Dòng kiểm kê trong file BBKK vừa thay đổi'),
      (400, 'invalid_request', 'Dữ liệu gửi lên không hợp lệ'),
      (404, 'plant_not_found', null),
      (503, 'onedrive_unavailable', null),
      (500, 'internal_error', null),
      // A server from before the CR: no such route.
      (404, 'not_found', 'Máy chủ chưa hỗ trợ đánh dấu xóa'),
    ]) {
      test('$code says DKK-MSG06 and leaves everything as it was', () async {
        const path = '$_base/records/D1-20261202082105-000002/delete-mark';
        server.handlers[path] = (_, _) async => errorResponse(status, code);
        final before = (await store.snapshot('records:6711:1226'))!.body;
        final message = await inventory.markDeleted(second());
        expect(message, startsWith('Không đánh dấu xóa được: '));
        expect(message, endsWith('. Vui lòng thử lại.'));
        if (detail != null) expect(message, 'Không đánh dấu xóa được: $detail. Vui lòng thử lại.');
        expect((await store.snapshot('records:6711:1226'))!.body, before);
        final asset = inventory.data!.book.document('CT1').asset('A1')!;
        expect(asset.total, 2);
        expect(asset.rows.any((r) => r.deleted), isFalse);
      });
    }

    test('no network says DKK-MSG06 and leaves everything as it was', () async {
      const path = '$_base/records/D1-20261202082105-000002/delete-mark';
      server.handlers[path] = (_, _) async => FakeServer.offline();
      final message = await inventory.markDeleted(second());
      expect(message, startsWith('Không đánh dấu xóa được: '));
      expect(inventory.data!.book.document('CT1').asset('A1')!.total, 2);
    });

    test('forbidden hides the plant', () async {
      const path = '$_base/records/D1-20261202082105-000002/delete-mark';
      server.handlers[path] = (_, _) async => errorResponse(403, 'forbidden');
      expect(await inventory.markDeleted(second()), startsWith('Không đánh dấu xóa được: '));
      expect(await inventory.sync.load('6711', _period), isNull);
    });
  });
}
