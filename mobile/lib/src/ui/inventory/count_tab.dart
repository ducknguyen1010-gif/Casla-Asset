import 'dart:async';

import 'package:flutter/material.dart';

import '../../inventory/calc.dart';
import '../../inventory/controller.dart';
import '../../inventory/entry.dart';
import '../../inventory/models.dart';
import '../../inventory/qr.dart';
import 'entry_fields.dart';
import 'kit.dart';

export '../../inventory/entry.dart' show maxAssetCode, maxCountedQuantity, maxDepartmentCode, oneLine, safeText;

/// The asset on the Kiểm kê tab: from the document's DataKK row; for an asset outside the
/// document, from the label, from its DataKK row under another document, or from the rows
/// already counted for it.
class ScannedAsset {
  const ScannedAsset({
    required this.code,
    this.book,
    this.qr,
    this.reference,
    this.knownName = '',
    this.knownUnit = '',
  });

  final String code;
  final BookRow? book;
  final AssetQr? qr;

  /// For an asset outside the document: its DataKK row under another document, when the data
  /// file has one. Name and unit are taken from it (CR 2026-12-15, 2.5).
  final BookRow? reference;

  /// Name and unit of an asset outside the document that neither the data file nor a label
  /// gives: what its inventory rows say (loaded from TS đã KK).
  final String knownName;
  final String knownUnit;

  bool get inDocument => book != null;

  String get name {
    final fromFile = book?.assetName ?? reference?.assetName;
    if (fromFile != null) return fromFile;
    final fromLabel = qr?.assetName ?? '';
    return fromLabel.isNotEmpty ? fromLabel : knownName;
  }

  String get unit => book?.unit ?? reference?.unit ?? knownUnit;
  num get bookQuantity => book?.bookQuantity ?? 0;

  /// The department on the book: DataKK for the document, the label for an asset outside it.
  Department get bookDepartment => book?.department ?? Department(qr?.departmentCode ?? '', qr?.departmentName ?? '');
}

/// The queue on the device refused the row. Not in the FS.
const storeFailedMessage = 'Không lưu được dòng kiểm kê vào máy. Vui lòng thử lại.';

/// The result on KK01 changed under an open form. Not in the FS, which has no such case.
const staleFormMessage =
    'Dữ liệu kiểm kê trên máy vừa thay đổi. Vui lòng quay lại, mở lại chứng từ và quét lại tài sản.';

/// Shown over a form filled in again from a draft. Not in the FS, which has no forced close.
String restoredDraftMessage(String assetCode) =>
    'Đã khôi phục nội dung đang nhập dở của $assetCode. Vui lòng kiểm tra lại rồi bấm Xác nhận.';

/// State and rules of the Kiểm kê tab (FS "KK - FS màn hình", CR 2026-12-15 section 2.5).
class CountForm extends ChangeNotifier {
  CountForm({required this.inventory, required this.document, required this.auditDepartment});

  final InventoryController inventory;
  final String document;

  /// "BP kiểm kê": the filtered department, or the only one; null with "Tất cả" on a document
  /// with several departments (FS KK field 2).
  Department? Function() auditDepartment;

  ScannedAsset? asset;

  /// The label text [asset] was loaded from; null for an asset picked from a list.
  String? _raw;

  /// Xác nhận has put what the form holds into the queue. It is saved: not a draft any more.
  bool _stored = false;

  /// [InventoryController.view] when [asset] was loaded: the book row is that view's.
  int? _loadedView;

  /// SL kiểm kê as typed; empty means not entered.
  final quantity = TextEditingController();
  final note = TextEditingController();
  String? status;
  Department? department;
  bool checked = false;
  bool checking = false;
  bool saving = false;

  /// The row Xác nhận is saving: already in the queue, so already in [tally], while the banners
  /// about earlier scans of the asset must not count it.
  String? savingId;

  /// KK-MSG17: the label's department code when it differs from the book.
  String? labelDepartment;

  /// Scrolls the form. The banners are its first lines: a form scrolled down to the fields
  /// would get the notice of Xác nhận, or the warnings of the asset just scanned, above what
  /// is on screen, where nobody sees them.
  final ScrollController scroll = ScrollController();

  void _toTop() {
    if (scroll.hasClients) scroll.jumpTo(0);
  }

  /// KK-MSG05 or KK-MSG10…12 after the last Xác nhận; hidden by the next scan.
  ({BannerKind kind, String text})? result;

  /// The row behind a warning [result], and the success text to show once it reaches the file.
  String? _waitingId;
  String _deliveredText = '';

