import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../auth/api_client.dart';
import 'api.dart';
import 'entry.dart';
import 'models.dart';
import 'sheet_parser.dart';
import 'sync.dart';

/// What a failed call means to the user: the detail put into the FS messages
/// ("{chi tiết lỗi}"), and whether the device copy is still the best there is.
String errorDetail(Object e) {
  if (e is NetworkException) return 'Không có kết nối mạng';
  if (e is SheetFormatException) return e.userMessage ?? 'File không đúng cấu trúc của biểu mẫu';
  if (e is ApiException) {
    final details = e.details is Map ? e.details as Map : const {};
    return switch (e.code) {
      'onedrive_not_configured' || 'onedrive_not_connected' => 'Máy chủ chưa kết nối OneDrive, liên hệ quản trị viên',
      'onedrive_reconnect_required' => 'Quản trị viên cần kết nối lại OneDrive',
      'onedrive_unavailable' => 'OneDrive không phản hồi',
      'file_locked' => 'File đang bị khoá',
      'file_invalid' => 'File ${details['file'] ?? ''} không đúng cấu trúc (sheet ${details['sheet'] ?? ''})',
      'file_not_found' => 'Không tìm thấy ${details['file'] ?? 'file'} trên OneDrive',
      'plant_not_found' => 'Nhà máy không có trong Master Data',
      'rate_limited' => 'Máy chủ đang bận, thử lại sau ít phút',
      'session_changed' => 'Tài khoản đăng nhập trên máy đã thay đổi',
      'password_change_required' => 'Cần đổi mật khẩu trước',
      'admin_only' || 'forbidden' => 'Tài khoản không được phân quyền nhà máy này',
      _ => e.message.isNotEmpty ? e.message : 'Lỗi máy chủ (${e.status})',
    };
  }
  return 'Lỗi không xác định';
}

/// The CT-MSG04 / CKK-MSG02 / DKK-MSG03 / KK-MSG14 text.
const readErrorMessage = 'Không đọc được dữ liệu kiểm kê. Vui lòng kiểm tra kết nối và thử lại.';

enum MessageKind { error, warning, info, success }

class ScreenMessage {
  const ScreenMessage(this.kind, this.text);

  final MessageKind kind;
  final String text;
}

/// State of the inventory part shared by every inventory screen: master data, the chosen plant,
/// the copy of its data, and the background push of the queue.
class InventoryController extends ChangeNotifier {
  InventoryController({required this.sync, DateTime Function()? now, this.retryEvery = const Duration(seconds: 60)})
    : _now = now ?? DateTime.now;

  final SyncEngine sync;
  final DateTime Function() _now;
  final Duration retryEvery;

  Timer? _timer;
  StreamSubscription<void>? _changes;
  bool _disposed = false;

  MasterData? master;
  bool masterLoading = false;

  /// CT-MSG01 when the plant list could not be read and there is no copy.
  ScreenMessage? masterMessage;

  String? plant;
  PlantData? data;
  bool searching = false;
  bool searched = false;

  /// Shown under the KK01 voucher card (CT-MSG02…06, stale copy notice).
  ScreenMessage? searchMessage;

  /// Rows of the signed-in user still waiting.
  int pending = 0;

  /// The last push stopped on this error; null after a clean round.
  Object? lastPushError;

  /// The device's current month.
  Period get currentPeriod => Period.of(_now());

  /// The periods KK01 offers: the previous, the current and the next month of the device's
  /// clock (CR 2026-12-15, 2.2).
  List<Period> get periodChoices => [
    for (final offset in const [-1, 0, 1]) currentPeriod.shift(offset),
  ];

  /// The period the user chose on KK01, used by the next search: the current month until
  /// another one is chosen, and again once the chosen one is no longer among [periodChoices].
  /// Kept in memory only. The period of what is on screen is [dataPeriod], not this.
  Period get period {
    final chosen = _chosenPeriod;
    return chosen != null && periodChoices.contains(chosen) ? chosen : currentPeriod;
  }

  /// Null while the choice is "the current month, whichever it is".
  Period? _chosenPeriod;

  /// Goes up when the plant or the period chosen on KK01 changes: a search answers for the
  /// choice it was started under, and is dropped when that is no longer the one on screen.
  int _choice = 0;

  /// Choosing another period clears the document list until the next search, as choosing
  /// another plant does; choosing the one already chosen changes nothing.
  void selectPeriod(Period chosen) {
    if (chosen == period || !periodChoices.contains(chosen)) return;
    _view++;
    _choice++;
    _chosenPeriod = chosen == currentPeriod ? null : chosen;
    data = null;
    searched = false;
    searchMessage = null;
    _notify();
  }

