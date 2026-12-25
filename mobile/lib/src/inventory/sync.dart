import 'dart:async';
import 'dart:math';

import '../auth/api_client.dart';
import 'api.dart';
import 'calc.dart';
import 'models.dart';
import 'sheet_parser.dart';
import 'store.dart';

/// Codes that mean a batch will never be written as it is (system prompt §11).
const _permanentRejections = {'invalid_request', 'duplicate_in_batch'};

/// Codes after which pushing stops for this round and the rows stay queued.
bool _stopsPushing(Object e) => e is NetworkException || e is ApiException;

class PushOutcome {
  const PushOutcome({required this.delivered, required this.remaining, this.error, this.rejected = const []});

  /// Transaction ids now in the report file.
  final Set<String> delivered;

  /// Rows of the current user still waiting (rejected rows not included).
  final int remaining;

  /// What stopped the round: an [ApiException] or a [NetworkException]; null when every row went.
  final Object? error;

  /// Rows the server refused for good in this round.
  final List<String> rejected;
}

/// The book data and report of one plant and period as last read, with the device's pending rows.
class PlantData {
  const PlantData({
    required this.book,
    required this.dataFetchedAt,
    required this.recordsFetchedAt,
    required this.pending,
    required this.failed,
    this.dataCreated = false,
  });

  final InventoryBook book;
  final DateTime? dataFetchedAt;
  final DateTime? recordsFetchedAt;

  /// Rows on this device still waiting, by transaction id (any user).
  final Set<String> pending;

  /// Rows of this device the server refused for good.
  final List<QueuedRow> failed;

  /// The server just created the data file from the template (CT-MSG02).
  final bool dataCreated;
}

/// Everything between the screens and the server (system prompt §2 "Lớp sync tách riêng").
/// Screens read [PlantData] from here and never call [InventoryApi] themselves.
class SyncEngine {
  SyncEngine({required this.api, required this.store, required this.userId, DateTime Function()? now, Random? random})
    : _now = now ?? DateTime.now,
      _random = random ?? Random.secure();

  final InventoryApi api;
  final InventoryStore store;

  /// The signed-in user's id: only that user's rows are pushed.
  final String Function() userId;
  final DateTime Function() _now;
  final Random _random;

  Future<PushOutcome>? _pushing;

  /// Files (`plant:period`) the server asked not to be sent to before a time, with the error
  /// that said so. `''` stands for every file: the server itself is limiting this device.
  /// Kept in memory only: after a restart the first push simply asks again.
  final _held = <String, ({DateTime until, ApiException error})>{};

  /// The error that still holds [file] back, or null when it may be sent to.
  ApiException? _heldBy(String file) {
    for (final key in ['', file]) {
      final held = _held[key];
      if (held == null) continue;
      if (_now().isBefore(held.until)) return held.error;
      _held.remove(key);
    }
    return null;
  }

  void _hold(String file, ApiException e) {
    final wait = e.retryAfter;
    if (wait == null) return;
    _held[e.code == 'rate_limited' ? '' : file] = (until: _now().add(wait), error: e);
  }

  /// A row was queued while a round was running, so that round did not carry it.
  bool _queuedDuringPush = false;
  final _changes = StreamController<void>.broadcast();

  /// Fires when the queue or a snapshot changed.
  Stream<void> get changes => _changes.stream;

  static String _key(String kind, String plant, Period period) => '$kind:$plant:${period.code}';

  // ---- Identity of this device ----

  /// Random 8 hex characters, made once and kept (FS "Device ID").
  Future<String> deviceId() async {
    final stored = await store.value('device_id');
    if (stored != null) return stored;
    final id = [
      for (var i = 0; i < 4; i++) _random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ].join().toUpperCase();
    await store.setValue('device_id', id);
    return id;
  }

