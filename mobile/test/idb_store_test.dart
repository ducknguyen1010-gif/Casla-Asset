import 'package:casla_asset/src/inventory/models.dart';
import 'package:casla_asset/src/inventory/store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:idb_shim/idb_client_memory.dart';

// The store of the app in a browser, run here against idb_shim's in-memory IndexedDB. The
// rows waiting to be sent live in it, so it must behave exactly like the SQLite store.

CountRow row(String id, {String statusName = 'Đang sử dụng'}) => CountRow(
  transactionId: id,
  document: 'CT1',
  department: const Department('671101041', 'Phòng IT'),
  assetCode: 'A1',
  assetName: 'Máy',
  unit: 'Cái',
  bookQuantity: 1,
  countedQuantity: -2,
  statusCode: '01',
  statusName: statusName,
  note: 'ghi chú',
  performedDate: '02/12/2026',
  performedTime: '08:21:05',
  device: 'iPhone (trình duyệt)',
  synced: false,
);

QueuedRow queuedRow(String id, {String user = 'u1', String plant = '6711', String period = '1226'}) =>
    QueuedRow(userId: user, plant: plant, period: period, row: row(id));

void main() {
  late IdbInventoryStore store;
  final factory = newIdbFactoryMemory();
  var database = 0;

  setUp(() async => store = await IdbInventoryStore.open(factory, name: 'test-${database++}'));

  test('keeps values and the transaction counter, which wraps after 999999', () async {
    expect(await store.value('k'), isNull);
    await store.setValue('k', 'một');
    await store.setValue('k', 'hai');
    expect(await store.value('k'), 'hai');

    expect(await store.nextSequence(), 1);
    expect(await store.nextSequence(), 2);
    await store.setValue('sequence', '$maxSequence');
    expect(await store.nextSequence(), 1);
  });

  test('never hands out the same counter value to calls made at once', () async {
    final values = await Future.wait([for (var i = 0; i < 20; i++) store.nextSequence()]);
    expect(values.toSet(), hasLength(20));
  });

  test('returns a snapshot as it was saved, and the newest one for a key', () async {
    expect(await store.snapshot('data'), isNull);
    final at = DateTime.fromMillisecondsSinceEpoch(1797000000000);
    await store.saveSnapshot('data', {'values': [['a', 1], ['b', null]]}, at);
    await store.saveSnapshot('data', {'values': [['c', 2]]}, at.add(const Duration(minutes: 1)));
    final found = await store.snapshot('data');
    expect(found!.body, {'values': [['c', 2]]});
    expect(found.fetchedAt, at.add(const Duration(minutes: 1)));
  });

  test('keeps queued rows in the order they were confirmed, each once', () async {
    await store.enqueue(queuedRow('T-2'));
    await store.enqueue(queuedRow('T-1'));
    await store.enqueue(queuedRow('T-2'));
    await store.enqueue(queuedRow('T-3', user: 'u2'));
    await store.enqueue(queuedRow('T-4', plant: '6712'));
    await store.enqueue(queuedRow('T-5', period: '0127'));

    expect((await store.queued()).map((q) => q.transactionId), ['T-2', 'T-1', 'T-3', 'T-4', 'T-5']);
    expect((await store.queued(userId: 'u1', plant: '6711', period: '1226')).map((q) => q.transactionId), ['T-2', 'T-1']);
    expect((await store.queued(userId: 'u2')).map((q) => q.transactionId), ['T-3']);
  });

  test('gives a queued row back with every field it was confirmed with', () async {
    await store.enqueue(queuedRow('T-1'));
    final back = (await store.queued()).single;
    expect(back.userId, 'u1');
    expect(back.plant, '6711');
    expect(back.period, '1226');
    expect(back.error, isNull);
    expect(back.row.toRecordJson(), row('T-1').toRecordJson());
    expect(back.row.statusName, 'Đang sử dụng');
    expect(back.row.synced, isFalse);
  });

  test('removes only the rows the server has, and marks a rejected row without losing it', () async {
    for (final id in ['T-1', 'T-2', 'T-3']) {
      await store.enqueue(queuedRow(id));
    }
    await store.remove(['T-1', 'T-9']);
    await store.markFailed(['T-3', 'T-9'], 'invalid_request');

    final left = await store.queued();
    expect(left.map((q) => q.transactionId), ['T-2', 'T-3']);
    expect(left.map((q) => q.error), [null, 'invalid_request']);
    expect(left.last.row.toRecordJson(), row('T-3').toRecordJson());
  });

  test('still has the queue, the counter and the snapshots when the page is opened again', () async {
    final first = await IdbInventoryStore.open(factory, name: 'kept');
    await first.enqueue(queuedRow('T-1'));
    await first.nextSequence();
    await first.saveSnapshot('master', {'plants': []}, DateTime.fromMillisecondsSinceEpoch(1));

    final again = await IdbInventoryStore.open(factory, name: 'kept');
    expect((await again.queued()).single.transactionId, 'T-1');
    expect(await again.nextSequence(), 2);
    expect((await again.snapshot('master'))!.body, {'plants': []});
  });
}
