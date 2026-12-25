import 'dart:convert';

import 'package:idb_shim/idb.dart' as idb;
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import 'models.dart';

/// A row created on this device and not yet confirmed to be in the report file ("Chờ đồng bộ").
class QueuedRow {
  const QueuedRow({required this.userId, required this.plant, required this.period, required this.row, this.error});

  /// The user who confirmed the row: only that user's session may deliver it (column S).
  final String userId;
  final String plant;
  final String period;
  final CountRow row;

  /// Error code of a rejection the row will never get past as it is (`invalid_request`); such a
  /// row is no longer sent and is shown to the user instead.
  final String? error;

  String get transactionId => row.transactionId;
}

/// A server answer kept on the device, with when it was read.
class Snapshot {
  const Snapshot(this.body, this.fetchedAt);

  final Map<String, dynamic> body;
  final DateTime fetchedAt;
}

/// The device copy (system prompt §9 "Phía app"): read data, the queue and the transaction-id
/// counter. Holds no tokens.
abstract class InventoryStore {
  Future<String?> value(String key);
  Future<void> setValue(String key, String value);

  /// Increments and returns the persistent counter of transaction ids: 1…999999, then 1 again.
  Future<int> nextSequence();

  Future<Snapshot?> snapshot(String key);
  Future<void> saveSnapshot(String key, Map<String, dynamic> body, DateTime fetchedAt);

  Future<void> enqueue(QueuedRow row);

  /// In the order they were created.
  Future<List<QueuedRow>> queued({String? userId, String? plant, String? period});
  Future<void> remove(Iterable<String> transactionIds);
  Future<void> markFailed(Iterable<String> transactionIds, String code);
}

const maxSequence = 999999;

int _next(int? current) => current == null || current >= maxSequence || current < 0 ? 1 : current + 1;

Map<String, dynamic> _rowJson(CountRow r) => {...r.toRecordJson(), 'status_name': r.statusName};

CountRow _rowFrom(Map<String, dynamic> json) {
  final row = CountRow.fromRecordJson(json, synced: false);
  final name = json['status_name'] as String?;
  if (name == null) return row;
  return CountRow(
    transactionId: row.transactionId,
    document: row.document,
    department: row.department,
    assetCode: row.assetCode,
    assetName: row.assetName,
    unit: row.unit,
    bookQuantity: row.bookQuantity,
    countedQuantity: row.countedQuantity,
    statusCode: row.statusCode,
    statusName: name,
    note: row.note,
    performedDate: row.performedDate,
    performedTime: row.performedTime,
    device: row.device,
    synced: false,
  );
}

/// SQLite on the device.
class SqliteInventoryStore implements InventoryStore {
  SqliteInventoryStore._(this._db);

  final Database _db;

  static Future<SqliteInventoryStore> open({String name = 'inventory.db'}) async {
    final db = await openDatabase(
      p.join(await getDatabasesPath(), name),
      version: 1,
      onCreate: (db, version) async {
        await db.execute('CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        await db.execute(
          'CREATE TABLE snapshots (key TEXT PRIMARY KEY, body TEXT NOT NULL, fetched_at INTEGER NOT NULL)',
        );
        await db.execute('''
          CREATE TABLE queue (
            seq INTEGER PRIMARY KEY AUTOINCREMENT,
            transaction_id TEXT NOT NULL UNIQUE,
            user_id TEXT NOT NULL,
            plant TEXT NOT NULL,
            period TEXT NOT NULL,
            record TEXT NOT NULL,
            error TEXT
          )''');
      },
    );
    return SqliteInventoryStore._(db);
  }

  @override
  Future<String?> value(String key) async {
    final rows = await _db.query('kv', columns: ['value'], where: 'key = ?', whereArgs: [key]);
    return rows.isEmpty ? null : rows.first['value'] as String;
  }

  @override
  Future<void> setValue(String key, String value) =>
      _db.insert('kv', {'key': key, 'value': value}, conflictAlgorithm: ConflictAlgorithm.replace);

  @override
  Future<int> nextSequence() => _db.transaction((txn) async {
    final rows = await txn.query('kv', columns: ['value'], where: 'key = ?', whereArgs: ['sequence']);
    final next = _next(rows.isEmpty ? null : int.tryParse(rows.first['value'] as String));
    await txn.insert('kv', {'key': 'sequence', 'value': '$next'}, conflictAlgorithm: ConflictAlgorithm.replace);
    return next;
  });

  @override
  Future<Snapshot?> snapshot(String key) async {
    final rows = await _db.query('snapshots', where: 'key = ?', whereArgs: [key]);
    if (rows.isEmpty) return null;
    return Snapshot(
      jsonDecode(rows.first['body'] as String) as Map<String, dynamic>,
      DateTime.fromMillisecondsSinceEpoch(rows.first['fetched_at'] as int),
    );
  }