  /// `{Device ID}-{yyyyMMddHHmmss}-{6-digit counter}`, made once per row.
  Future<String> newTransactionId(DateTime at) async {
    final id = await deviceId();
    final seq = await store.nextSequence();
    String two(int n) => n.toString().padLeft(2, '0');
    final stamp = '${at.year}${two(at.month)}${two(at.day)}${two(at.hour)}${two(at.minute)}${two(at.second)}';
    return '$id-$stamp-${seq.toString().padLeft(6, '0')}';
  }

  // ---- Reading ----

  /// The server lists only the plants of the user's company code, so each user keeps their own
  /// copy of the master data: another user of this device must not be offered those plants.
  String get _masterKey => 'master:${userId()}';

  Future<MasterData?> cachedMaster() async {
    final s = await store.snapshot(_masterKey);
    return s == null ? null : MasterData.fromJson(s.body);
  }

  Future<MasterData> pullMaster() async {
    final key = _masterKey;
    final master = await api.master();
    await store.saveSnapshot(key, master.toJson(), _now());
    return master;
  }

  /// Reads the data file (the server creates it when missing) and the report, and keeps both.
  /// Throws [SheetFormatException] when a sheet does not have the expected shape, without
  /// replacing the copy on the device.
  ///
  /// With [fresh] the data file is read whatever the copy's tag says. The tag of a file moves
  /// about half a minute after an edit is saved (seen against real OneDrive), so the user
  /// who asks for the latest, with Làm mới, must not be answered from the copy.
  Future<PlantData> pull(String plant, Period period, {bool fresh = false}) {
    final key = _key('records', plant, period);
    return _duringReportRead(key, () async {
      // Both at once: they are two files, and each read is a second or more at Microsoft.
      // Both answers are waited for and heard as one turn: when the data read fails first (no
      // network), a `forbidden` from the report read still has to be kept, or the copy would
      // be offered again at the next search. A refusal is the answer that matters.
      final turn = ++_turn;
      // The copy of the data file carries the tag of the content it was read from. Sent
      // along, it lets the server answer "still that" without opening the workbook.
      final dataKey = _key('data', plant, period);
      final held = (await store.snapshot(dataKey))?.body;
      final tag = held?[InventoryApi.dataTagKey];
      final heldTag = !fresh && tag is String ? tag : null;
      final dataRead = _settled(
        _asking(
          plant,
          () => api.data(plant, period, heldTag: heldTag, fresh: fresh),
          turn: turn,
        ),
      );
      final reportRead = _settled(_asking(plant, () => api.records(plant, period), turn: turn));
      final dataAnswer = await dataRead;
      final reportAnswer = await reportRead;
      for (final answer in [dataAnswer, reportAnswer]) {
        final error = answer.error;
        if (error is ApiException && error.code == 'forbidden') Error.throwWithStackTrace(error, answer.stack!);
      }
      // Null: the file is still the content of the copy, which was parsed when it was kept.
      final data = dataAnswer.value() ?? held!;
      parseBookRows(data);
      final records = reportAnswer.value();
      parseCountRows(records);
      final at = _now();
      await store.saveSnapshot(dataKey, data, at);
      await _saveReport(key, records, at);
      _changes.add(null);
      return (await _copy(plant, period)).withCreated(data['created'] == true);
    });
  }

  /// The copy just saved. The server may have refused the plant to this user while the read
  /// was out: the copy is then closed, and that is the answer.
  Future<PlantData> _copy(String plant, Period period) async {
    final copy = await load(plant, period);
    if (copy == null) throw const ApiException(403, 'forbidden', 'The plant was refused to this user meanwhile.');
    return copy;
  }

  /// Reads only the report (Check, Làm mới on the counted tab).
  Future<PlantData> pullRecords(String plant, Period period) {
    final key = _key('records', plant, period);
    return _duringReportRead(key, () async {
      final records = await _asking(plant, () => api.records(plant, period));
      parseCountRows(records);
      await _saveReport(key, records, _now());
      _changes.add(null);
      return _copy(plant, period);
    });
  }

