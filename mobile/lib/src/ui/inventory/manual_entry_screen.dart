import 'package:flutter/material.dart';

import '../../inventory/calc.dart';
import '../../inventory/controller.dart';
import '../../inventory/entry.dart';
import '../../inventory/models.dart';
import '../widgets.dart';
import 'count_tab.dart';
import 'entry_fields.dart';
import 'kit.dart';
import 'sync_status.dart';

/// Which of the three cases a typed asset code is (CR 2026-12-15, 2.6.2).
enum ManualCase {
  /// TH1: the open document lists the asset.
  inDocument,

  /// TH2: the data file lists it under another document.
  otherDocument,

  /// TH3: the data file does not know it.
  unknown;

  bool get outside => this != ManualCase.inDocument;
}

const nameSignMessage = 'Tên tài sản không được bắt đầu bằng dấu =, +, - hoặc @.';
const unitSignMessage = 'Đơn vị tính không được bắt đầu bằng dấu =, +, - hoặc @.';

/// KK04.5 "Nhập mã tài sản": an asset whose label cannot be scanned is entered by its code. The
/// result is one inventory row, queued exactly as Xác nhận of the Kiểm kê tab queues it, with
/// the reason in its note. Pops with the tab to show, or null for the empty Kiểm kê tab.
class ManualEntryScreen extends StatefulWidget {
  const ManualEntryScreen({
    super.key,
    required this.inventory,
    required this.document,
    required this.filter,
    required this.onSaved,
  });

  final void Function(CountRow, Future<({bool delivered, bool rejected, Object? error})>) onSaved;

  final InventoryController inventory;
  final String document;

  /// The department filter of the document screen, for "BP kiểm kê" and the tab counts.
  final Department? filter;

  @override
  State<ManualEntryScreen> createState() => _ManualEntryScreenState();
}

class _ManualEntryScreenState extends State<ManualEntryScreen> {
  final _code = TextEditingController();
  final _name = TextEditingController();
  final _unit = TextEditingController();
  final _quantity = TextEditingController();
  final _note = TextEditingController();

  int _reason = defaultManualReason;
  bool _reasonOpen = false;

  /// What [_code] stands for, classified again at every change of it.
  ManualCase? _case;
  BookRow? _found;

  /// [InventoryController.view] when the code was classified: the book row is that view's.
  int? _classifiedView;

  String? _status;
  Department? _department;

  /// Why Xác nhận did not save; shown under SL kiểm kê.
  String? _error;
  bool _saving = false;
  bool _checked = false;
  bool _checking = false;

  InventoryController get _inv => widget.inventory;
  DocumentView? get _view => _inv.data?.book.document(widget.document);

  /// FS KK field 2, as on the Kiểm kê tab.
  Department? get _auditDepartment {
    final departments = _view?.departments ?? const <Department>[];
    if (departments.length == 1) return departments.single;
    return widget.filter;
  }

  @override
  void dispose() {
    _code.dispose();
    _name.dispose();
    _unit.dispose();
    _quantity.dispose();
    _note.dispose();
    super.dispose();
  }

  /// The code as it is written: the data file's own spelling when it knows the asset.
  String get _assetCode => _found?.assetCode ?? _code.text.trim();

  AssetTally? get _tally {
    final found = _found;
    if (_case != ManualCase.inDocument || found == null) return null;
    return _view?.asset(found.assetCode) ?? AssetTally(assetCode: found.assetCode, book: found, rows: const []);
  }

  int get _scanned => _tally?.total ?? 0;

  AssetStatus? get _statusValue {
    final code = _status;
    return code == null ? null : statusOf(_inv, code);
  }

  String get _unitText => switch (_case) {
    null => '',
    ManualCase.unknown => _unit.text.trim().isEmpty ? 'ĐVT' : _unit.text.trim(),
    _ => _found?.unit ?? '',
  };