  @override
  Future<void> saveSnapshot(String key, Map<String, dynamic> body, DateTime fetchedAt) => _db.insert('snapshots', {
    'key': key,
    'body': jsonEncode(body),
    'fetched_at': fetchedAt.millisecondsSinceEpoch,
  }, conflictAlgorithm: ConflictAlgorithm.replace);

  @override
  Future<void> enqueue(QueuedRow row) => _db.insert('queue', {
    'transaction_id': row.transactionId,
    'user_id': row.userId,
    'plant': row.plant,
    'period': row.period,
    'record': jsonEncode(_rowJson(row.row)),
    'error': row.error,
  }, conflictAlgorithm: ConflictAlgorithm.ignore);

  @override
  Future<List<QueuedRow>> queued({String? userId, String? plant, String? period}) async {
    final where = <String>[];
    final args = <Object>[];
    void add(String column, String? v) {
      if (v == null) return;
      where.add('$column = ?');
      args.add(v);
    }

    add('user_id', userId);
    add('plant', plant);
    add('period', period);
    final rows = await _db.query(
      'queue',
      where: where.isEmpty ? null : where.join(' AND '),
      whereArgs: args,
      orderBy: 'seq',
    );
    return [
      for (final r in rows)
        QueuedRow(
          userId: r['user_id'] as String,
          plant: r['plant'] as String,
          period: r['period'] as String,
          row: _rowFrom(jsonDecode(r['record'] as String) as Map<String, dynamic>),
          error: r['error'] as String?,
        ),
    ];
  }

  @override
  Future<void> remove(Iterable<String> transactionIds) => _db.transaction((txn) async {
    for (final id in transactionIds) {
      await txn.delete('queue', where: 'transaction_id = ?', whereArgs: [id]);
    }
  });

  @override
  Future<void> markFailed(Iterable<String> transactionIds, String code) => _db.transaction((txn) async {
    for (final id in transactionIds) {
      await txn.update('queue', {'error': code}, where: 'transaction_id = ?', whereArgs: [id]);
    }
  });
}

/// IndexedDB, for the app running in a browser, where there is no SQLite. Same three tables
/// as the SQLite store: `kv`, `snapshots`, and `queue` in the order the rows were confirmed.
///
/// A browser may evict a site's storage (Safari does after about a week without a visit,
/// unless the app is on the Home Screen), so a row that waits here is less safe than one on
/// an installed app: the sign-in screen tells the user how to keep it.
class IdbInventoryStore implements InventoryStore {
  IdbInventoryStore._(this._db);

  final idb.Database _db;

  static const _kv = 'kv';
  static const _snapshots = 'snapshots';
  static const _queue = 'queue';
  static const _byTransaction = 'transaction_id';

  static Future<IdbInventoryStore> open(idb.IdbFactory factory, {String name = 'inventory'}) async {
    final db = await factory.open(
      name,
      version: 1,
      onUpgradeNeeded: (event) {
        final db = event.database;
        db.createObjectStore(_kv);
        db.createObjectStore(_snapshots);
        // The generated key is the order of creation, like `seq` in the SQLite store.
        db.createObjectStore(_queue, autoIncrement: true).createIndex(_byTransaction, 'transaction_id', unique: true);
      },
    );
    return IdbInventoryStore._(db);
  }

  // Inside a transaction only IndexedDB requests are awaited: a transaction commits by itself
  // as soon as the page does anything else.

  @override
  Future<String?> value(String key) async {
    final txn = _db.transaction(_kv, idb.idbModeReadOnly);
    final value = await txn.objectStore(_kv).getObject(key);
    await txn.completed;
    return value is String ? value : null;
  }

  @override
  Future<void> setValue(String key, String value) async {
    final txn = _db.transaction(_kv, idb.idbModeReadWrite);
    await txn.objectStore(_kv).put(value, key);
    await txn.completed;
  }

  @override
  Future<int> nextSequence() async {
    // Read and write in one transaction: two tabs must never hand out the same number.
    final txn = _db.transaction(_kv, idb.idbModeReadWrite);
    final store = txn.objectStore(_kv);
    final current = await store.getObject('sequence');
    final next = _next(current is String ? int.tryParse(current) : null);
    await store.put('$next', 'sequence');
    await txn.completed;
    return next;
  }

  @override
  Future<Snapshot?> snapshot(String key) async {
    final txn = _db.transaction(_snapshots, idb.idbModeReadOnly);
    final found = await txn.objectStore(_snapshots).getObject(key);
    await txn.completed;
    if (found is! Map) return null;
    return Snapshot(
      jsonDecode(found['body'] as String) as Map<String, dynamic>,
      DateTime.fromMillisecondsSinceEpoch((found['fetched_at'] as num).toInt()),
    );
  }