  /// [result], except that a warning about a row the queue has since delivered turns into success.
  ({BannerKind kind, String text})? get banner {
    final id = _waitingId;
    final data = inventory.data;
    if (result == null || id == null || data == null) return result;
    final stillThere = data.pending.contains(id) || data.failed.any((q) => q.transactionId == id);
    return stillThere ? result : (kind: BannerKind.success, text: _deliveredText);
  }

  DocumentView? get view => inventory.data?.book.document(document);

  AssetStatus? get _status {
    final code = status;
    return code == null ? null : statusOf(inventory, code);
  }

  /// All inventory rows of the asset in this document, synced and pending.
  AssetTally? get tally {
    final asset = this.asset;
    final view = this.view;
    if (asset == null) return null;
    return view?.asset(asset.code) ??
        AssetTally(assetCode: asset.code, book: asset.book, rows: const [], reference: asset.reference);
  }

  /// "Đã quét": what the rows that count add up to.
  int get _scanned => tally?.total ?? 0;

  /// What is in the form, for [restore]; null when no asset is loaded.
  Map<String, Object?>? draft() {
    final asset = this.asset;
    if (asset == null || _stored) return null;
    return {
      'code': asset.code,
      'raw': _raw,
      // The row Xác nhận is storing right now, if any: see [InventoryController.takeDraft].
      'saving': savingId,
      'quantity': quantity.text,
      'note': note.text,
      'status': status,
      'department_code': department?.code,
      'department_name': department?.name,
    };
  }

  /// Puts a [draft] back: the asset is loaded again from today's data, then what the user had
  /// typed is laid over the defaults. Nothing is saved; the user confirms. False when the
  /// asset cannot be loaded any more.
  bool restore(Map<String, Object?> draft) {
    final code = draft['code'];
    final raw = draft['raw'];
    if (code is! String) return false;
    if (raw is String) {
      if (!loadScan(raw)) return false;
    } else {
      if (!loadAsset(code)) return false;
    }
    if (asset?.code != code) return false;
    final status = draft['status'];
    if (status is String && status.trim().isNotEmpty) this.status = status;
    final departmentCode = draft['department_code'];
    final departmentName = draft['department_name'];
    if (departmentCode is String) {
      department = Department(departmentCode, departmentName is String ? departmentName : '');
    }
    final typedQuantity = draft['quantity'];
    if (typedQuantity is String) quantity.text = typedQuantity;
    final typedNote = draft['note'];
    if (typedNote is String) note.text = typedNote;
    result = (kind: BannerKind.info, text: restoredDraftMessage(code));
    notifyListeners();
    return true;
  }

  /// Drops the asset without saving anything (the X of the asset card, Back, a tab change):
  /// the form is the empty one of KK04.1 again.
  void clear() {
    asset = null;
    _raw = null;
    _stored = false;
    _loadedView = null;
    quantity.clear();
    note.clear();
    status = null;
    department = null;
    checked = false;
    labelDepartment = null;
    notifyListeners();
  }

  /// Text from the camera or the PDA. Returns false for a text that is not an asset label
  /// (KK-MSG01); what is on screen then stays as it is.
  bool loadScan(String raw) {
    final qr = parseAssetQr(raw);
    if (qr == null) return false;
    final book = _bookRow(qr.assetCode);
    _load(
      ScannedAsset(
        code: qr.assetCode,
        book: book,
        qr: book == null ? qr : null,
        reference: book == null ? inventory.data?.book.elsewhere(qr.assetCode, document) : null,
      ),
    );
    _raw = raw;
    // A label without "Mã BP" says nothing about the department: no KK-MSG17.
    labelDepartment = book != null && qr.departmentCode.isNotEmpty && qr.departmentCode != book.department.code
        ? qr.departmentCode
        : null;
    notifyListeners();
    return true;
  }

  /// An asset picked on TS chưa KK (FS CKK field 12) or "Tiếp tục kiểm kê" on TS đã KK, as if
  /// just scanned. An asset outside the document is loaded from the rows counted for it: code,
  /// name and unit. False when the open document knows nothing of the code.
  bool loadAsset(String code) {
    final book = _bookRow(code);
    if (book != null) {
      _load(ScannedAsset(code: code, book: book));
    } else {
      AssetTally? counted;
      for (final a in view?.outside ?? const <AssetTally>[]) {
        if (a.assetCode == code) counted = a;
      }
      if (counted == null) return false;
      _load(
        ScannedAsset(code: code, reference: counted.reference, knownName: counted.assetName, knownUnit: counted.unit),
      );
    }
    _raw = null;
    labelDepartment = null;
    notifyListeners();
    return true;
  }