  /// The period [data] was read for. It is fixed by the search: a document opened before
  /// midnight on the last day of the month still belongs to that month's files afterwards, so
  /// its rows must not go to the next month's report. The next search takes the new month.
  Period get dataPeriod => data == null ? period : (_dataPeriod ?? period);
  Period? _dataPeriod;

  /// Goes up whenever what [data] stands for changes: another plant, a search that brought
  /// its result (or cleared the list), a plant that left the list. [data] and [_dataPeriod]
  /// only change together with it. A read started earlier (Làm mới, the re-read of the copy
  /// after a sync) carries the number it started under and is dropped when the number has
  /// moved on: it answers for a plant or a month that is no longer the one on screen, and
  /// putting it there would show last month's documents while rows go to this month's file.
  int _view = 0;

  /// The number of what is on screen now (see [_view]). A form remembers it when an asset is
  /// loaded and refuses to save under another one: its book quantity is that view's.
  int get view => _view;

  /// Whether an answer for the view numbered [view] is still for what is on screen.
  bool _stillShows(int view) => view == _view && data != null;

  String get deviceModel => _deviceModel;
  String _deviceModel = 'Điện thoại';

  Future<void> start({required Future<String> Function() deviceName}) async {
    _changes = sync.changes.listen((_) => _refreshPending());
    _deviceModel = await deviceName();
    master = await sync.cachedMaster();
    await _refreshPending();
    _notify();
    unawaited(loadMaster());
    unawaited(pushNow());
    _timer = Timer.periodic(retryEvery, (_) {
      if (pending > 0) {
        unawaited(pushNow());
      } else if (_reportRetry) {
        unawaited(_reportQueue());
      }
    });
  }

  void _notify() {
    if (!_disposed) notifyListeners();
  }

  Future<void> _refreshPending() async {
    pending = await sync.pendingCount();
    _notify();
  }

  bool get canCount => master?.canCount ?? false;
  static const readOnly = 'Tài khoản chỉ được xem, chưa có quyền ghi kiểm kê.';

  Future<void> loadMaster() async {
    masterLoading = true;
    _notify();
    try {
      final fresh = await sync.pullMaster();
      master = fresh;
      masterMessage = fresh.plants.isEmpty
          ? _noPlants
          : fresh.canCount ? null : const ScreenMessage(MessageKind.warning, readOnly);
      // The list holds only the plants of the user's company code. A plant that left it can
      // no longer be searched.
      if (plant != null && fresh.plant(plant!) == null) {
        _view++;
        _choice++;
        plant = null;
        data = null;
        searched = false;
        searchMessage = null;
      }
    } on ApiException catch (e) {
      if (e.endsSession) return;
      if (master == null) masterMessage = _ctMsg01;
    } on NetworkException {
      if (master == null) masterMessage = _ctMsg01;
    } finally {
      masterLoading = false;
      _notify();
    }
  }

  static const _noPlants = ScreenMessage(
    MessageKind.warning,
    'Tài khoản chưa được phân quyền nhà máy nào. Vui lòng liên hệ quản trị viên.',
  );

  static const _ctMsg01 = ScreenMessage(
    MessageKind.error,
    'Không đọc được danh mục Nhà máy. Vui lòng kiểm tra kết nối và thử lại.',
  );

  /// Changing the plant clears the voucher list until the next search (FS CT field 3).
  void selectPlant(String code) {
    if (plant == code) return;
    _view++;
    _choice++;
    plant = code;
    data = null;
    searched = false;
    searchMessage = null;
    _notify();
  }

