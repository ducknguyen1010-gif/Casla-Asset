import 'dart:async';
import 'dart:math';

import 'package:casla_asset/src/auth/api_client.dart';
import 'package:casla_asset/src/inventory/api.dart';
import 'package:casla_asset/src/inventory/calc.dart';
import 'package:casla_asset/src/inventory/controller.dart';
import 'package:casla_asset/src/inventory/models.dart';
import 'package:casla_asset/src/inventory/sheet_parser.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:casla_asset/src/inventory/sync.dart';
import 'package:flutter_test/flutter_test.dart';

const _period = Period(12, 2026);

/// The server side of the report file: which transaction ids are in it.
class FakeInventoryApi implements InventoryApi {
  final reports = <Map<String, dynamic>>[];

  @override
  Future<void> reportQueue(Map<String, dynamic> body, {required String asUser}) async {
    reports.add({...body, 'user': asUser});
  }

  final file = <String>[];
  final calls = <List<String>>[];
  Object? failNext;
  int failCount = 0;
  bool Function(CountRow row)? rejects;
  MasterData masterData = const MasterData(plants: [], statuses: []);
  final forbiddenPlants = <String>{};
  Map<String, dynamic> dataBody = {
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
      ['CT1', 6711, 671101041, 'Phòng IT', 'A1', 'Máy', 'Cái', 1, '01 - Đang sử dụng'],
    ],
  };
  Map<String, dynamic> recordsBody = {'values': <Object?>[]};

  @override
  Duration get writeTimeout => const Duration(seconds: 1);

  /// No network: every call fails before it reaches the server.
  bool offline = false;

  /// When set, reading the plant list fails with it.
  Object? masterError;

  /// The data file of a period, by period code; [dataBody] for the others.
  final dataByPeriod = <String, Map<String, dynamic>>{};

  /// The data read of a period (by code) does not answer until its gate completes.
  final dataGates = <String, Completer<void>>{};

  /// The document of each row written, in order.
  final writeDocuments = <String>[];

  @override
  Future<MasterData> master() async {
    if (offline) throw const NetworkException('offline');
    if (masterError != null) throw masterError!;
    return masterData;
  }

  /// The tag of the data file's content; null when the server sends the sheet without one.
  String? dataTag;

  /// The tag each data read named as the content it holds.
  final heldTags = <String?>[];

  /// Whether each read of the data file asked the server for the file itself.
  final freshAsks = <bool>[];

  @override
  Future<Map<String, dynamic>?> data(String plant, Period period, {String? heldTag, bool fresh = false}) async {
    if (fresh) heldTag = null;
    heldTags.add(heldTag);
    freshAsks.add(fresh);
    if (offline) throw const NetworkException('offline');
    if (forbiddenPlants.contains(plant)) throw const ApiException(403, 'forbidden', 'other company');
    await dataGate?.future;
    await dataGates[period.code]?.future;
    if (dataError != null) throw dataError!;
    if (heldTag != null && heldTag == dataTag) return null;
    return {...dataByPeriod[period.code] ?? dataBody, InventoryApi.dataTagKey: ?dataTag};
  }

  /// Runs when a write arrives, before it is answered.
  void Function()? onWrite;

  /// The period each write was sent to.
  final writePeriods = <String>[];

  /// When set, the data read does not answer until this completes.
  Completer<void>? dataGate;
  Object? recordsError;
  int recordsAsked = 0;

  /// When set, the data read fails with it (after its gate).
  Object? dataError;

  /// When set, the report read does not answer until this completes.
  Completer<void>? recordsGate;

  @override
  Future<Map<String, dynamic>> records(String plant, Period period) async {
    recordsAsked++;
    if (offline) throw const NetworkException('offline');
    // What the server decides is decided when the request arrives; the gate only delays the answer.
    final refused = forbiddenPlants.contains(plant);
    final error = recordsError;
    await recordsGate?.future;
    if (refused) throw const ApiException(403, 'forbidden', 'other company');
    if (error != null) throw error;
    return recordsBody;
  }

  /// The delete marks asked for: transaction id, device and the user the call was made as.
  final markCalls = <({String id, String device, String? asUser, String period})>[];

  /// When set, marking a row fails with it.
  Object? markError;

  /// When set, a mark is not answered until this completes.
  Completer<void>? markGate;

  @override
  Future<void> markDeleted(
    String plant,
    Period period,
    String transactionId, {
    required String device,
    String? asUser,
  }) async {
    markCalls.add((id: transactionId, device: device, asUser: asUser, period: period.code));
    if (offline) throw const NetworkException('offline');
    if (forbiddenPlants.contains(plant)) throw const ApiException(403, 'forbidden', 'other company');
    await markGate?.future;
    if (markError != null) throw markError!;
  }

  @override
  Future<WriteResult> write(String plant, Period period, List<CountRow> rows, {String? asUser}) async {
    calls.add([for (final r in rows) r.transactionId]);
    writePeriods.add(period.code);
    writeDocuments.addAll([for (final r in rows) r.document]);
    onWrite?.call();
    if (offline) throw const NetworkException('offline');
    if (forbiddenPlants.contains(plant)) throw const ApiException(403, 'forbidden', 'other company');
    if (failCount > 0) {
      failCount--;
      throw failNext!;
    }
    if (rows.any((r) => rejects?.call(r) ?? false)) {
      throw const ApiException(400, 'invalid_request', 'bad');
    }
    final statuses = <String, RecordStatus>{};
    for (final r in rows) {
      if (file.contains(r.transactionId)) {
        statuses[r.transactionId] = RecordStatus.duplicate;
      } else {
        file.add(r.transactionId);
        statuses[r.transactionId] = RecordStatus.written;
      }
    }
    return WriteResult(statuses: statuses, fileCreated: false);
  }
}