  /// Reclassify the code and restore the inventory defaults.
  void _onCodeChanged(String _) {
    final typed = _code.text.trim();
    final found = typed.isEmpty ? null : _inv.data?.book.findTyped(typed, widget.document);
    setState(() {
      _found = found;
      _case = typed.isEmpty
          ? null
          : found == null
          ? ManualCase.unknown
          : found.document == widget.document
          ? ManualCase.inDocument
          : ManualCase.otherDocument;
      _classifiedView = _inv.view;
      _error = null;
      _checked = false;
      if (_case == null) {
        _status = null;
        _department = null;
        _quantity.clear();
      } else {
        final inDocument = _case == ManualCase.inDocument;
        _status = initialCountStatus(inDocument ? found!.statusCode : null);
        _department = inDocument ? found!.department : _auditDepartment;
        _quantity.text =
            '${defaultQuantity(status: _statusValue, inDocument: inDocument, bookQuantity: inDocument ? found!.bookQuantity : 0, scanned: _scanned)}';
      }
    });
  }

  void _setStatus(String code) {
    final inDocument = _case == ManualCase.inDocument;
    final next = quantityOnStatusChange(
      from: _statusValue,
      to: statusOf(_inv, code),
      inDocument: inDocument,
      bookQuantity: inDocument ? _found!.bookQuantity : 0,
      scanned: _scanned,
    );
    setState(() {
      _status = code;
      if (next != null) _quantity.text = '$next';
      _error = null;
    });
  }

  void _step(int delta) {
    final current = int.tryParse(_quantity.text.trim()) ?? 0;
    setState(() {
      _quantity.text = '${current + delta}';
      _error = null;
    });
  }

  /// Xác nhận is locked while the code is empty, a TH3 asset has no name, or SL is empty.
  bool get _canConfirm =>
      _case != null &&
      _quantity.text.trim().isNotEmpty &&
      (_case != ManualCase.unknown || _name.text.trim().isNotEmpty);

  String? _validate() {
    final kind = _case!;
    // Another search has brought another result since the code was classified.
    if (_classifiedView != _inv.view || _inv.plant == null || _inv.data == null) return staleFormMessage;
    final code = assetCodeProblem(_assetCode);
    if (code != null) return code;
    if (kind == ManualCase.unknown) {
      if (startsWithFormulaSign(_name.text)) return nameSignMessage;
      if (startsWithFormulaSign(_unit.text)) return unitSignMessage;
    }
    final problem = entryProblem(
      assetCode: _assetCode,
      quantityText: _quantity.text,
      status: _statusValue,
      department: _department,
      scanned: _scanned,
      // TH2, TH3: any whole number under any status.
      checkTotals: kind == ManualCase.inDocument,
    );
    if (problem != null) return problem;
    if (startsWithFormulaSign(_note.text)) return noteSignMessage;
    return null;
  }