  /// FS CT field 5: reads the documents of the chosen plant and period (the sync icon of KK01).
  Future<void> search() async {
    final plant = this.plant;
    if (plant == null) {
      searchMessage = const ScreenMessage(MessageKind.error, 'Vui lòng chọn Nhà máy.');
      searched = false;
      _notify();
      return;
    }
    if (searching) return;
    searching = true;
    searchMessage = null;
    _notify();
    final period = this.period;
    final choice = _choice;
    // The plant and the period this search was started for are still the ones chosen.
    bool current() => _choice == choice;
    try {
      final fresh = await sync.pull(plant, period);
      if (!current()) return;
      _view++;
      data = fresh;
      _dataPeriod = period;
      if (fresh.dataCreated) {
        searchMessage = ScreenMessage(
          MessageKind.info,
          'Chưa có dữ liệu kiểm kê Kỳ ${period.label} · Nhà máy $plant. Đã tạo file '
          '${dataFileName(plant, period)}, vui lòng chờ P. Kế toán cập nhật dữ liệu.',
        );
      }
    } on Object catch (e) {
      if (e is ApiException && e.endsSession) return;
      if (!current()) return;
      if (e is ApiException && e.code == 'forbidden') {
        // The server has just said this user may not use the plant. The copy on the device
        // (possibly read by someone else who may) is not shown, and the plant list is read
        // again so the plant leaves it. Rows already queued stay for when the right returns.
        _view++;
        data = null;
        searchMessage = ScreenMessage(MessageKind.error, plantForbiddenMessage(plant));
        unawaited(loadMaster());
        return;
      }
      // The server did not answer this time, but the last time it did, it refused this user
      // the plant. The copy on the device stays closed until the server says otherwise.
      final refused = await sync.refused(plant);
      if (!current()) return;
      if (refused) {
        _view++;
        data = null;
        searchMessage = ScreenMessage(MessageKind.error, plantForbiddenMessage(plant));
        return;
      }
      final cached = await sync.load(plant, period);
      if (!current()) return;
      _view++;
      data = cached;
      _dataPeriod = period;
      if (e is ApiException && (e.code == 'file_not_found' || e.code == 'plant_not_found')) {
        // Creating the data file failed (missing template, unknown plant).
        searchMessage = ScreenMessage(
          MessageKind.error,
          'Không tạo được file ${dataFileName(plant, period)}: ${errorDetail(e)}. Vui lòng thử lại.',
        );
      } else if (cached != null) {
        searchMessage = ScreenMessage(MessageKind.warning, staleNotice(cached, e));
      } else {
        searchMessage = ScreenMessage(MessageKind.error, '$readErrorMessage (${errorDetail(e)})');
      }
    } finally {
      // This search is over whichever plant and period are chosen now; only its result belongs
      // to the choice it was started for.
      searching = false;
      if (current()) searched = true;
      _notify();
    }
  }

  /// Working on the copy from an earlier read (system prompt §9 "Bản sao trên máy").
  String staleNotice(PlantData copy, Object error) {
    final at = copy.dataFetchedAt;
    final when = at == null ? '' : ' lúc ${_time(at)}';
    return 'Dữ liệu chưa được làm mới (${errorDetail(error)}). Đang dùng dữ liệu đọc$when.';
  }

  static String _time(DateTime t) {
    String two(int n) => n.toString().padLeft(2, '0');
    return '${two(t.hour)}:${two(t.minute)} ${two(t.day)}/${two(t.month)}';
  }

  /// Reloads the data and the report of the open plant (Làm mới). Throws on failure; the copy on
  /// the device stays.
  Future<void> refresh({bool recordsOnly = false}) async {
    final plant = this.plant;
    if (plant == null) return;
    final view = _view;
    final period = dataPeriod;
    final fresh = recordsOnly ? await sync.pullRecords(plant, period) : await sync.pull(plant, period, fresh: true);
    if (_stillShows(view)) {
      data = fresh;
      _notify();
    }
  }

  /// Re-reads the copy on the device after the queue changed.
  Future<void> reloadLocal() async {
    final plant = this.plant;
    // Nothing on screen to bring up to date. (Reading the copy here would also put a plant's
    // documents on KK01 without a search.)
    if (plant == null || data == null) return;
    final view = _view;
    final copy = await sync.load(plant, dataPeriod);
    if (copy != null && _stillShows(view)) {
      data = copy;
      _notify();
    }
  }

  /// Keeps the row in the queue and returns as soon as it is on the device, so the next asset
  /// can be scanned. The queue is sent in the background; the returned future tells what became
  /// of this row, and never fails. `rejected` is a row the server refused for good: it stays on
  /// the device but is not sent again.
  ///
  /// [onStored] runs the moment the row is on the device, before anything else is awaited:
  /// from then on what the form holds is saved, and must not be kept as a draft as well.
  Future<Future<({bool delivered, bool rejected, Object? error})>> confirm(
    CountRow row, {
    void Function()? onStored,
  }) async {
    final plant = this.plant!;
    if (!canCount) throw const FormatException(readOnly);
    final problem = recordProblem(row.toRecordJson());
    if (problem != null) throw FormatException('Chưa lưu dòng kiểm kê. $problem');
    final draft = _draftKey(row.document);
    await sync.enqueue(plant, dataPeriod, row);
    onStored?.call();
    // The screen may have closed while the row was being stored and kept a draft of it.
    if (draft != null && ((await sync.store.value(draft)) ?? '').isNotEmpty) await sync.store.setValue(draft, '');
    await reloadLocal();
    return _send(row.transactionId);
  }