  // The copies of a plant's files are shared by the users of the device, but the right to the
  // plant is each user's own. When the server answers `forbidden` for a plant, that is kept
  // for the user (on the device, so it outlives a restart) and the copy is closed to them:
  // offline, [load] would otherwise hand it out again at the next search. Only the server
  // answering a call for that plant again opens it.

  String _refusalKey(String plant) => 'refused:${userId()}:$plant';

  /// True when the server's last word to the signed-in user about [plant] was `forbidden`.
  Future<bool> refused(String plant) async => (await store.value(_refusalKey(plant))) == '1';

  /// Numbers the turns of asking the server, in the order they were sent.
  int _turn = 0;

  /// The turn whose answer was the last `forbidden`, by refusal key. In memory: after a
  /// restart no earlier request is still out.
  final _refusedInTurn = <String, int>{};

  /// Runs a call to the server about [plant] and keeps what it says about the user's right to
  /// it. Calls sent together share a [turn]. An answer only lifts a refusal that came from an
  /// earlier turn: a slow 200 for a request sent before the one that was refused, or the other
  /// call of the same turn, says nothing about the right as it is now.
  Future<T> _asking<T>(String plant, Future<T> Function() ask, {int? turn}) async {
    // The user who asks: the answer is theirs even if someone else is signed in when it comes.
    final key = _refusalKey(plant);
    final mine = turn ?? ++_turn;
    try {
      final answer = await ask();
      if ((_refusedInTurn[key] ?? 0) < mine && (await store.value(key)) == '1') await store.setValue(key, '');
      return answer;
    } on ApiException catch (e) {
      if (e.code == 'forbidden') {
        if ((_refusedInTurn[key] ?? 0) < mine) _refusedInTurn[key] = mine;
        await store.setValue(key, '1');
      }
      rethrow;
    }
  }

  /// [call] as a value: its result or its error, never an unhandled failure.
  static Future<({T Function() value, Object? error, StackTrace? stack})> _settled<T>(Future<T> call) => call.then(
    (v) => (value: () => v, error: null, stack: null),
    onError: (Object e, StackTrace s) => (value: () => Error.throwWithStackTrace(e, s), error: e, stack: s),
  );

  // A read of the report and a push can be out at the same time, and both end by replacing the
  // device's copy of the report. The read may show the file as it was before the server wrote a
  // row the push has since seen acknowledged; that row has left the queue by then, so saving
  // the read as it is would take it off the screen and the asset would look uncounted. So rows
  // acknowledged while a read is out are remembered and put back into what that read saves,
  // and the changes to one copy run one after the other.

  /// Reads of a report still out, by snapshot key.
  final _reportReads = <String, int>{};

  /// Rows acknowledged while a read of that report was out.
  final _ackedDuringRead = <String, List<CountRow>>{};

  /// Delete marks the server confirmed while a read of that report was out: the read may show
  /// the file as it was before the mark.
  final _markedDuringRead = <String, List<({String transactionId, String at, String device})>>{};

  /// The last change queued for each snapshot.
  final _snapshotTail = <String, Future<void>>{};

  Future<T> _duringReportRead<T>(String key, Future<T> Function() read) async {
    _reportReads[key] = (_reportReads[key] ?? 0) + 1;
    try {
      return await read();
    } finally {
      final left = _reportReads[key]! - 1;
      if (left > 0) {
        _reportReads[key] = left;
      } else {
        _reportReads.remove(key);
        _ackedDuringRead.remove(key);
        _markedDuringRead.remove(key);
      }
    }
  }

  /// Runs [change] after every change to the snapshot [key] queued before it.
  Future<T> _exclusive<T>(String key, Future<T> Function() change) {
    final run = (_snapshotTail[key] ?? Future<void>.value()).then((_) => change());
    // A failed change must not stall the ones behind it; its caller still gets the error.
    final tail = run.then<void>((_) {}, onError: (Object _) {});
    _snapshotTail[key] = tail;
    unawaited(
      tail.whenComplete(() {
        if (identical(_snapshotTail[key], tail)) _snapshotTail.remove(key);
      }),
    );
    return run;
  }