  @override
  Future<void> saveSnapshot(String key, Map<String, dynamic> body, DateTime fetchedAt) async {
    final txn = _db.transaction(_snapshots, idb.idbModeReadWrite);
    await txn.objectStore(_snapshots).put({
      'body': jsonEncode(body),
      'fetched_at': fetchedAt.millisecondsSinceEpoch,
    }, key);
    await txn.completed;
  }

  @override
  Future<void> enqueue(QueuedRow row) async {
    final txn = _db.transaction(_queue, idb.idbModeReadWrite);
    final store = txn.objectStore(_queue);
    // A row confirmed twice is kept once, as with INSERT OR IGNORE.
    if (await store.index(_byTransaction).getKey(row.transactionId) == null) {
      await store.add({
        'transaction_id': row.transactionId,
        'user_id': row.userId,
        'plant': row.plant,
        'period': row.period,
        'record': jsonEncode(_rowJson(row.row)),
        'error': row.error,
      });
    }
    await txn.completed;
  }

  @override
  Future<List<QueuedRow>> queued({String? userId, String? plant, String? period}) async {
    final txn = _db.transaction(_queue, idb.idbModeReadOnly);
    // In key order, which is the order the rows were added.
    final all = await txn.objectStore(_queue).getAll();
    await txn.completed;
    return [
      for (final entry in all.cast<Map>())
        if ((userId == null || entry['user_id'] == userId) &&
            (plant == null || entry['plant'] == plant) &&
            (period == null || entry['period'] == period))
          QueuedRow(
            userId: entry['user_id'] as String,
            plant: entry['plant'] as String,
            period: entry['period'] as String,
            row: _rowFrom(jsonDecode(entry['record'] as String) as Map<String, dynamic>),
            error: entry['error'] as String?,
          ),
    ];
  }

  @override
  Future<void> remove(Iterable<String> transactionIds) async {
    final txn = _db.transaction(_queue, idb.idbModeReadWrite);
    final store = txn.objectStore(_queue);
    for (final id in transactionIds) {
      final key = await store.index(_byTransaction).getKey(id);
      if (key != null) await store.delete(key);
    }
    await txn.completed;
  }

  @override
  Future<void> markFailed(Iterable<String> transactionIds, String code) async {
    final txn = _db.transaction(_queue, idb.idbModeReadWrite);
    final store = txn.objectStore(_queue);
    for (final id in transactionIds) {
      final key = await store.index(_byTransaction).getKey(id);
      if (key == null) continue;
      final entry = await store.getObject(key);
      if (entry is Map) await store.put({...entry, 'error': code}, key);
    }
    await txn.completed;
  }
}

/// In memory, for tests.
class MemoryInventoryStore implements InventoryStore {
  final _values = <String, String>{};
  final _snapshots = <String, Snapshot>{};
  final _queue = <QueuedRow>[];

  @override
  Future<String?> value(String key) async => _values[key];

  @override
  Future<void> setValue(String key, String value) async => _values[key] = value;

  @override
  Future<int> nextSequence() async {
    final next = _next(int.tryParse(_values['sequence'] ?? ''));
    _values['sequence'] = '$next';
    return next;
  }

  @override
  Future<Snapshot?> snapshot(String key) async {
    final s = _snapshots[key];
    // Through JSON, like the SQLite store, so callers never share the maps.
    return s == null ? null : Snapshot(jsonDecode(jsonEncode(s.body)) as Map<String, dynamic>, s.fetchedAt);
  }

  @override
  Future<void> saveSnapshot(String key, Map<String, dynamic> body, DateTime fetchedAt) async =>
      _snapshots[key] = Snapshot(jsonDecode(jsonEncode(body)) as Map<String, dynamic>, fetchedAt);

  @override
  Future<void> enqueue(QueuedRow row) async {
    if (_queue.any((q) => q.transactionId == row.transactionId)) return;
    _queue.add(row);
  }

  @override
  Future<List<QueuedRow>> queued({String? userId, String? plant, String? period}) async => [
    for (final q in _queue)
      if ((userId == null || q.userId == userId) &&
          (plant == null || q.plant == plant) &&
          (period == null || q.period == period))
        q,
  ];

  @override
  Future<void> remove(Iterable<String> transactionIds) async {
    final ids = transactionIds.toSet();
    _queue.removeWhere((q) => ids.contains(q.transactionId));
  }

  @override
  Future<void> markFailed(Iterable<String> transactionIds, String code) async {
    final ids = transactionIds.toSet();
    for (var i = 0; i < _queue.length; i++) {
      final q = _queue[i];
      if (ids.contains(q.transactionId)) {
        _queue[i] = QueuedRow(userId: q.userId, plant: q.plant, period: q.period, row: q.row, error: code);
      }
    }
  }
}