  Future<void> _confirm() async {
    if (_saving || !_canConfirm) return;
    FocusScope.of(context).unfocus();
    final problem = _validate();
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    final kind = _case!;
    final found = _found;
    final quantity = int.parse(_quantity.text.trim());
    final unit = kind == ManualCase.unknown ? _unit.text.trim() : found!.unit;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final row = await _inv.newRow(
        document: widget.document,
        department: _department!,
        assetCode: _assetCode,
        assetName: kind == ManualCase.unknown ? _name.text.trim() : found!.assetName,
        unit: unit,
        // The book quantity of another document is not this document's.
        bookQuantity: kind == ManualCase.inDocument ? found!.bookQuantity : 0,
        countedQuantity: quantity,
        status: _statusValue!,
        note: composeNote(manualReason: manualReasons[_reason], inDocument: !kind.outside, typed: _note.text),
      );
      final Future<({bool delivered, bool rejected, Object? error})> sent;
      try {
        // As on the Kiểm kê tab: the row is queued and sent in the background, never awaited.
        sent = await _inv.confirm(row);
      } on FormatException catch (error) {
        if (mounted) setState(() => _error = error.message);
        return;
      } on Object {
        if (mounted) setState(() => _error = storeFailedMessage);
        return;
      }
      if (!mounted) return;
      widget.onSaved(row, sent);
      if (ModalRoute.of(context)?.isCurrent == true) _leave(DocTab.count);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _check() async {
    setState(() => _checking = true);
    String? message;
    try {
      await _inv.refresh(recordsOnly: true);
    } on Object {
      message = readErrorMessage;
    }
    if (!mounted) return;
    setState(() {
      _checking = false;
      _checked = true;
    });
    if (message != null) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(message)));
    }
  }

  void _leave([DocTab? tab]) => Navigator.of(context).pop(tab);

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _inv,
      builder: (context, _) {
        final view = _view;
        final audit = _auditDepartment;
        final progress = view?.progress(widget.filter);
        return Scaffold(
          body: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              AppHeader(
                inventory: true,
                title: 'Nhập mã tài sản',
                subtitle: [
                  widget.document,
                  if (audit != null) audit.name.isEmpty ? audit.code : audit.name,
                ].join(' · '),
                onBack: _leave,
                backLabel: 'Quay lại, không lưu',
                actions: [SyncStatusButton(inventory: _inv)],
              ),
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(12, 9, 12, 18),
                  children: [
                    for (final b in _banners()) ...[b, const SizedBox(height: 8)],
                    _assetCard(),
                    if (_case == ManualCase.inDocument) ...[
                      const SizedBox(height: 8),
                      ResultCard(
                        inventory: _inv,
                        tally: _tally,
                        unit: _found?.unit ?? '',
                        checked: _checked,
                        checking: _checking,
                        onCheck: _check,
                      ),
                    ],
                    const SizedBox(height: 13),
                    _formCard(view),
                  ],
                ),
              ),
              ConfirmBar(
                child: ConfirmButton(saving: _saving, onPressed: _canConfirm ? _confirm : null),
              ),
            ],
          ),
          bottomNavigationBar: DocTabBar(
            current: DocTab.count,
            onSelect: _leave,
            notCounted: progress?.remaining ?? 0,
            counted: view?.countedOf(widget.filter).length ?? 0,
          ),
        );
      },
    );
  }

  List<Widget> _banners() {
    final out = <Widget>[];
    switch (_case) {
      case ManualCase.otherDocument:
        out.add(const KkBanner(kind: BannerKind.warning, text: outsideDocumentMessage));
      case ManualCase.inDocument:
        final tally = _tally;
        final earlier = tally == null ? null : earlierScansBanner(tally);
        if (earlier != null) out.add(earlier);
      case ManualCase.unknown || null:
        break;
    }
    return out;
  }

  Widget _assetCard() {
    final kind = _case;
    final found = _found;
    final locked = _saving;
    return KkCard(
      icon: Icons.description_outlined,
      title: const CardTitle('Tài sản', requiredMark: true),
      headerRight: 14,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(11, 14, 11, 11),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InlineDropdown<int>(
              label: 'Lý do không quét được',
              value: _reason,
              open: _reasonOpen,
              enabled: !locked,
              onToggle: () => setState(() => _reasonOpen = !_reasonOpen),
              onSelected: (i) => setState(() {
                _reason = i;
                _reasonOpen = false;
              }),
              display: Text(manualReasons[_reason], style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
              options: [
                for (final (i, reason) in manualReasons.indexed) MenuOption(i, Text(reason), semanticLabel: reason),
              ],
            ),
            const SizedBox(height: 14),
            FieldBox(
              label: 'Mã tài sản',
              padding: const EdgeInsets.only(left: 14, right: 4),
              child: Row(
                children: [
                  Expanded(
                    child: Semantics(
                      label: 'Mã tài sản',
                      child: TextField(
                        key: const ValueKey('manual-code'),
                        controller: _code,
                        enabled: !locked,
                        onChanged: _onCodeChanged,
                        autocorrect: false,
                        enableSuggestions: false,
                        textInputAction: TextInputAction.done,
                        style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, fontFeatures: Kk.tabular),
                        decoration: _plain('VD: 20000146-0'),
                      ),
                    ),
                  ),
                  if (found != null)
                    Semantics(
                      label: 'Có trong file Data',
                      child: Container(
                        width: 22,
                        height: 22,
                        decoration: const BoxDecoration(color: Kk.green, shape: BoxShape.circle),
                        child: const Icon(Icons.check, size: 15, color: Colors.white),
                      ),
                    ),
                  if (_code.text.isNotEmpty)
                    IconButton(
                      tooltip: 'Xoá mã',
                      onPressed: locked
                          ? null
                          : () {
                              _code.clear();
                              _onCodeChanged('');
                            },
                      icon: const Icon(Icons.close, size: 20, color: Kk.muted2),
                    )
                  else
                    const SizedBox(width: 10),
                ],
              ),
            ),
            if (found != null && kind != null) ...[
              const SizedBox(height: 14),
              AssetSummary(
                inventory: _inv,
                name: found.assetName,
                departmentLine: departmentLineOf(found.department, inDocument: kind == ManualCase.inDocument),
                bookQuantity: found.bookQuantity,
                unit: found.unit,
                book: kind == ManualCase.inDocument ? found : null,
                showBook: kind == ManualCase.inDocument,
              ),
            ],
            if (kind == ManualCase.unknown) ...[
              const SizedBox(height: 14),
              FieldBox(
                label: 'Tên tài sản',
                child: Semantics(
                  label: 'Tên tài sản',
                  child: TextField(
                    key: const ValueKey('manual-name'),
                    controller: _name,
                    enabled: !locked,
                    maxLength: 300,
                    onChanged: (_) => setState(() => _error = null),
                    style: const TextStyle(fontSize: 16),
                    decoration: _plain('VD: Máy khâu công nghiệp Jack'),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              FieldBox(
                label: 'Đơn vị tính',
                requiredMark: false,
                child: Semantics(
                  label: 'Đơn vị tính',
                  child: TextField(
                    key: const ValueKey('manual-unit'),
                    controller: _unit,
                    enabled: !locked,
                    maxLength: 30,
                    onChanged: (_) => setState(() => _error = null),
                    style: const TextStyle(fontSize: 16),
                    decoration: _plain('VD: Cái'),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  static InputDecoration _plain(String hint) => InputDecoration(
    hintText: hint,
    hintStyle: placeholderStyle,
    border: InputBorder.none,
    enabledBorder: InputBorder.none,
    focusedBorder: InputBorder.none,
    disabledBorder: InputBorder.none,
    filled: false,
    counterText: '',
    isDense: true,
    contentPadding: const EdgeInsets.symmetric(vertical: 8),
  );

  Widget _formCard(DocumentView? view) {
    final kind = _case;
    final found = _found;
    final enabled = kind != null && !_saving;
    final inDocument = kind == ManualCase.inDocument;
    final error = _error;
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
              controller: _quantity,
              unit: _unitText,
              enabled: enabled,
              onStep: _step,
              onChanged: (_) => setState(() => _error = null),
            ),
            if (error != null) FieldError(error),
            const SizedBox(height: 14),
            StatusField(
              inventory: _inv,
              status: _status,
              bookStatus: inDocument ? found?.statusCode : null,
              enabled: enabled,
              onSelected: _setStatus,
            ),
            const SizedBox(height: 14),
            DepartmentField(
              inventory: _inv,
              document: widget.document,
              documentDepartments: view?.departments ?? const [],
              department: _department,
              bookDepartmentCode: inDocument ? (found?.department.code ?? '') : '',
              enabled: enabled,
              onSelected: (d) => setState(() {
                _department = d;
                _error = null;
              }),
            ),
            const SizedBox(height: 14),
            NoteField(controller: _note, enabled: enabled, hint: 'VD: vị trí tìm thấy, tình trạng tem'),
          ],
        ),
      ),
    );
  }
}