  BookRow? _bookRow(String code) {
    for (final a in view?.assets ?? const <AssetTally>[]) {
      if (a.assetCode == code) return a.book;
    }
    return null;
  }

  void _load(ScannedAsset next) {
    asset = next;
    _stored = false;
    _loadedView = inventory.view;
    result = null;
    _waitingId = null;
    _toTop();
    checked = false;
    note.clear();
    final book = next.book;
    status = initialCountStatus(book?.statusCode);
    department = book?.department ?? auditDepartment();
    quantity.text = '${_defaultQuantity()}';
  }

  int _defaultQuantity() {
    final asset = this.asset;
    return defaultQuantity(
      status: _status,
      inDocument: asset?.inDocument ?? false,
      bookQuantity: asset?.bookQuantity ?? 0,
      scanned: _scanned,
    );
  }

  /// A status with a default quantity brings it; leaving such a status brings the normal
  /// default back; between two statuses without one, what is typed stays.
  void setStatus(String code) {
    final asset = this.asset;
    final next = quantityOnStatusChange(
      from: _status,
      to: statusOf(inventory, code),
      inDocument: asset?.inDocument ?? false,
      bookQuantity: asset?.bookQuantity ?? 0,
      scanned: _scanned,
    );
    status = code;
    if (next != null) quantity.text = '$next';
    notifyListeners();
  }

  void setDepartment(Department d) {
    department = d;
    notifyListeners();
  }

  void step(int delta) {
    final current = int.tryParse(quantity.text.trim()) ?? 0;
    quantity.text = '${current + delta}';
    notifyListeners();
  }

  /// Check (FS KK field 10). Returns the message to show, if any.
  Future<String?> check() async {
    // KK-MSG06: the only place left that asks for a scan; Xác nhận is locked without an asset.
    if (asset == null) return 'Vui lòng quét QR tài sản.';
    checking = true;
    notifyListeners();
    try {
      await inventory.refresh(recordsOnly: true);
      return null;
    } on Object {
      return readErrorMessage;
    } finally {
      checking = false;
      checked = true;
      notifyListeners();
    }
  }

  /// Checks of Xác nhận, in order (CR 2026-12-15, 2.5). Null when the form can be saved.
  String? validate() {
    final asset = this.asset;
    if (asset == null) return 'Vui lòng quét QR tài sản.';
    // Another search has brought another result since the asset was loaded (another period,
    // or the plant left the list): the book quantity on the form is not that result's.
    if (_loadedView != inventory.view || inventory.plant == null) return staleFormMessage;
    // A name may be shortened to fit its column; a code may not, or two assets would be
    // written under one code.
    final code = assetCodeProblem(asset.code);
    if (code != null) return code;
    final problem = entryProblem(
      assetCode: asset.code,
      quantityText: quantity.text,
      status: _status,
      department: department,
      scanned: _scanned,
    );
    if (problem != null) return problem;
    if (startsWithFormulaSign(note.text)) return noteSignMessage;
    return null;
  }

  /// Xác nhận: validates, queues the row and empties the form at once, so the next asset can be
  /// scanned without waiting for the server (a write takes seconds, and far longer on a weak
  /// network). The row is sent in the background; [result] says how that went unless a later
  /// scan has replaced it. Returns a validation message, or null once the row is saved on the
  /// device.
  Future<String?> confirm() async {
    final error = validate();
    if (error != null) return error;
    final asset = this.asset!;
    saving = true;
    notifyListeners();
    try {
      final row = await inventory.newRow(
        document: document,
        department: department!,
        assetCode: asset.code,
        // Empty when the label of an asset outside the document carries no name and the data
        // file does not know it: the name column of the report then stays empty rather than
        // holding the code.
        assetName: asset.name,
        unit: asset.unit,
        bookQuantity: asset.bookQuantity,
        countedQuantity: int.parse(quantity.text.trim()),
        status: _status!,
        note: composeNote(inDocument: asset.inDocument, typed: note.text),
      );
      savingId = row.transactionId;
      final Future<({bool delivered, bool rejected, Object? error})> sent;
      try {
        sent = await inventory.confirm(row, onStored: () => _stored = true);
      } on FormatException catch (error) {
        return _disposed ? null : error.message;
      } on Object {
        // The device did not take the row (storage full, database closed). Nothing was saved:
        // the form stays as it is, or, if the screen has closed meanwhile, its draft does.
        return _disposed ? null : storeFailedMessage;
      }
      // The screen was closed while the row was being stored. It is in the queue and will be
      // sent; there is no form left to empty and no banner to show.
      if (_disposed) return null;
      trackSavedRow(row, sent);
      return null;
    } finally {
      saving = false;
      savingId = null;
      if (!_disposed) notifyListeners();
    }
  }