  /// Keeps what a read of the report returned, with the rows acknowledged and the delete marks
  /// confirmed during the read that it does not show yet.
  Future<void> _saveReport(String key, Map<String, dynamic> records, DateTime at) {
    return _exclusive(key, () async {
      final acked = _ackedDuringRead[key] ?? const <CountRow>[];
      final marked = _markedDuringRead[key] ?? const <({String transactionId, String at, String device})>[];
      if (acked.isEmpty && marked.isEmpty) return store.saveSnapshot(key, records, at);
      final layout = reportLayoutOfBody(records);
      var values = <Object?>[...?(records['values'] as List?)];
      final inFile = {
        for (final line in values)
          if (line is List && line.length > layout.transactionId) cellText(line[layout.transactionId]),
      };
      final missing = [
        for (final r in acked)
          if (!inFile.contains(r.transactionId)) reportSheetRow(r, layout),
      ];
      if (missing.isNotEmpty) {
        if (values.isEmpty) values.add(reportHeaderRow(layout));
        values.addAll(missing);
      }
      for (final mark in marked) {
        values =
            reportValuesWithDeleteMark(
              values,
              transactionId: mark.transactionId,
              deletedAt: mark.at,
              deletedDevice: mark.device,
            ) ??
            values;
      }
      await store.saveSnapshot(key, {...records, 'values': values}, at);
    });
  }

  /// The copy on the device, or null when this plant and period were never read here, or the
  /// server has refused the plant to the signed-in user (see [refused]).
  Future<PlantData?> load(String plant, Period period) async {
    if (await refused(plant)) return null;
    final data = await store.snapshot(_key('data', plant, period));
    if (data == null) return null;
    final records = await store.snapshot(_key('records', plant, period));
    final queued = await store.queued(plant: plant, period: period.code);
    final waiting = [
      for (final q in queued)
        if (q.error == null) q.row,
    ];
    return PlantData(
      book: InventoryBook(
        bookRows: parseBookRows(data.body),
        fileRows: records == null ? const [] : parseCountRows(records.body),
        pendingRows: waiting,
      ),
      dataFetchedAt: data.fetchedAt,
      recordsFetchedAt: records?.fetchedAt,
      pending: {for (final r in waiting) r.transactionId},
      failed: [
        for (final q in queued)
          if (q.error != null) q,
      ],
    );
  }

  // ---- Queue ----

  Future<void> enqueue(String plant, Period period, CountRow row) async {
    await store.enqueue(QueuedRow(userId: userId(), plant: plant, period: period.code, row: row));
    if (_pushing != null) _queuedDuringPush = true;
    _changes.add(null);
  }

  /// Rows of the signed-in user still to send.
  Future<int> pendingCount() async => (await store.queued(userId: userId())).where((q) => q.error == null).length;

  /// Rows of other users that only they can send (sign-out warning).
  Future<int> pendingOfOthers() async {
    final me = userId();
    return (await store.queued()).where((q) => q.error == null && q.userId != me).length;
  }

  /// Sends the signed-in user's waiting rows, oldest first, in batches. One round at a time: a
  /// call during a round shares it, and a row queued while the round runs goes in a round right
  /// after it, so the caller that queued it gets its result from the same future. Never throws
  /// for network or server errors; see [PushOutcome.error].
  Future<PushOutcome> push() => _pushing ??= _rounds().whenComplete(() => _pushing = null);