  Future<({bool delivered, bool rejected, Object? error})> _send(String transactionId) async {
    try {
      final outcome = await pushNow();
      return (
        delivered: outcome?.delivered.contains(transactionId) ?? false,
        rejected: outcome?.rejected.contains(transactionId) ?? false,
        error: outcome?.error,
      );
    } on Object catch (e) {
      // The row is in the queue; the timer sends it again.
      return (delivered: false, rejected: false, error: e);
    }
  }

  /// Sends what is waiting. Returns null when the session ended meanwhile.
  String? _draftKey(String document) {
    final plant = this.plant;
    return plant == null ? null : 'draft:${sync.userId()}:$plant:${dataPeriod.code}:$document';
  }

  /// Keeps what was typed into the count form of [document] when the screen is closed from
  /// outside (a required update, the session ending), for the same user to pick up again.
  Future<void> saveDraft(String document, Map<String, Object?> draft) async {
    final key = _draftKey(document);
    if (key != null) await sync.store.setValue(key, jsonEncode(draft));
  }

  /// The draft kept for [document], handed out once.
  Future<Map<String, Object?>?> takeDraft(String document) async {
    final key = _draftKey(document);
    if (key == null) return null;
    final text = await sync.store.value(key);
    if (text == null || text.isEmpty) return null;
    await sync.store.setValue(key, '');
    try {
      final draft = jsonDecode(text);
      if (draft is! Map<String, dynamic>) return null;
      // Kept while Xác nhận was storing a row: if that row is on the device, it is the draft.
      final saving = draft['saving'];
      if (saving is String && (await sync.store.queued()).any((q) => q.row.transactionId == saving)) return null;
      return draft;
    } on FormatException {
      return null;
    }
  }

  /// A new inventory row for the open plant and period, as Xác nhận writes it (KK04.x and
  /// KK04.5 alike): the transaction id is made here, once, and the texts are fitted to their
  /// columns. Codes are never cut: the caller has refused the ones that would be.
  Future<CountRow> newRow({
    required String document,
    required Department department,
    required String assetCode,
    required String assetName,
    required String unit,
    required num bookQuantity,
    required int countedQuantity,
    required AssetStatus status,
    required String note,
  }) async {
    final at = _now();
    String two(int n) => n.toString().padLeft(2, '0');
    final deviceId = await sync.deviceId();
    return CountRow(
      transactionId: await sync.newTransactionId(at),
      document: document,
      department: Department(safeText(department.code, maxDepartmentCode), safeText(department.name, 200)),
      assetCode: safeText(assetCode, maxAssetCode),
      assetName: safeText(assetName, 300),
      unit: safeText(unit, 30),
      bookQuantity: bookQuantity,
      countedQuantity: countedQuantity,
      statusCode: status.code,
      statusName: safeText(status.name.isEmpty ? status.code : status.name, 55),
      note: safeText(note, 500),
      performedDate: '${two(at.day)}/${two(at.month)}/${at.year}',
      performedTime: '${two(at.hour)}:${two(at.minute)}:${two(at.second)}',
      device: safeText('$deviceModel #$deviceId', 100),
      synced: false,
    );
  }

  /// Marks [row] as deleted in the report file (KK05, DKK-MSG04…06). Needs the server: nothing
  /// is queued. Returns null once the mark is in the file and the figures on screen leave the
  /// row out; otherwise DKK-MSG06 with the reason, and nothing has changed.
  Future<String?> markDeleted(CountRow row) async {
    if (!canCount) return readOnly;
    final plant = this.plant;
    if (plant == null || data == null) return deleteMarkFailureMessage(null);
    if (!row.canBeMarkedDeleted) return deleteMarkFailureMessage(null);
    try {
      final deviceId = await sync.deviceId();
      await sync.markDeleted(plant, dataPeriod, row.transactionId, device: safeText('$deviceModel #$deviceId', 100));
    } on Object catch (e) {
      return deleteMarkFailureMessage(e);
    }
    await reloadLocal();
    return null;
  }

  Future<PushOutcome?> pushNow() async {
    try {
      final outcome = await sync.push();
      lastPushError = outcome.error;
      pending = outcome.remaining;
      if (!_disposed) unawaited(_reportQueue());
      if (outcome.delivered.isNotEmpty || outcome.rejected.isNotEmpty) await reloadLocal();
      _notify();
      return outcome;
    } on ApiException {
      // session_invalid: the session controller takes the user to sign-in.
      return null;
    }
  }

  String? _lastReport;
  bool _reporting = false;
  bool _reportRetry = false;