  /// Keep sync feedback on the count tab for both scanned and manually entered rows.
  void trackSavedRow(CountRow row, Future<({bool delivered, bool rejected, Object? error})> sent) {
    if (_disposed) return;
    final plant = inventory.plant ?? '';
    final reportFile = reportFileName(plant, inventory.dataPeriod);
    // [banner] turns this into the success text as soon as the row has left the queue.
    _deliveredText = ['Đồng bộ thành công', row.assetCode, if (row.assetName.isNotEmpty) row.assetName].join(' · ');
    _waitingId = row.transactionId;
    result = (kind: BannerKind.info, text: 'Đã lưu trên máy, đang đồng bộ ${row.assetCode}…');
    clear();
    _toTop();
    unawaited(
      sent.then((outcome) {
        // A later scan or Xác nhận owns the banner now; the Chờ đồng bộ counter still tells.
        if (_disposed || outcome.delivered || _waitingId != row.transactionId) return;
        final failure = outcome.error;
        result = outcome.rejected
            // Refused for good: saying it will be sent again would leave the asset uncounted.
            ? (kind: BannerKind.error, text: rejectedRowMessage(row.assetCode))
            : (
                kind: BannerKind.warning,
                text: failure == null
                    ? 'Dòng kiểm kê đang Chờ đồng bộ và sẽ được gửi lại sau.'
                    : syncFailureMessage(failure, reportFile: reportFile),
              );
        notifyListeners();
      }),
    );
  }

  bool _disposed = false;

  @override
  void dispose() {
    _disposed = true;
    scroll.dispose();
    quantity.dispose();
    note.dispose();
    super.dispose();
  }
}

/// KK-MSG02 and NT-MSG01.
const outsideDocumentMessage = 'Tài sản nằm ngoài chứng từ kiểm kê!';

/// KK-MSG03 and KK-MSG04.
const alreadyScannedMessage = 'Tài sản đã được quét trong chứng từ';
const overBookMessage = 'Số lượng KK vượt quá SL sổ sách';

/// The banner about earlier scans of an asset of the document: KK-MSG04 whenever what was
/// scanned has reached the book quantity (a book quantity of 0 with no scan at all included),
/// KK-MSG03 when it was scanned and has not; none otherwise. [savingId] is the row Xác nhận is
/// storing right now, which is not an earlier scan.
KkBanner? earlierScansBanner(AssetTally tally, {String? savingId}) {
  final earlier = [
    for (final r in tally.valid)
      if (r.transactionId != savingId) r,
  ];
  final scanned = earlier.fold<int>(0, (sum, r) => sum + r.countedQuantity);
  if (scanned >= tally.bookQuantity) return const KkBanner(kind: BannerKind.warning, text: overBookMessage);
  if (earlier.isNotEmpty) return const KkBanner(kind: BannerKind.info, text: alreadyScannedMessage);
  return null;
}

/// KK04.1–KK04.4.
class CountTab extends StatelessWidget {
  const CountTab({
    super.key,
    required this.form,
    required this.departments,
    required this.onScanCamera,
    required this.onManualEntry,
    required this.onMessage,
  });

  final CountForm form;

  /// The document's departments for the BP sheet.
  final List<Department> departments;
  final VoidCallback onScanCamera;