  Future<PushOutcome> _rounds() async {
    _queuedDuringPush = false;
    var outcome = await _push();
    // Stop on an error: what is left waits for the next call, like any row that did not go.
    while (_queuedDuringPush && outcome.error == null) {
      _queuedDuringPush = false;
      final next = await _push();
      outcome = PushOutcome(
        delivered: {...outcome.delivered, ...next.delivered},
        remaining: next.remaining,
        error: next.error,
        rejected: [...outcome.rejected, ...next.rejected],
      );
    }
    return outcome;
  }

  Future<PushOutcome> _push() async {
    final user = userId();
    final delivered = <String>{};
    final rejected = <String>[];
    Object? error;
    final waiting = [
      for (final q in await store.queued(userId: user))
        if (q.error == null) q,
    ];
    // Batches never mix plants or periods, and keep creation order within each.
    final groups = <String, List<QueuedRow>>{};
    for (final q in waiting) {
      (groups['${q.plant}:${q.period}'] ??= []).add(q);
    }
    outer:
    // A plain loop variable: the compiler does not accept `continue outer` on a loop that
    // destructures its entry.
    for (final entry in groups.entries) {
      final file = entry.key;
      final group = entry.value;
      final plant = group.first.plant;
      final period = _period(group.first.period);
      // Microsoft or the server asked to wait (Retry-After). Sending before that only
      // lengthens the wait; the rows stay queued and the same error is reported.
      final held = _heldBy(file);
      if (held != null) {
        error ??= held;
        continue;
      }
      for (var i = 0; i < group.length; i += InventoryApi.maxBatch) {
        // The server writes the signed-in user into column S, whoever made the row. If the
        // session changed hands while a batch was out, the rest of these rows are not this
        // session's to send: they wait for their own user.
        if (userId() != user) break outer;
        final batch = group.sublist(i, min(i + InventoryApi.maxBatch, group.length));
        try {
          delivered.addAll(await _send(plant, period, batch, user));
        } on ApiException catch (e) {
          if (_permanentRejections.contains(e.code)) {
            // Find the rows at fault by sending one at a time; the others still go.
            final split = await _isolate(plant, period, batch, user);
            delivered.addAll(split.delivered);
            rejected.addAll(split.rejected);
            if (split.error != null) {
              error = split.error;
              if (split.error case final ApiException failed) _hold(file, failed);
              break outer;
            }
            continue;
          }
          error = e;
          _hold(file, e);
          // The plant is no longer in the user's company: its rows wait for the permission to
          // come back, and the rows of the other plants still go.
          if (e.code == 'forbidden') continue outer;
          break outer;
        } on NetworkException catch (e) {
          error = e;
          break outer;
        }
      }
    }
    if (delivered.isNotEmpty || rejected.isNotEmpty) _changes.add(null);
    if (error case ApiException(endsSession: true)) throw error;
    return PushOutcome(delivered: delivered, remaining: await pendingCount(), error: error, rejected: rejected);
  }

  Future<Set<String>> _send(String plant, Period period, List<QueuedRow> batch, String user) async {
    // As [user] all the way down: the API client sends, and sends again after renewing its
    // token, only while that user is the one signed in.
    final result = await _asking(plant, () => api.write(plant, period, [for (final q in batch) q.row], asUser: user));
    final done = result.statuses.keys.toSet();
    // Copy first, then remove: a crash in between leaves the row twice, which reading dedupes.
    await _keepInCopy(plant, period, [
      for (final q in batch)
        if (done.contains(q.transactionId)) q.row,
    ]);
    await store.remove(done);
    return done;
  }