  // Keep diagnostics off the confirmation path. A change during a request is
  // picked up on the next tick, including when only rejected rows remain.
  Future<void> _reportQueue() async {
    _reportRetry = true;
    if (_reporting || _disposed) return;
    _reporting = true;
    _reportRetry = false;
    try {
      final user = sync.userId();
      final rows = await sync.store.queued(userId: user);
      if (_disposed || sync.userId() != user || (rows.isEmpty && _lastReport == null)) return;
      final rejected = rows.where((row) => row.error != null);
      final selected = rejected.followedBy(rows.where((row) => row.error == null)).take(InventoryApi.maxBatch);
      final body = {
        'total': rows.length,
        'rejected': rejected.length,
        'items': [
          for (final q in selected)
            {'plant': q.plant, 'period': q.period, 'error': q.error, 'record': q.row.toRecordJson()},
        ],
      };
      final signature = jsonEncode(body);
      if (signature == _lastReport) return;
      await sync.api.reportQueue(body, asUser: user);
      _lastReport = rows.isEmpty ? null : signature;
    } on Exception {
      _reportRetry = true;
    } finally {
      _reporting = false;
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _changes?.cancel();
    super.dispose();
  }
}

/// DKK-MSG05.
const deleteMarkDoneMessage = 'Đã đánh dấu X vào cột Đánh dấu xóa trong file BBKK';

/// DKK-MSG06. [error] is what the call failed with; null when the row cannot be marked at all.
String deleteMarkFailureMessage(Object? error) {
  final detail = switch (error) {
    null => 'Dòng này chưa có trong file BBKK',
    ApiException(code: 'record_not_found') => 'Không tìm thấy dòng kiểm kê trong file BBKK',
    ApiException(code: 'record_changed') => 'Dòng kiểm kê trong file BBKK vừa thay đổi',
    ApiException(code: 'invalid_request') => 'Dữ liệu gửi lên không hợp lệ',
    // A server from before the CR has no such route.
    ApiException(code: 'not_found') => 'Máy chủ chưa hỗ trợ đánh dấu xóa',
    ApiException(code: 'unexpected_answer') => 'Máy chủ trả lời không rõ kết quả',
    _ => errorDetail(error),
  };
  return 'Không đánh dấu xóa được: $detail. Vui lòng thử lại.';
}

/// The plant is not in the user's company code any more. Not in the FS, which has no permissions.
String plantForbiddenMessage(String plant) =>
    'Tài khoản không được phân quyền Nhà máy $plant. Vui lòng liên hệ quản trị viên.';

/// A row the server refused for good (`invalid_request`): it is not in the report and will not
/// be sent again, so the asset has to be taken again. Not in the FS, which has no such case.
String rejectedRowMessage(String assetCode) =>
    'Máy chủ từ chối dòng kiểm kê của $assetCode vì dữ liệu không hợp lệ. '
    'Dòng này chưa được ghi vào biên bản, vui lòng quét và nhập lại.';

/// The same for the rows of one push round, where the assets are not at hand.
String rejectedRowsMessage(int count) =>
    'Máy chủ từ chối $count dòng kiểm kê vì dữ liệu không hợp lệ. '
    'Các dòng này chưa được ghi vào biên bản, vui lòng kiểm kê lại.';

/// What "Đồng bộ ngay" says about one push round. A round can both lose rows for good and be
/// stopped by a temporary error: the refused rows are named first, because nothing else on the
/// screen will ever send them again.
String pushOutcomeMessage(PushOutcome outcome, {required String reportFile}) {
  final error = outcome.error;
  final refused = outcome.rejected.isEmpty ? null : rejectedRowsMessage(outcome.rejected.length);
  if (error == null) return refused ?? 'Đã đồng bộ hết dữ liệu.';
  final failure = syncFailureMessage(error, reportFile: reportFile);
  return refused == null ? failure : '$refused Các dòng còn lại chưa gửi được: $failure';
}

/// KK-MSG10, KK-MSG11, KK-MSG12: the row is kept on the device either way.
String syncFailureMessage(Object error, {required String reportFile}) {
  if (error is NetworkException) {
    return 'Không có kết nối mạng. Dữ liệu đã lưu trên máy và sẽ tự đồng bộ khi có kết nối.';
  }
  if (error is ApiException && error.code == 'file_locked') {
    return 'File $reportFile đang bị khoá hoặc không có quyền ghi. Dữ liệu đã lưu trên máy và sẽ đồng bộ lại sau.';
  }
  return 'Đồng bộ không thành công: ${errorDetail(error)}. Dữ liệu đã lưu trên máy và sẽ đồng bộ lại sau.';
}