/// A data file with one asset under [document].
Map<String, dynamic> bookOf(String document) => {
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
    [document, 6711, 671101041, 'Phòng IT', 'A1', 'Máy', 'Cái', 1, '01 - Đang sử dụng'],
  ],
};

/// A store whose reads of the snapshots named by [holds] wait for [gate].
class GatedStore extends MemoryInventoryStore {
  Completer<void>? gate;
  bool Function(String key) holds = (_) => false;

  @override
  Future<Snapshot?> snapshot(String key) async {
    if (holds(key)) await gate?.future;
    return super.snapshot(key);
  }
}

CountRow row(String id, {String note = '', String document = 'CT1'}) => CountRow(
  transactionId: id,
  document: document,
  department: const Department('671101041', 'Phòng IT'),
  assetCode: 'A1',
  assetName: 'Máy',
  unit: 'Cái',
  bookQuantity: 1,
  countedQuantity: 1,
  statusCode: '01',
  statusName: 'Đang sử dụng',
  note: note,
  performedDate: '02/12/2026',
  performedTime: '08:21:05',
  device: 'SM #D',
  synced: false,
);

void main() {
  late FakeInventoryApi api;
  late MemoryInventoryStore store;
  late String user;
  late SyncEngine sync;

  setUp(() {
    api = FakeInventoryApi();
    store = MemoryInventoryStore();
    user = 'u1';
    sync = SyncEngine(
      api: api,
      store: store,
      userId: () => user,
      now: () => DateTime(2026, 12, 2, 8),
      random: Random(1),
    );
  });

  test('transaction ids: stable device id, persistent counter, wraps after 999999', () async {
    final at = DateTime(2026, 12, 2, 8, 21, 5);
    final a = await sync.newTransactionId(at);
    final b = await sync.newTransactionId(at);
    expect(a, matches(RegExp(r'^[0-9A-F]{8}-20261202082105-000001$')));
    expect(b.endsWith('-000002'), isTrue);
    expect(a.split('-').first, b.split('-').first);
    await store.setValue('sequence', '999999');
    expect((await sync.newTransactionId(at)).endsWith('-000001'), isTrue);
  });

  test('a delivered row leaves the queue, a failed one stays', () async {
    await sync.enqueue('6711', _period, row('T-1'));
    api
      ..failNext = const NetworkException('offline')
      ..failCount = 1;
    final first = await sync.push();
    expect(first.error, isA<NetworkException>());
    expect(first.remaining, 1);

    final second = await sync.push();
    expect(second.error, isNull);
    expect(second.delivered, {'T-1'});
    expect(second.remaining, 0);
    expect(api.file, ['T-1']);
  });

  // Start: two rows waiting, the first one invalid. Order: the batch is refused, the first row
  // sent alone is refused for good, then the network goes before the second row is sent.
  test('a round that loses a row for good and then loses the network says both', () async {
    await sync.enqueue('6711', _period, row('T-1'));
    await sync.enqueue('6711', _period, row('T-2'));
    api
      ..rejects = ((r) => r.transactionId == 'T-1')
      ..onWrite = () {
        if (api.calls.length == 3) api.offline = true;
      };

    final outcome = await sync.push();

    expect(api.calls, [
      ['T-1', 'T-2'],
      ['T-1'],
      ['T-2'],
    ]);
    expect(outcome.rejected, ['T-1']);
    expect(outcome.error, isA<NetworkException>());
    final text = pushOutcomeMessage(outcome, reportFile: 'BBKK');
    // The row that will never be sent again is named, next to the one that will.
    expect(text, contains('Máy chủ từ chối 1 dòng kiểm kê'));
    expect(text, contains('vui lòng kiểm kê lại'));
    expect(text, contains('Không có kết nối mạng'));

    // Each kind alone keeps its own text.
    expect(
      pushOutcomeMessage(
        const PushOutcome(delivered: {}, remaining: 0, rejected: ['T-1']),
        reportFile: 'BBKK',
      ),
      rejectedRowsMessage(1),
    );
    expect(
      pushOutcomeMessage(const PushOutcome(delivered: {'T-2'}, remaining: 0), reportFile: 'BBKK'),
      'Đã đồng bộ hết dữ liệu.',
    );
  });

  test('sending again after an unclear write does not duplicate', () async {
    await sync.enqueue('6711', _period, row('T-1'));
    api.file.add('T-1'); // The server wrote it, the answer was lost.
    final outcome = await sync.push();
    expect(outcome.delivered, {'T-1'});
    expect(api.file, ['T-1']);
    expect(await sync.pendingCount(), 0);
  });

  test('only the signed-in user\'s rows are sent', () async {
    await sync.enqueue('6711', _period, row('T-1'));
    user = 'u2';
    await sync.enqueue('6711', _period, row('T-2'));
    final outcome = await sync.push();
    expect(outcome.delivered, {'T-2'});
    expect(await sync.pendingOfOthers(), 1);
    user = 'u1';
    expect((await sync.push()).delivered, {'T-1'});
  });

  test('batches of 50 per plant and period', () async {
    for (var i = 0; i < 120; i++) {
      await sync.enqueue('6711', _period, row('T-$i'));
    }
    await sync.enqueue('671V', _period, row('V-1'));
    await sync.push();
    expect([for (final c in api.calls) c.length], [50, 50, 20, 1]);
    expect(api.file.length, 121);
  });

  test('reports saved rejections for the current user without submitting them again', () async {
    await sync.enqueue('6711', _period, row('T-1', note: '=1'));
    user = 'u2';
    await sync.enqueue('6711', _period, row('T-2'));
    await store.markFailed(['T-1', 'T-2'], 'invalid_request');
    user = 'u1';
    final controller = InventoryController(sync: sync);
    addTearDown(controller.dispose);
    for (var i = 0; i < 2; i++) {
      await controller.pushNow();
      await Future<void>.delayed(Duration.zero);
    }
    expect(api.calls, isEmpty);
    final report = api.reports.single;
    expect(report['user'], 'u1');
    expect(report['rejected'], 1);
    final item = (report['items'] as List).single;
    expect(item['record']['note'], '=1');
    expect(item['error'], 'invalid_request');
    expect(await store.queued(), hasLength(2));
  });

  test('a rejected row is set aside and the others still go', () async {
    api.rejects = (r) => r.note.startsWith('=');
    await sync.enqueue('6711', _period, row('T-1'));
    await sync.enqueue('6711', _period, row('T-2', note: '=1+1'));
    await sync.enqueue('6711', _period, row('T-3'));
    final outcome = await sync.push();
    expect(outcome.rejected, ['T-2']);
    expect(outcome.delivered, {'T-1', 'T-3'});
    expect(outcome.remaining, 0);
    final failed = await store.queued();
    expect(failed.single.error, 'invalid_request');
    // Not sent again.
    api.calls.clear();
    await sync.push();
    expect(api.calls, isEmpty);
  });

  test('each user keeps their own copy of the plant list', () async {
    api.masterData = const MasterData(
      plants: [Plant(code: '6711', name: 'NM 1', companyName: 'Casla')],
      statuses: [],
    );
    await sync.pullMaster();
    expect((await sync.cachedMaster())!.plants.single.code, '6711');

    user = 'u2';
    expect(await sync.cachedMaster(), isNull);
    api.masterData = const MasterData(
      plants: [Plant(code: '6721', name: 'NM 2', companyName: 'Casla 2')],
      statuses: [],
    );
    await sync.pullMaster();
    expect((await sync.cachedMaster())!.plants.single.code, '6721');

    user = 'u1';
    expect((await sync.cachedMaster())!.plants.single.code, '6711');
  });

  test('a plant outside the user\'s company keeps its rows and lets the other plants through', () async {
    await sync.enqueue('6721', _period, row('T-1'));
    await sync.enqueue('6711', _period, row('T-2'));
    api.forbiddenPlants.add('6721');

    final outcome = await sync.push();
    expect(outcome.delivered, {'T-2'});
    expect(outcome.remaining, 1);
    expect((outcome.error as ApiException).code, 'forbidden');

    api.forbiddenPlants.clear();
    expect((await sync.push()).delivered, {'T-1'});
  });

  test('file_locked stops the round and keeps the rows', () async {
    await sync.enqueue('6711', _period, row('T-1'));
    api
      ..failNext = const ApiException(423, 'file_locked', 'locked')
      ..failCount = 1;
    final outcome = await sync.push();
    expect((outcome.error! as ApiException).code, 'file_locked');
    expect(outcome.remaining, 1);
  });

  test('session_invalid is thrown', () async {
    await sync.enqueue('6711', _period, row('T-1'));
    api
      ..failNext = const ApiException(401, 'session_invalid', 'gone')
      ..failCount = 1;
    await expectLater(sync.push(), throwsA(isA<ApiException>()));
    expect(await sync.pendingCount(), 1);
  });

  test('concurrent pushes share one round', () async {
    await sync.enqueue('6711', _period, row('T-1'));
    final both = await Future.wait([sync.push(), sync.push()]);
    expect(api.calls, hasLength(1));
    expect(both[0], same(both[1]));
  });

  test('a delivered row stays in the copy as synced until the report is read again', () async {
    await sync.pull('6711', _period);
    await sync.enqueue('6711', _period, row('T-1'));
    await sync.push();
    final after = (await sync.load('6711', _period))!;
    expect(after.pending, isEmpty);
    final tally = after.book.document('CT1').asset('A1')!;
    expect(tally.total, 1);
    expect(tally.rows.single.synced, isTrue);
    expect(tally.rows.single.statusCode, '01');
    expect(tally.rows.single.department.code, '671101041');

    // The file is the truth once read: a row Kế toán deleted does not come back.
    await sync.pullRecords('6711', _period);
    expect((await sync.load('6711', _period))!.book.document('CT1').progress().counted, 0);
  });

  test('a row acknowledged while the report is being read stays in the copy', () async {
    await sync.pull('6711', _period);
    await sync.enqueue('6711', _period, row('T-1'));

    // The report is read before the server has the row; the read is still out (its data half
    // has not answered) when the row is acknowledged and leaves the queue.
    api.dataGate = Completer<void>();
    final pulling = sync.pull('6711', _period);
    await Future<void>.delayed(Duration.zero);
    expect((await sync.push()).delivered, {'T-1'});
    api.dataGate!.complete();

    final after = await pulling;
    expect(after.pending, isEmpty);
    expect(after.book.document('CT1').asset('A1')!.total, 1, reason: 'the older read must not drop the row');

    // A later read is the file itself again.
    await sync.pullRecords('6711', _period);
    expect((await sync.load('6711', _period))!.book.document('CT1').progress().counted, 0);
  });

  group('delete marks', () {
    /// The report as the server answers it, in [layout], with rows T-1 (1) and T-2 (1) of A1.
    Map<String, dynamic> report(ReportLayout layout) => {
      'values': [reportHeaderRow(layout), reportSheetRow(row('T-1'), layout), reportSheetRow(row('T-2'), layout)],
    };

    AssetTally a1(PlantData data) => data.book.document('CT1').asset('A1')!;

    for (final layout in ReportLayout.values) {
      test('a mark the server made shows in the copy at once (copy in layout ${layout.name})', () async {
        api.recordsBody = report(layout);
        expect(a1(await sync.pull('6711', _period)).total, 2);

        await sync.markDeleted('6711', _period, 'T-2', device: 'TC22 #D2');
        expect(api.markCalls.single, (id: 'T-2', device: 'TC22 #D2', asUser: 'u1', period: '1226'));

        final after = a1((await sync.load('6711', _period))!);
        expect(after.total, 1);
        expect(after.rows, hasLength(2), reason: 'the row stays in the list of scans');
        final marked = after.rows.firstWhere((r) => r.transactionId == 'T-2');
        expect(marked.deleted, isTrue);
        expect(marked.deletedDevice, 'TC22 #D2');
        expect(marked.deletedAt, '02/12/2026 08:00:00');
        expect(after.rows.firstWhere((r) => r.transactionId == 'T-1').deleted, isFalse);
      });
    }

    test('a row delivered after the copy was upgraded still joins it', () async {
      api.recordsBody = report(ReportLayout.v1);
      await sync.pull('6711', _period);
      await sync.markDeleted('6711', _period, 'T-1', device: 'd');
      await sync.enqueue('6711', _period, row('T-3'));
      await sync.push();
      final after = a1((await sync.load('6711', _period))!);
      expect([for (final r in after.rows) r.transactionId], containsAll(['T-1', 'T-2', 'T-3']));
      expect(after.total, 2);
      expect(after.rows.firstWhere((r) => r.transactionId == 'T-3').synced, isTrue);
    });

    for (final (name, error) in <(String, Object)>[
      ('record_not_found', const ApiException(404, 'record_not_found', '')),
      ('record_changed', const ApiException(409, 'record_changed', '')),
      ('invalid_request', const ApiException(400, 'invalid_request', '')),
      ('plant_not_found', const ApiException(404, 'plant_not_found', '')),
      ('onedrive_unavailable', const ApiException(503, 'onedrive_unavailable', '')),
      ('a server error', const ApiException(500, 'internal_error', '')),
      ('no network', const NetworkException('offline')),
    ]) {
      test('$name leaves the copy and the figures as they were', () async {
        api.recordsBody = report(ReportLayout.v2);
        await sync.pull('6711', _period);
        final key = 'records:6711:1226';
        final before = (await store.snapshot(key))!.body;
        api.markError = error;
        await expectLater(sync.markDeleted('6711', _period, 'T-2', device: 'd'), throwsA(same(error)));
        expect((await store.snapshot(key))!.body, before);
        final after = a1((await sync.load('6711', _period))!);
        expect(after.total, 2);
        expect(after.rows.any((r) => r.deleted), isFalse);
      });
    }

    test('forbidden hides the plant like any other refused call', () async {
      api.recordsBody = report(ReportLayout.v2);
      await sync.pull('6711', _period);
      api.forbiddenPlants.add('6711');
      await expectLater(
        sync.markDeleted('6711', _period, 'T-2', device: 'd'),
        throwsA(isA<ApiException>().having((e) => e.code, 'code', 'forbidden')),
      );
      expect(await sync.load('6711', _period), isNull);
      expect(await sync.refused('6711'), isTrue);
    });

    test('a mark made while the report is being read survives that read', () async {
      api.recordsBody = report(ReportLayout.v2);
      await sync.pull('6711', _period);

      // The read is out (its data half has not answered) and shows the file before the mark.
      api.dataGate = Completer<void>();
      final pulling = sync.pull('6711', _period);
      await Future<void>.delayed(Duration.zero);
      await sync.markDeleted('6711', _period, 'T-2', device: 'd');
      api.dataGate!.complete();

      final after = a1(await pulling);
      expect(after.total, 1, reason: 'the older read must not bring the row back');
      expect(after.rows.firstWhere((r) => r.transactionId == 'T-2').deleted, isTrue);

      // A later read is the file itself again.
      await sync.pullRecords('6711', _period);
      expect(a1((await sync.load('6711', _period))!).total, 2);
    });

    test('the controller marks under the period of the open document and recomputes', () async {
      api.recordsBody = report(ReportLayout.v2);
      var clock = DateTime(2026, 12, 31, 23, 59);
      final inventory = InventoryController(sync: sync, now: () => clock)
        ..master = const MasterData(plants: [], statuses: []);
      addTearDown(inventory.dispose);
      inventory.selectPlant('6711');
      await inventory.search();
      final target = a1(inventory.data!).rows.firstWhere((r) => r.transactionId == 'T-2');

      clock = DateTime(2027, 1, 1, 0, 1);
      expect(await inventory.markDeleted(target), isNull);
      expect(api.markCalls.single.period, '1226', reason: 'the file of the open document, not of the new month');
      expect(api.markCalls.single.id, 'T-2');
      expect(a1(inventory.data!).total, 1);
      expect(inventory.data!.book.document('CT1').progress().counted, 1);

      // The only row left goes too: the asset is uncounted again.
      final last = a1(inventory.data!).rows.firstWhere((r) => r.transactionId == 'T-1');
      expect(await inventory.markDeleted(last), isNull);
      expect(a1(inventory.data!).counted, isFalse);
      expect(inventory.data!.book.document('CT1').progress().counted, 0);

      // A row already marked is not sent again.
      final again = a1(inventory.data!).rows.first;
      expect(await inventory.markDeleted(again), startsWith('Không đánh dấu xóa được: '));
      expect(api.markCalls, hasLength(2));
    });

    test('the controller says why a mark failed and changes nothing (DKK-MSG06)', () async {
      api.recordsBody = report(ReportLayout.v2);
      final inventory = InventoryController(sync: sync, now: () => DateTime(2026, 12, 2, 8))
        ..master = const MasterData(plants: [], statuses: []);
      addTearDown(inventory.dispose);
      inventory.selectPlant('6711');
      await inventory.search();
      final target = a1(inventory.data!).rows.last;

      api.markError = const ApiException(404, 'record_not_found', '');
      expect(
        await inventory.markDeleted(target),
        'Không đánh dấu xóa được: Không tìm thấy dòng kiểm kê trong file BBKK. Vui lòng thử lại.',
      );
      api.markError = const ApiException(409, 'record_changed', '');
      expect(
        await inventory.markDeleted(target),
        'Không đánh dấu xóa được: Dòng kiểm kê trong file BBKK vừa thay đổi. Vui lòng thử lại.',
      );
      api.markError = const NetworkException('offline');
      final offline = await inventory.markDeleted(target);
      expect(offline, startsWith('Không đánh dấu xóa được: '));
      expect(offline, endsWith('. Vui lòng thử lại.'));
      expect(a1(inventory.data!).total, 2);
    });

    test('a pending row and a row without a transaction id are never sent', () async {
      api.recordsBody = {
        'values': [reportHeaderRow(), reportSheetRow(row(''))..[4] = 'A1'],
      };
      final inventory = InventoryController(sync: sync, now: () => DateTime(2026, 12, 2, 8))
        ..master = const MasterData(plants: [], statuses: []);
      addTearDown(inventory.dispose);
      inventory.selectPlant('6711');
      await inventory.search();
      api.offline = true;
      await expectLater(inventory.confirm(row('T-9')), throwsFormatException);
      expect(await store.queued(), isEmpty);
      await inventory.confirm(row('D-20261202082105-000009'));
      for (final r in a1(inventory.data!).rows) {
        expect(r.canBeMarkedDeleted, isFalse);
        expect(await inventory.markDeleted(r), isNotNull);
      }
      expect(api.markCalls, isEmpty);
    });
  });

  group('the period chosen on KK01', () {
    late InventoryController inventory;
    var clock = DateTime(2026, 12, 2, 8);

    setUp(() {
      clock = DateTime(2026, 12, 2, 8);
      api.dataByPeriod['1126'] = bookOf('NOV');
      api.dataByPeriod['1226'] = bookOf('DEC');
      api.dataByPeriod['0127'] = bookOf('JAN');
      inventory = InventoryController(sync: sync, now: () => clock)
        ..master = const MasterData(plants: [], statuses: []);
      addTearDown(inventory.dispose);
      inventory.selectPlant('6711');
    });

    test('offers the previous, the current and the next month, the current one chosen', () {
      expect([for (final p in inventory.periodChoices) p.code], ['1126', '1226', '0127']);
      expect(inventory.period.code, '1226');
      expect(inventory.currentPeriod.code, '1226');
    });

    test('choosing another period clears the documents until the next search', () async {
      await inventory.search();
      expect(inventory.data!.book.documents, ['DEC']);
      final view = inventory.view;

      inventory.selectPeriod(const Period(11, 2026));
      expect(inventory.period.code, '1126');
      expect(inventory.data, isNull);
      expect(inventory.searched, isFalse);
      expect(inventory.searchMessage, isNull);
      expect(inventory.view, isNot(view), reason: 'a form loaded from the old list must not confirm');

      await inventory.search();
      expect(inventory.data!.book.documents, ['NOV']);
      expect(inventory.dataPeriod.code, '1126');

      // Rows of the open document go to the file of the chosen period.
      await inventory.confirm(row('D-20261202082105-000001', document: 'NOV'));
      await inventory.pushNow();
      expect(api.writePeriods, ['1126']);
    });

    test('choosing the period already chosen changes nothing', () async {
      await inventory.search();
      final view = inventory.view;
      final data = inventory.data;
      inventory.selectPeriod(const Period(12, 2026));
      expect(inventory.view, view);
      expect(inventory.data, same(data));
      expect(inventory.searched, isTrue);
    });

    test('a period outside the three offered is not taken', () async {
      await inventory.search();
      inventory.selectPeriod(const Period(6, 2026));
      expect(inventory.period.code, '1226');
      expect(inventory.data, isNotNull);
    });

    test('a search started under another period does not fill the list', () async {
      api.dataGates['1226'] = Completer<void>();
      final searching = inventory.search();
      await Future<void>.delayed(Duration.zero);
      inventory.selectPeriod(const Period(1, 2027));
      api.dataGates['1226']!.complete();
      await searching;
      expect(inventory.data, isNull, reason: 'the answer is of December, the choice is January');
      expect(inventory.searched, isFalse);
      expect(inventory.searching, isFalse);
    });

    test('the current month follows the clock until another one is chosen', () async {
      clock = DateTime(2027, 1, 1, 0, 5);
      expect(inventory.period.code, '0127');
      await inventory.search();
      expect(inventory.data!.book.documents, ['JAN']);

      // A chosen month stays chosen while it is still offered…
      inventory.selectPeriod(const Period(12, 2026));
      expect(inventory.period.code, '1226');
      clock = DateTime(2027, 1, 20);
      expect(inventory.period.code, '1226');
      // …and gives way to the current one when it no longer is.
      clock = DateTime(2027, 3, 1);
      expect(inventory.period.code, '0327');
    });
  });

  test('changing the plant during a search leaves the search button usable', () async {
    final inventory = InventoryController(sync: sync, now: () => DateTime(2026, 12, 2, 8));
    addTearDown(inventory.dispose);
    inventory.selectPlant('6711');
    api.dataGate = Completer<void>();
    final searching = inventory.search();
    await Future<void>.delayed(Duration.zero);
    expect(inventory.searching, isTrue);

    inventory.selectPlant('671V');
    api.dataGate!.complete();
    await searching;
    expect(inventory.searching, isFalse);
    expect(inventory.searched, isFalse, reason: 'the result belonged to the other plant');
    expect(inventory.data, isNull);

    api.dataGate = null;
    await inventory.search();
    expect(inventory.searched, isTrue);
    expect(inventory.data, isNotNull);
  });

  test('a file the server asked to wait for is not sent to again before that time', () async {
    var clock = DateTime(2026, 12, 2, 8);
    sync = SyncEngine(api: api, store: store, userId: () => user, now: () => clock, random: Random(1));
    await sync.enqueue('6711', _period, row('T-1'));
    await sync.enqueue('671V', _period, row('T-2'));
    api
      ..failNext = const ApiException(502, 'onedrive_unavailable', 'throttled', null, Duration(minutes: 5))
      ..failCount = 1;
    expect((await sync.push()).error, isA<ApiException>());
    expect(api.calls, [
      ['T-1'],
    ]);

    // The retry a minute later: the throttled file is left alone, the other one goes.
    clock = clock.add(const Duration(minutes: 1));
    final early = await sync.push();
    expect(api.calls, [
      ['T-1'],
      ['T-2'],
    ]);
    expect(early.delivered, {'T-2'});
    expect(early.remaining, 1);
    expect(early.error, isA<ApiException>().having((e) => e.code, 'code', 'onedrive_unavailable'));

    clock = clock.add(const Duration(minutes: 4, seconds: 1));
    final late = await sync.push();
    expect(late.delivered, {'T-1'});
    expect(late.error, isNull);
    expect(late.remaining, 0);
  });

  test('a push round stops when the session changes hands, and the rest waits for its user', () async {
    for (var i = 0; i < 120; i++) {
      await sync.enqueue('6711', _period, row('T-$i'));
    }
    // u1 signs out and u2 signs in while the first batch is out. Sent now, the other rows
    // would get u2 in column S.
    api.onWrite = () => user = 'u2';
    await sync.push();
    expect(api.calls, hasLength(1));
    expect(api.file, hasLength(50));

    api.onWrite = null;
    user = 'u1';
    expect(await sync.pendingCount(), 70);
    await sync.push();
    expect(api.file, hasLength(120));
  });

  test('a plant the server refuses shows nothing from the copy on the device', () async {
    final inventory = InventoryController(sync: sync, now: () => DateTime(2026, 12, 2, 8));
    addTearDown(inventory.dispose);
    inventory.selectPlant('6711');
    await inventory.search();
    expect(inventory.data, isNotNull);

    // The admin moved the user to another company; the copy of the plant is still on the device.
    api.forbiddenPlants.add('6711');
    await inventory.search();
    expect(inventory.data, isNull);
    expect(inventory.searchMessage!.kind, MessageKind.error);
    expect(inventory.searchMessage!.text, contains('không được phân quyền Nhà máy 6711'));
    // The copy itself stays for whoever may use the plant; this user no longer gets it.
    expect(await sync.load('6711', _period), isNull);
    expect(await store.snapshot('data:6711:${_period.code}'), isNotNull);
    user = 'u2';
    expect(await sync.load('6711', _period), isNotNull);
  });

  group('answers for another period that arrive late', () {
    late DateTime clock;
    late InventoryController inventory;

    /// December's document is open, then the device's month turns.
    Future<void> openDecember(SyncEngine engine) async {
      clock = DateTime(2026, 12, 31, 23, 50);
      api.dataByPeriod['1226'] = bookOf('DEC');
      api.dataByPeriod['0127'] = bookOf('JAN');
      inventory = InventoryController(sync: engine, now: () => clock)
        ..master = const MasterData(plants: [], statuses: []);
      addTearDown(inventory.dispose);
      inventory.selectPlant('6711');
      await inventory.search();
      expect(inventory.data!.book.documents, ['DEC']);
      expect(inventory.dataPeriod.code, '1226');
    }

    /// What the user does next: picks the document on screen and confirms a row for it.
    Future<void> confirmOnScreen() async {
      final document = inventory.data!.book.documents.single;
      final sent = await inventory.confirm(row('D-20261202082105-000001', document: document));
      expect((await sent).delivered, isTrue);
      expect(document, 'JAN');
      expect(api.writeDocuments, ['JAN']);
      expect(api.writePeriods, ['0127'], reason: 'the document and the file it is written to are the same month');
    }

    test('a Làm mới of December answered after the January search leaves January on screen', () async {
      await openDecember(sync);

      // Làm mới on the December document: the server has not answered yet.
      api.dataGates['1226'] = Completer<void>();
      final refreshing = inventory.refresh();
      await pumpEventQueue();

      // Back on KK01 after midnight, same plant: Tìm kiếm reads January and finishes.
      clock = DateTime(2027, 1, 1, 0, 10);
      await inventory.search();
      expect(inventory.data!.book.documents, ['JAN']);

      // Only now does December's answer arrive.
      api.dataGates.remove('1226')!.complete();
      await refreshing;

      expect(inventory.data!.book.documents, ['JAN'], reason: 'the list is still January\'s');
      expect(inventory.dataPeriod.code, '0127');
      await confirmOnScreen();
    });

    test('a re-read of December\'s copy that finishes after the January search leaves January on screen', () async {
      final gated = GatedStore();
      final engine = SyncEngine(
        api: api,
        store: gated,
        userId: () => user,
        now: () => DateTime(2026, 12, 2, 8),
        random: Random(1),
      );
      await openDecember(engine);

      // The queue changed and the copy on the device is read again: SQLite has not answered yet.
      gated
        ..gate = Completer<void>()
        ..holds = (key) => key.endsWith(':1226');
      final reloading = inventory.reloadLocal();
      await pumpEventQueue();

      clock = DateTime(2027, 1, 1, 0, 10);
      await inventory.search();
      expect(inventory.data!.book.documents, ['JAN']);

      gated.gate!.complete();
      await reloading;

      expect(inventory.data!.book.documents, ['JAN']);
      expect(inventory.dataPeriod.code, '0127');
      await confirmOnScreen();
    });
  });

  group('a plant the server refused', () {
    const refusedText = 'không được phân quyền Nhà máy 6711';
    InventoryController open(SyncEngine engine) {
      final inventory = InventoryController(sync: engine, now: () => DateTime(2026, 12, 2, 8));
      addTearDown(inventory.dispose);
      return inventory..selectPlant('6711');
    }

    SyncEngine engine() =>
        SyncEngine(api: api, store: store, userId: () => user, now: () => DateTime(2026, 12, 2, 8), random: Random(1));

    /// u1 has a copy of the plant and a row waiting; then the server refuses the plant, the
    /// plant list cannot be read again, and the network goes.
    Future<InventoryController> refusedThenOffline() async {
      final inventory = open(sync);
      await inventory.search();
      expect(inventory.data, isNotNull);
      await sync.enqueue('6711', _period, row('T-1'));

      api
        ..forbiddenPlants.add('6711')
        ..masterError = const NetworkException('offline');
      await inventory.search();
      await pumpEventQueue();
      expect(inventory.data, isNull);
      expect(inventory.plant, '6711', reason: 'the plant list was not reloaded, so the plant is still chosen');

      api.offline = true;
      return inventory;
    }

    // Start: u1 has a copy of the plant. Order: one search reads both files at once; the
    // report answers 403 forbidden and the data file fails on the network, in either order.
    // Then the search is repeated offline.
    for (final first in ['report', 'data']) {
      test(
        'is remembered when only the report read was refused and the data read failed ($first answers first)',
        () async {
          final inventory = open(sync);
          await inventory.search();
          expect(inventory.data, isNotNull);

          api
            ..recordsError = const ApiException(403, 'forbidden', 'other company')
            ..dataError = const NetworkException('offline')
            ..recordsGate = Completer<void>()
            ..dataGate = Completer<void>()
            ..masterError = const NetworkException('offline');
          final searching = inventory.search();
          await pumpEventQueue();
          if (first == 'report') {
            api.recordsGate!.complete();
            await pumpEventQueue();
            api.dataGate!.complete();
          } else {
            api.dataGate!.complete();
            await pumpEventQueue();
            api.recordsGate!.complete();
          }
          await searching;
          await pumpEventQueue();

          expect(inventory.data, isNull, reason: 'the server refused the plant in this very search');
          expect(inventory.searchMessage!.text, contains(refusedText));
          expect(await sync.refused('6711'), isTrue);

          api
            ..recordsGate = null
            ..dataGate = null
            ..offline = true;
          await inventory.search();
          expect(inventory.data, isNull, reason: 'the copy on the device must not come back');
          expect(inventory.searchMessage!.text, contains(refusedText));

          // The refusal is this user's, for this plant.
          expect(await sync.refused('671V'), isFalse);
          user = 'u2';
          expect(await sync.refused('6711'), isFalse);
        },
      );
    }

    // Order: a read of the report is out (the server has accepted it, the answer is slow);
    // then the plant is taken away and a search is refused; then the old read answers 200.
    test('is not lifted by the late answer of a read that was sent before it', () async {
      final inventory = open(sync);
      await inventory.search();
      api.recordsGate = Completer<void>();
      final old = sync.pullRecords('6711', _period);
      await pumpEventQueue();

      api
        ..forbiddenPlants.add('6711')
        ..masterError = const NetworkException('offline');
      final gate = api.recordsGate!;
      api.recordsGate = null;
      await inventory.search();
      expect(await sync.refused('6711'), isTrue);
      expect(inventory.data, isNull);

      gate.complete();
      // The old read has nothing to show either: the copy is closed.
      await expectLater(old, throwsA(isA<ApiException>().having((e) => e.code, 'code', 'forbidden')));
      await pumpEventQueue();

      expect(await sync.refused('6711'), isTrue, reason: 'an answer older than the refusal lifted it');
      api.offline = true;
      await inventory.search();
      expect(inventory.data, isNull);
      expect(inventory.searchMessage!.text, contains(refusedText));
    });

    test('stays closed when searched again offline', () async {
      final inventory = await refusedThenOffline();
      await inventory.search();
      expect(inventory.data, isNull, reason: 'the copy on the device must not come back');
      expect(inventory.searchMessage!.kind, MessageKind.error);
      expect(inventory.searchMessage!.text, contains(refusedText));

      // Nor through the re-read that follows a change of the queue.
      await inventory.reloadLocal();
      expect(inventory.data, isNull);
      // The rows waiting are untouched, and so is the copy for whoever may use it.
      expect(await sync.pendingCount(), 1);
      expect((await store.queued(userId: 'u1')).single.transactionId, 'T-1');
    });

    test('stays closed after the app is opened again', () async {
      await refusedThenOffline();
      final reopened = open(engine());
      await reopened.search();
      expect(reopened.data, isNull);
      expect(reopened.searchMessage!.text, contains(refusedText));
      expect(await engine().pendingCount(), 1);
    });

    test('opens again once the server allows the plant, also offline afterwards', () async {
      final inventory = await refusedThenOffline();
      api
        ..offline = false
        ..forbiddenPlants.clear()
        ..masterError = null;
      await inventory.search();
      expect(inventory.data, isNotNull);
      expect(inventory.data!.pending, {'T-1'});

      api.offline = true;
      await inventory.search();
      expect(inventory.data, isNotNull, reason: 'verified online since, so the copy may be used');
      expect(inventory.searchMessage!.kind, MessageKind.warning);
    });

    test('does not close the copy for another user of the device who may use the plant', () async {
      await refusedThenOffline();
      user = 'u2';
      final other = open(engine());
      await other.search();
      expect(other.data, isNotNull);
      expect(other.searchMessage!.kind, MessageKind.warning);
      expect(other.data!.book.documents, ['CT1']);

      user = 'u1';
      expect(await sync.pendingCount(), 1, reason: 'u1\'s row still waits for u1');
    });
  });

  test('a document opened before the month ends keeps writing to that month', () async {
    var clock = DateTime(2026, 12, 31, 23, 50);
    final inventory = InventoryController(sync: sync, now: () => clock)
      ..master = const MasterData(plants: [], statuses: []);
    addTearDown(inventory.dispose);
    inventory.selectPlant('6711');
    await inventory.search();

    clock = DateTime(2027, 1, 1, 0, 10);
    expect(inventory.period.code, '0127');
    expect(inventory.dataPeriod.code, '1226');
    final sent = await inventory.confirm(row('D-20261202082105-000001'));
    expect((await sent).delivered, isTrue);
    expect(api.writePeriods, ['1226']);
    expect(inventory.data!.book.document('CT1').asset('A1')!.total, 1);

    // The next search is the new month's.
    await inventory.search();
    expect(inventory.dataPeriod.code, '0127');
  });

  test('pull reads the data file and the report at once', () async {
    api.dataGate = Completer<void>();
    final pulling = sync.pull('6711', _period);
    await Future<void>.delayed(Duration.zero);
    expect(api.recordsAsked, 1, reason: 'the report is asked for while the data read is still out');
    api.dataGate!.complete();
    expect((await pulling).book.bookRows, hasLength(1));
  });

  test('pull reports a failed report read after the data read, without an unhandled error', () async {
    api.dataGate = Completer<void>();
    api.recordsError = const ApiException(423, 'file_locked', 'locked');
    final pulling = sync.pull('6711', _period);
    await Future<void>.delayed(Duration.zero);
    api.dataGate!.complete();
    await expectLater(pulling, throwsA(isA<ApiException>()));
    expect(await sync.load('6711', _period), isNull);
  });

  group('the tag of the data file', () {
    late Object? header;
    setUp(() => header = (api.dataBody['values'] as List).first);
    Map<String, dynamic> bookWith(String asset) => {
      'values': [
        header,
        ['CT1', 6711, 671101041, 'Phòng IT', asset, 'Máy', 'Cái', 1, '01 - Đang sử dụng'],
      ],
    };

    test('is sent with the next read, and the copy is used while the file is unchanged', () async {
      api.dataTag = '"v1"';
      await sync.pull('6711', _period);
      // What the server would send now is not asked for: the file is still "v1".
      api.dataBody = bookWith('NOT-SENT');
      final again = await sync.pull('6711', _period);
      expect(api.heldTags, [null, '"v1"']);
      expect(again.book.bookRows.single.assetCode, 'A1');
      expect(again.dataCreated, isFalse);
      // The copy still carries its tag for the read after this one.
      await sync.pull('6711', _period);
      expect(api.heldTags.last, '"v1"');
    });

    test('is not sent when the user asks for the latest, and the sheet read then replaces the copy', () async {
      api.dataTag = '"v1"';
      await sync.pull('6711', _period);
      // Saved a moment ago: the server would still call the file "v1".
      api.dataBody = bookWith('A2');
      final latest = await sync.pull('6711', _period, fresh: true);
      expect(api.heldTags, [null, null]);
      // And the server is told so: it keeps a copy of its own that it would answer from.
      expect(api.freshAsks, [false, true]);
      expect(latest.book.bookRows.single.assetCode, 'A2');
      // The copy made by that read carries the tag again.
      await sync.pull('6711', _period);
      expect(api.heldTags.last, '"v1"');
    });

    test('is replaced together with the sheet when the file has changed', () async {
      api.dataTag = '"v1"';
      await sync.pull('6711', _period);
      api.dataTag = '"v2"';
      api.dataBody = bookWith('A2');
      final changed = await sync.pull('6711', _period);
      expect(changed.book.bookRows.single.assetCode, 'A2');
      await sync.pull('6711', _period);
      expect(api.heldTags, [null, '"v1"', '"v2"']);
    });

    test('is dropped when the server sends a sheet without one', () async {
      api.dataTag = '"v1"';
      await sync.pull('6711', _period);
      api.dataTag = null;
      api.dataBody = bookWith('A2');
      await sync.pull('6711', _period);
      await sync.pull('6711', _period);
      expect(api.heldTags, [null, '"v1"', null]);
    });

    test('is not kept from a sheet that could not be read', () async {
      api.dataTag = '"v1"';
      await sync.pull('6711', _period);
      api.dataTag = '"v2"';
      api.dataBody = {
        'values': [
          ['x'],
        ],
      };
      await expectLater(sync.pull('6711', _period), throwsA(isA<SheetFormatException>()));
      api.dataBody = bookWith('A2');
      final read = await sync.pull('6711', _period);
      // Still asking with the tag of the copy it kept, so the repaired file is sent.
      expect(api.heldTags.last, '"v1"');
      expect(read.book.bookRows.single.assetCode, 'A2');
    });
  });

  test('pull keeps a copy and merges pending rows; a bad sheet keeps the old copy', () async {
    expect(await sync.load('6711', _period), isNull);
    await sync.enqueue('6711', _period, row('T-1'));
    final data = await sync.pull('6711', _period);
    expect(data.book.document('CT1').progress().counted, 1);
    expect(data.pending, {'T-1'});

    api.dataBody = {
      'values': [
        ['x'],
      ],
    };
    api.recordsBody = {
      'values': [
        ['not the header'],
      ],
    };
    await expectLater(sync.pull('6711', _period), throwsA(isA<SheetFormatException>()));
    final kept = await sync.load('6711', _period);
    expect(kept!.book.bookRows, hasLength(1));
  });
}