  /// Adds rows the server has written to the device's copy of the report, so they stay on screen
  /// as synced until the next read of the report replaces the copy with the file itself.
  Future<void> _keepInCopy(String plant, Period period, List<CountRow> rows) async {
    if (rows.isEmpty) return;
    final key = _key('records', plant, period);
    await _exclusive(key, () async {
      // A read of this report is out and may predate these rows: see [_saveReport].
      if (_reportReads.containsKey(key)) (_ackedDuringRead[key] ??= []).addAll(rows);
      final copy = await store.snapshot(key);
      final values = [...?(copy?.body['values'] as List?)];
      // The copy may still be in the layout of an older server: the rows join it as it is.
      final layout =
          (values.isNotEmpty && values.first is List ? reportLayoutOf((values.first as List).cast<Object?>()) : null) ??
          ReportLayout.v2;
      if (values.isEmpty) values.add(reportHeaderRow(layout));
      values.addAll([for (final r in rows) reportSheetRow(r, layout)]);
      // The read time stays: the copy is no fresher than the last read.
      await store.saveSnapshot(key, {...?copy?.body, 'values': values}, copy?.fetchedAt ?? _now());
    });
  }

  // ---- Delete marks ----

  /// Marks a row of the report as deleted (KK05, CR 2026-12-15): asks the server, which writes
  /// the mark into the file, and only then marks the row in the device's copy, so it reads as
  /// deleted at once. An online action: nothing is queued, and a failure (thrown as it came)
  /// leaves the copy as it was. [device] is "{model} #{device id}" of this device.
  Future<void> markDeleted(String plant, Period period, String transactionId, {required String device}) async {
    final user = userId();
    await _asking(plant, () => api.markDeleted(plant, period, transactionId, device: device, asUser: user));
    await _markInCopy(plant, period, (transactionId: transactionId, at: _stamp(_now()), device: device));
    _changes.add(null);
  }

  /// The third writer of the report copy, next to [_saveReport] and [_keepInCopy], and under
  /// the same rules: in line behind the other changes to that copy, and remembered for a read
  /// of the report that is out and may predate the mark.
  Future<void> _markInCopy(String plant, Period period, ({String transactionId, String at, String device}) mark) async {
    final key = _key('records', plant, period);
    await _exclusive(key, () async {
      if (_reportReads.containsKey(key)) (_markedDuringRead[key] ??= []).add(mark);
      final copy = await store.snapshot(key);
      if (copy == null) return;
      final values = reportValuesWithDeleteMark(
        [...?(copy.body['values'] as List?)],
        transactionId: mark.transactionId,
        deletedAt: mark.at,
        deletedDevice: mark.device,
      );
      // Not in the copy: the next read of the report brings the row with its mark.
      if (values == null) return;
      await store.saveSnapshot(key, {...copy.body, 'values': values}, copy.fetchedAt);
    });
  }

  /// dd/MM/yyyy HH:mm:ss, as the report writes times.
  static String _stamp(DateTime t) {
    String two(int n) => n.toString().padLeft(2, '0');
    return '${two(t.day)}/${two(t.month)}/${t.year} ${two(t.hour)}:${two(t.minute)}:${two(t.second)}';
  }

  Future<({Set<String> delivered, List<String> rejected, Object? error})> _isolate(
    String plant,
    Period period,
    List<QueuedRow> batch,
    String user,
  ) async {
    final delivered = <String>{};
    final rejected = <String>[];
    for (final q in batch) {
      if (userId() != user) break;
      try {
        delivered.addAll(await _send(plant, period, [q], user));
      } catch (e) {
        if (e is ApiException && _permanentRejections.contains(e.code)) {
          await store.markFailed([q.transactionId], e.code);
          rejected.add(q.transactionId);
          continue;
        }
        if (!_stopsPushing(e)) rethrow;
        return (delivered: delivered, rejected: rejected, error: e);
      }
    }
    return (delivered: delivered, rejected: rejected, error: null);
  }

  static Period _period(String code) => Period(int.parse(code.substring(0, 2)), 2000 + int.parse(code.substring(2)));

  void close() => _changes.close();
}

extension on PlantData {
  PlantData withCreated(bool created) => PlantData(
    book: book,
    dataFetchedAt: dataFetchedAt,
    recordsFetchedAt: recordsFetchedAt,
    pending: pending,
    failed: failed,
    dataCreated: created,
  );
}