  /// "Nhập tay": opens KK04.5.
  final VoidCallback onManualEntry;
  final ValueChanged<String> onMessage;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: form,
      builder: (context, _) {
        final asset = form.asset;
        final tally = form.tally;
        // Xác nhận stays on screen above the tab bar (CR 2026-12-15, 2.5).
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              child: ListView(
                controller: form.scroll,
                padding: const EdgeInsets.fromLTRB(12, 9, 12, 18),
                children: [
                  for (final b in _banners(asset, tally)) ...[b, const SizedBox(height: 8)],
                  _assetCard(asset),
                  const SizedBox(height: 8),
                  ResultCard(
                    inventory: form.inventory,
                    tally: asset == null ? null : tally,
                    unit: asset?.unit ?? '',
                    checked: form.checked,
                    checking: form.checking,
                    onCheck: () async {
                      final message = await form.check();
                      if (message != null) onMessage(message);
                    },
                  ),
                  const SizedBox(height: 13),
                  _formCard(asset),
                ],
              ),
            ),
            ConfirmBar(
              child: ConfirmButton(
                saving: form.saving,
                // Locked while there is no asset to confirm.
                onPressed: asset == null
                    ? null
                    : () async {
                        FocusScope.of(context).unfocus();
                        final message = await form.confirm();
                        if (message != null) onMessage(message);
                      },
              ),
            ),
          ],
        );
      },
    );
  }

  List<Widget> _banners(ScannedAsset? asset, AssetTally? tally) {
    final out = <Widget>[];
    final result = form.banner;
    if (result != null) out.add(KkBanner(kind: result.kind, text: result.text));
    if (asset == null || tally == null) return out;
    if (!asset.inDocument) {
      out.add(const KkBanner(kind: BannerKind.warning, text: outsideDocumentMessage));
      final others = form.inventory.data?.book.otherDocumentsWith(asset.code, form.document) ?? const [];
      if (others.isNotEmpty) {
        out.add(KkBanner(kind: BannerKind.outside, text: 'Tồn tại ở Chứng từ ${others.join(', ')}'));
      }
    } else {
      final earlier = earlierScansBanner(tally, savingId: form.savingId);
      if (earlier != null) out.add(earlier);
    }
    final label = form.labelDepartment;
    if (label != null) {
      final bp = asset.bookDepartment;
      out.add(
        KkBanner(
          kind: BannerKind.warning,
          text:
              'Mã BP trên tem QR ($label) khác BP sổ sách (${bp.code} · ${bp.name}). Vui lòng kiểm tra, in lại tem nếu cần.',
        ),
      );
    }
    return out;
  }

  Widget _assetCard(ScannedAsset? asset) {
    return KkCard(
      icon: Icons.description_outlined,
      title: asset == null
          ? const CardTitle('Tài sản', requiredMark: true)
          : Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text.rich(
                    TextSpan(
                      text: 'Mã tài sản',
                      children: [
                        TextSpan(
                          text: ' *',
                          style: TextStyle(color: Kk.required),
                        ),
                      ],
                    ),
                    style: TextStyle(fontSize: 12, color: Kk.muted1),
                  ),
                  Text(
                    asset.code,
                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, fontFeatures: Kk.tabular),
                  ),
                ],
              ),
            ),
      trailing: TextAction(
        icon: Icons.qr_code_scanner,
        label: 'Quét QR',
        semanticLabel: asset == null ? 'Quét QR tài sản' : 'Quét QR tài sản khác',
        onPressed: onScanCamera,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (asset == null)
            Padding(
              padding: const EdgeInsets.fromLTRB(11, 0, 5, 2),
              child: Row(
                children: [
                  const Expanded(child: Text('Dùng PDA hoặc camera quét QR', style: placeholderStyle)),
                  TextAction(
                    icon: Icons.edit_outlined,
                    label: 'Nhập tay',
                    semanticLabel: 'Nhập tay mã tài sản',
                    onPressed: onManualEntry,
                  ),
                ],
              ),
            )
          else
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 4, 10),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: AssetSummary(
                      inventory: form.inventory,
                      name: asset.name,
                      departmentLine: departmentLineOf(asset.bookDepartment, inDocument: asset.inDocument),
                      bookQuantity: asset.bookQuantity,
                      unit: asset.unit,
                      book: asset.book,
                      trailing: Semantics(
                        button: true,
                        label: 'Bỏ tài sản này, chọn tài sản khác',
                        excludeSemantics: true,
                        child: IconButton(
                          tooltip: 'Bỏ tài sản',
                          visualDensity: VisualDensity.compact,
                          onPressed: form.saving ? null : form.clear,
                          icon: const Icon(Icons.close, size: 20, color: Kk.muted2),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _formCard(ScannedAsset? asset) {
    final book = asset?.book;
    return KkCard(
      icon: Icons.assignment_turned_in_outlined,
      title: const CardTitle('Thông tin kiểm kê'),
      headerRight: 14,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(11, 14, 11, 11),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            QuantityStepper(
              controller: form.quantity,
              unit: asset?.unit ?? '',
              enabled: asset != null,
              onStep: form.step,
            ),
            const SizedBox(height: 14),
            StatusField(
              inventory: form.inventory,
              status: form.status,
              bookStatus: book?.statusCode,
              enabled: asset != null,
              onSelected: form.setStatus,
            ),
            const SizedBox(height: 14),
            DepartmentField(
              inventory: form.inventory,
              document: form.document,
              documentDepartments: departments,
              department: form.department,
              bookDepartmentCode: asset?.bookDepartment.code ?? '',
              enabled: asset != null,
              onSelected: form.setDepartment,
            ),
            const SizedBox(height: 14),
            NoteField(controller: form.note, enabled: asset != null, hint: 'Nhập ghi chú (nếu có)'),
          ],
        ),
      ),
    );
  }
}
