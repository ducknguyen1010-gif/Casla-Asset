import 'dart:async';

import 'package:flutter/material.dart';

import '../../inventory/calc.dart';
import '../../inventory/controller.dart';
import '../../inventory/models.dart';
import '../widgets.dart';
import 'count_tab.dart';
import 'entry_fields.dart';
import 'kit.dart';
import 'manual_entry_screen.dart';
import 'scanner.dart';
import 'sync_status.dart';

export 'scanner.dart' show ScannerLauncher;

/// One inventory document with its three tabs: TS chưa KK (KK02), Kiểm kê (KK04), TS đã KK
/// (KK05). The BP filter is shared by the tabs while the document is open (FS CKK field 4).
class DocumentScreen extends StatefulWidget {
  const DocumentScreen({
    super.key,
    required this.inventory,
    required this.document,
    this.initialDepartment,
    this.scanner,
  });

  final InventoryController inventory;
  final String document;
  final Department? initialDepartment;
  final ScannerLauncher? scanner;

  @override
  State<DocumentScreen> createState() => _DocumentScreenState();
}

class _DocumentScreenState extends State<DocumentScreen> {
  DocTab _tab = DocTab.notCounted;
  Department? _filter;
  late final CountForm _form;
  bool _refreshing = false;
  final _search = {
    for (final tab in [DocTab.notCounted, DocTab.counted]) tab: TextEditingController(),
  };
  final _fields = <DocTab, _SearchField>{};
  _SearchField get _field => _fields[_tab] ?? _SearchField.both;

  final _selected = <DocTab, String>{};

  bool _matches(AssetTally asset) {
    if (_field == _SearchField.both) {
      final query = _search[_tab]!.text.trim().toLowerCase();
      return asset.assetCode.toLowerCase().contains(query) || asset.assetName.toLowerCase().contains(query);
    }
    final key = _selected[_tab];
    return key == null || key.isEmpty || _field.keys(asset).contains(key);
  }

  List<_Choice> _choices(DocumentView view) {
    if (_field == _SearchField.both) return const [];
    final assets = _tab == DocTab.counted
        ? view.countedOf(_filter)
        : view.assetsOf(_filter).where((a) => !a.counted).toList();
    final counts = <String, int>{};
    for (final asset in assets) {
      // An asset can have several scans in the same department or status.
      for (final key in _field.keys(asset).toSet()) {
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    final labels = <String, String>{};
    switch (_field) {
      case _SearchField.both:
        return const [];
      case _SearchField.result:
        for (final result in ResultFilter.values) {
          labels[result.name] = result.label;
        }
      case _SearchField.department:
        final departments = {
          ...?_inv.master?.departmentsOf(_inv.plant ?? ''),
          for (final a in assets) ...a.valid.map((row) => row.department),
        };
        for (final d in departments) {
          labels[d.code] = d.name.isEmpty ? d.code : '${d.name} · ${d.code}';
        }
      case _SearchField.bookStatus:
      case _SearchField.status:
        for (final status in _inv.master?.statuses ?? const <AssetStatus>[]) {
          if (status.code != AssetStatus.outsideDocument) labels[status.code] = status.label;
        }
        for (final a in assets) {
          if (_field == _SearchField.bookStatus) {
            final book = a.book!;
            labels.putIfAbsent(book.statusCode, () => '${book.statusCode} · ${book.statusName}');
          } else {
            for (final row in a.valid) {
              labels.putIfAbsent(row.statusCode, () => '${row.statusCode} · ${row.statusName}');
            }
          }
        }
    }
    final selected = _selected[_tab];
    if (selected != null && selected.isNotEmpty) labels.putIfAbsent(selected, () => selected);
    return [
      _Choice('', _field.all, assets.length),
      for (final entry in labels.entries) _Choice(entry.key, entry.value, counts[entry.key] ?? 0),
    ];
  }

  InventoryController get _inv => widget.inventory;

  @override
  void initState() {
    super.initState();
    // A single-department document also includes scans made under other departments.
    _filter = _view?.departments.length == 1 ? null : widget.initialDepartment;
    _form = CountForm(inventory: _inv, document: widget.document, auditDepartment: _auditDepartment);
    unawaited(_restoreDraft());
  }

  /// A form that was closed from outside while being filled in comes back, unsaved.
  Future<void> _restoreDraft() async {
    final draft = await _inv.takeDraft(widget.document);
    if (draft == null || !mounted || _form.asset != null) return;
    if (_form.restore(draft)) setState(() => _tab = DocTab.count);
  }

  @override
  void dispose() {
    // Back leaves the Kiểm kê tab before it leaves the screen, and empties the form on the way
    // (FS KK field 1). A screen that goes while that tab is open was closed from outside: by a
    // required update or by the session ending. What was typed is kept for the next opening.
    final draft = _tab == DocTab.count ? _form.draft() : null;
    if (draft != null) unawaited(_inv.saveDraft(widget.document, draft));
    for (final controller in _search.values) {
      controller.dispose();
    }
    _form.dispose();
    super.dispose();
  }

  DocumentView? get _view => _inv.data?.book.document(widget.document);

  /// FS KK field 2.
  Department? _auditDepartment() {
    final departments = _view?.departments ?? const [];
    if (departments.length == 1) return departments.single;
    return _filter;
  }

  void _message(String text) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(text),
          // On the Kiểm kê tab the message floats above the Xác nhận bar instead of covering it.
          behavior: _tab == DocTab.count ? SnackBarBehavior.floating : null,
          margin: _tab == DocTab.count ? const EdgeInsets.fromLTRB(12, 0, 12, 76) : null,
        ),
      );
  }

  void _select(DocTab tab) {
    if (tab == DocTab.count) _form.clear();
    setState(() => _tab = tab);
  }

  /// KK04.5 is on top of this screen: a label read by the PDA meanwhile is not for the form
  /// underneath, and is ignored.
  bool _manualOpen = false;

  /// "Nhập tay": the form is dropped unsaved, and KK04.5 opens over the Kiểm kê tab. It comes
  /// back to the empty form (KK04.1), or to the tab picked on its tab bar.
  Future<void> _openManual() async {
    if (_manualOpen) return;
    _form.clear();
    _manualOpen = true;
    final DocTab? tab;
    try {
      tab = await Navigator.of(context).push<DocTab>(
        MaterialPageRoute(
          builder: (_) => ManualEntryScreen(
            inventory: _inv,
            document: widget.document,
            filter: _filter,
            onSaved: _form.trackSavedRow,
          ),
        ),
      );
    } finally {
      _manualOpen = false;
    }
    if (!mounted) return;
    _form.clear();
    setState(() => _tab = tab ?? DocTab.count);
  }

  void _onScan(String raw) {
    if (_manualOpen) return;
    if (!_form.loadScan(raw)) {
      _message('QR tài sản sai định dạng. Vui lòng quét lại.');
      return;
    }
    setState(() => _tab = DocTab.count);
  }

  Future<void> _scanCamera() async {
    final raw = await (widget.scanner ?? openCameraScanner)(context);
    if (raw != null && mounted) _onScan(raw);
  }

  /// An asset of TS chưa KK, or "Tiếp tục kiểm kê" of TS đã KK: on the Kiểm kê tab as if scanned.
  void _openAsset(String code) {
    if (!_form.loadAsset(code)) return;
    setState(() => _tab = DocTab.count);
  }

  Future<void> _refresh() async {
    if (_refreshing) return;
    setState(() => _refreshing = true);
    try {
      await _inv.refresh();
    } on Object catch (e) {
      if (mounted) _message('$readErrorMessage (${errorDetail(e)})');
    } finally {
      if (mounted) setState(() => _refreshing = false);
    }
  }

  void _back() {
    if (_tab == DocTab.count) {
      // Leaving the form discards it (FS KK field 1).
      _form.clear();
      setState(() => _tab = DocTab.notCounted);
    } else {
      Navigator.of(context).pop();
    }
  }

  String _subtitle(DocumentView view) {
    final departments = view.departments;
    final audit = _auditDepartment();
    if (audit != null) {
      final name = audit.name.isEmpty ? audit.code : audit.name;
      if (_tab == DocTab.count) return '${widget.document} · $name';
      return audit.name.isEmpty ? audit.code : '$name · ${audit.code}';
    }
    return '${departments.length} bộ phận · ${view.assets.length} tài sản';
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _inv,
      builder: (context, _) {
        final view = _view;
        if (view == null) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        // A department that left the data file meanwhile drops the filter.
        if (_filter != null && !view.departments.contains(_filter)) _filter = null;
        final progress = view.progress(_filter);
        // The same rule as the list of KK05: an asset outside the document belongs to the
        // departments it was counted under.
        final countedBadge = view.countedOf(_filter).length;
        return PopScope(
          canPop: _tab != DocTab.count,
          onPopInvokedWithResult: (didPop, _) {
            if (!didPop) _back();
          },
          child: Scaffold(
            body: PdaScanListener(
              onScan: _onScan,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AppHeader(
                    inventory: true,
                    bottom: _tab == DocTab.count
                        ? null
                        : _AssetSearch(
                            controller: _search[_tab]!,
                            field: _field,
                            counted: _tab == DocTab.counted,
                            choices: _choices(view),
                            selected: _selected[_tab] ?? '',
                            onSelect: (key) => setState(() => _selected[_tab] = key),
                            onField: (field) => setState(() {
                              if (_field == field) return;
                              _fields[_tab] = field;
                              _selected.remove(_tab);
                              _search[_tab]!.clear();
                            }),
                            onChanged: (_) => setState(() {}),
                          ),
                    title: widget.document,
                    subtitle: _subtitle(view),
                    onBack: _back,
                    backLabel: _tab == DocTab.count ? 'Quay lại, không lưu' : 'Quay lại Chọn chứng từ',
                    actions: [SyncStatusButton(inventory: _inv)],
                  ),
                  Expanded(
                    child: switch (_tab) {
                      DocTab.notCounted => _notCounted(view),
                      DocTab.count when !_inv.canCount => const Center(
                        child: Text(InventoryController.readOnly, textAlign: TextAlign.center),
                      ),
                      DocTab.count => CountTab(
                        form: _form,
                        departments: view.departments,
                        onScanCamera: _scanCamera,
                        onManualEntry: _openManual,
                        onMessage: _message,
                      ),
                      DocTab.counted => _counted(view),
                    },
                  ),
                ],
              ),
            ),
            bottomNavigationBar: DocTabBar(
              current: _tab,
              onSelect: _select,
              notCounted: progress.remaining,
              counted: countedBadge,
            ),
          ),
        );
      },
    );
  }

  static String _short(Department d) {
    final name = d.name.isEmpty ? d.code : d.name;
    return name.startsWith('Xưởng ') ? name.substring(6) : name;
  }

  Widget? _departmentPills(DocumentView view, {required bool compact}) {
    if (view.departments.length < 2) return null;
    return PillRow(
      children: [
        FilterPill(
          label: 'Tất cả · ${view.assets.length}',
          selected: _filter == null,
          compact: compact,
          onTap: () => setState(() => _filter = null),
        ),
        for (final d in view.departments)
          FilterPill(
            label: '${_short(d)} · ${view.assetsOf(d).length}',
            selected: _filter == d,
            compact: compact,
            onTap: () => setState(() => _filter = d),
          ),
      ],
    );
  }

  // ---- KK02 ----

  Widget _notCounted(DocumentView view) {
    final list = view.assetsOf(_filter);
    final remaining = [
      for (final a in list)
        if (!a.counted) a,
    ];
    final shown = remaining.where(_matches).toList();
    return RefreshIndicator(
      onRefresh: _refresh,
      child: ListView(
        padding: const EdgeInsets.only(bottom: 24),
        children: [
          ?_departmentPills(view, compact: true),
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 0, 12, 0),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const SizedBox(width: 2),
                    Expanded(child: SecHeading('TS chưa kiểm kê', lead: '${remaining.length}/${list.length}')),
                    TextAction(
                      icon: Icons.refresh,
                      label: 'Làm mới',
                      busy: _refreshing,
                      busyLabel: 'Đang đọc…',
                      onPressed: _refresh,
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                if (remaining.isEmpty)
                  const EmptyCard(icon: Icons.check_circle_outline, text: 'Đã kiểm hết tài sản')
                else if (shown.isEmpty)
                  const EmptyCard(icon: Icons.search_off, text: "Không tìm thấy tài sản")
                else
                  for (final a in shown) ...[
                    _NotCountedCard(asset: a, inventory: _inv, onTap: () => _openAsset(a.assetCode)),
                    const SizedBox(height: 8),
                  ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  // ---- KK05 ----

  Widget _counted(DocumentView view) {
    final progress = view.progress(_filter);
    final outside = view.outsideOf(_filter);
    final all = view.countedOf(_filter);
    final shown = all.where(_matches).toList();
    return RefreshIndicator(
      onRefresh: _refresh,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 18),
        children: [
          ?_departmentPills(view, compact: true),
          Padding(
            padding: const EdgeInsets.only(left: 2, bottom: 8),
            child: Text.rich(
              TextSpan(
                children: [
                  TextSpan(
                    text: '${progress.counted}',
                    style: const TextStyle(color: Kk.green, fontWeight: FontWeight.w600),
                  ),
                  TextSpan(text: '/${progress.total} TS đã KK · '),
                  TextSpan(
                    text: '${outside.length}',
                    style: const TextStyle(color: Kk.badgeRed, fontWeight: FontWeight.w600),
                  ),
                  const TextSpan(text: ' TS Ngoài CTKK'),
                ],
              ),
              style: const TextStyle(fontSize: 13, height: 18 / 13, color: Kk.muted1),
            ),
          ),
          if (shown.isEmpty)
            EmptyCard(
              icon: Icons.assignment_outlined,
              iconColor: Kk.muted5,
              text: all.isEmpty ? 'Chưa có tài sản đã kiểm' : 'Không có tài sản ở mục này',
            )
          else
            for (final a in shown) ...[
              _CountedCard(asset: a, onContinue: () => _openAsset(a.assetCode), onRows: () => _showRows(a)),
              const SizedBox(height: 8),
            ],
        ],
      ),
    );
  }

  void _showRows(AssetTally asset) {
    showKkSheet<void>(context, (context) => _RowsSheet(asset: asset, inventory: _inv, document: widget.document));
  }
}

/// Result filter of KK05 (FS DKK field 8).
enum ResultFilter {
  short('Thiếu', ResultKind.short),
  over('Thừa', ResultKind.over),
  outside('Không có trong KK', ResultKind.outside),
  moved('Đổi BP', null),
  changed('Đổi trạng thái', null),
  full('Đủ', ResultKind.full);

  const ResultFilter(this.label, this.kind);

  final String label;
  final ResultKind? kind;

  Palette? get palette => switch (this) {
    ResultFilter.changed => changedPalette,
    ResultFilter.moved => departmentChangedPalette,
    _ => kind == null ? null : resultPalette(kind!),
  };

  bool matches(AssetTally a) => switch (this) {
    ResultFilter.changed => a.statusChanged,
    ResultFilter.moved => a.departmentChanged,
    _ => a.result.kind == kind,
  };
}

class _NotCountedCard extends StatelessWidget {
  const _NotCountedCard({required this.asset, required this.inventory, required this.onTap});

  final AssetTally asset;
  final InventoryController inventory;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final book = asset.book!;
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        side: const BorderSide(color: Kk.border),
        borderRadius: BorderRadius.circular(12),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 9),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                asset.assetCode,
                style: const TextStyle(fontSize: 13, height: 16 / 13, fontFeatures: Kk.tabular),
              ),
              const SizedBox(height: 3),
              Text(
                asset.assetName,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 13, height: 18 / 13, fontWeight: FontWeight.w500),
              ),
              const SizedBox(height: 3),
              Row(
                children: [
                  Expanded(
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: statusChip(inventory, book.statusCode, book.statusName),
                    ),
                  ),
                  const SizedBox(width: 8),
                  QuantityText(label: 'Sổ sách', quantity: book.bookQuantity, unit: book.unit),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CountedCard extends StatelessWidget {
  const _CountedCard({required this.asset, required this.onContinue, required this.onRows});

  final AssetTally asset;

  /// "Tiếp tục kiểm kê": the asset on the Kiểm kê tab, as if scanned.
  final VoidCallback onContinue;

  /// "Chi tiết lần quét".
  final VoidCallback onRows;

  @override
  Widget build(BuildContext context) {
    final result = asset.result;
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      clipBehavior: Clip.antiAlias,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              child: Semantics(
                label: 'Tiếp tục kiểm kê ${asset.assetCode}',
                button: true,
                onTap: onContinue,
                explicitChildNodes: true,
                child: InkWell(
                  onTap: onContinue,
                  excludeFromSemantics: true,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 8, 8, 2),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          spacing: 8,
                          runSpacing: 4,
                          children: [
                            Text(
                              asset.assetCode,
                              style: const TextStyle(fontSize: 13, height: 16 / 13, fontFeatures: Kk.tabular),
                            ),
                            Wrap(
                              alignment: WrapAlignment.end,
                              spacing: 6,
                              runSpacing: 4,
                              children: [
                                if (asset.statusChanged)
                                  const KkChip(size: ChipSize.s, label: 'Đổi TT', palette: changedPalette),
                                if (asset.departmentChanged)
                                  const KkChip(size: ChipSize.s, label: 'Đổi BP', palette: departmentChangedPalette),
                                KkChip(
                                  size: ChipSize.s,
                                  label: result.kind == ResultKind.outside ? 'Ngoài KK' : result.label,
                                  palette: resultPalette(result.kind),
                                ),
                              ],
                            ),
                          ],
                        ),
                        // An asset outside the document may have no name.
                        if (asset.assetName.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(
                            asset.assetName,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 13, height: 18 / 13, fontWeight: FontWeight.w500),
                          ),
                        ],
                        Row(
                          children: [
                            Expanded(
                              child: Wrap(
                                spacing: 4,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  QuantityText(label: 'Sổ sách', quantity: asset.bookQuantity, unit: '', size: 14),
                                  Text.rich(
                                    TextSpan(
                                      children: [
                                        const TextSpan(text: '· Kiểm kê '),
                                        TextSpan(
                                          text: formatQuantity(asset.total),
                                          style: TextStyle(
                                            fontSize: 14,
                                            color: actualColor(result),
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                        TextSpan(text: ' ${asset.unit}'),
                                      ],
                                    ),
                                    style: const TextStyle(fontSize: 12, color: Kk.muted1, fontFeatures: Kk.tabular),
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox.square(
                              dimension: 32,
                              child: Icon(Icons.crop_free, size: 18, color: Kk.primary),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
            Material(
              color: const Color(0xFFF8F9FD),
              child: Semantics(
                label: 'Chi tiết lần quét ${asset.assetCode}',
                button: true,
                onTap: onRows,
                excludeSemantics: true,
                child: InkWell(
                  onTap: onRows,
                  child: const SizedBox(
                    width: 64,
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(Icons.format_list_bulleted, size: 18, color: Kk.primary),
                        SizedBox(height: 3),
                        Text(
                          'Chi tiết',
                          style: TextStyle(fontSize: 12, color: Kk.primary, fontWeight: FontWeight.w500),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

enum _SearchField {
  both('Mã - Tên TS', ''),
  bookStatus('Trạng thái sổ sách', 'Tất cả trạng thái'),
  result('Trạng thái KK', 'Tất cả trạng thái KK'),
  status('Trạng thái TS sau KK', 'Tất cả trạng thái'),
  department('BP kiểm kê', 'Tất cả BP');

  const _SearchField(this.label, this.all);
  final String label;
  final String all;

  Iterable<String> keys(AssetTally a) => switch (this) {
    both => const [],
    bookStatus => [a.book!.statusCode],
    result => [
      for (final f in ResultFilter.values)
        if (f.matches(a)) f.name,
    ],
    status => a.valid.map((row) => row.statusCode),
    department => a.valid.map((row) => row.department.code),
  };
}

class _Choice {
  const _Choice(this.key, this.label, this.count);
  final String key;
  final String label;
  final int count;
}

class _AssetSearch extends StatelessWidget {
  const _AssetSearch({
    required this.controller,
    required this.field,
    required this.onField,
    required this.onChanged,
    required this.counted,
    required this.choices,
    required this.selected,
    required this.onSelect,
  });
  final TextEditingController controller;
  final _SearchField field;
  final ValueChanged<_SearchField> onField;
  final ValueChanged<String> onChanged;
  final bool counted;
  final List<_Choice> choices;
  final String selected;
  final ValueChanged<String> onSelect;

  @override
  Widget build(BuildContext context) {
    final fields = [
      _SearchField.both,
      if (counted) ...[_SearchField.result, _SearchField.status, _SearchField.department] else _SearchField.bookStatus,
    ];
    return Padding(
      padding: const EdgeInsets.fromLTRB(11, 2, 9, 9),
      child: Material(
        color: const Color(0xFFF7F8FD),
        borderRadius: BorderRadius.circular(10),
        child: LayoutBuilder(
          builder: (context, constraints) {
            final width = constraints.maxWidth;
            final menuWidth = (width * .44).clamp(120.0, 160.0);
            return SizedBox(
              height: 40,
              child: Row(
                children: [
                  if (field == _SearchField.both) ...[
                    const SizedBox(width: 10),
                    const Icon(Icons.search, size: 20, color: Kk.ink),
                    Expanded(
                      child: TextField(
                        controller: controller,
                        onChanged: onChanged,
                        onTapOutside: (_) => FocusScope.of(context).unfocus(),
                        textInputAction: TextInputAction.search,
                        style: const TextStyle(fontSize: 13, color: Kk.ink),
                        decoration:
                            const InputDecoration.collapsed(
                              hintText: 'Tìm kiếm',
                              hintStyle: TextStyle(fontSize: 13, color: Kk.muted3),
                            ).copyWith(
                              contentPadding: const EdgeInsets.symmetric(horizontal: 6, vertical: 10),
                              filled: false,
                              enabledBorder: InputBorder.none,
                              focusedBorder: InputBorder.none,
                            ),
                      ),
                    ),
                    if (controller.text.isNotEmpty)
                      IconButton(
                        tooltip: 'Xóa tìm kiếm',
                        visualDensity: VisualDensity.compact,
                        icon: const Icon(Icons.close, size: 18),
                        onPressed: () {
                          controller.clear();
                          onChanged('');
                        },
                      ),
                  ] else
                    Expanded(
                      child: PopupMenuButton<String>(
                        tooltip: 'Chọn giá trị lọc',
                        position: PopupMenuPosition.under,
                        offset: const Offset(0, 4),
                        color: Colors.white,
                        constraints: BoxConstraints(
                          minWidth: width,
                          maxWidth: width,
                          maxHeight: (MediaQuery.sizeOf(context).height * .55).clamp(132.0, 374.0),
                        ),
                        menuPadding: const EdgeInsets.symmetric(vertical: 4),
                        onSelected: onSelect,
                        itemBuilder: (_) => [
                          for (final option in choices)
                            PopupMenuItem(
                              value: option.key,
                              height: 44,
                              child: Row(
                                children: [
                                  if (option.key.isNotEmpty &&
                                      (field == _SearchField.status || field == _SearchField.bookStatus))
                                    StatusTile(code: option.key)
                                  else
                                    Icon(
                                      option.key.isEmpty
                                          ? Icons.list
                                          : field == _SearchField.department
                                          ? Icons.business_outlined
                                          : ResultFilter.values.byName(option.key).palette?.icon,
                                      size: 20,
                                      color: Kk.primary,
                                    ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(option.label, style: const TextStyle(fontSize: 14, color: Kk.ink)),
                                  ),
                                  Text('${option.count}', style: const TextStyle(fontSize: 13, color: Kk.muted1)),
                                  if (selected == option.key) const Icon(Icons.check, size: 18, color: Kk.primary),
                                ],
                              ),
                            ),
                        ],
                        child: _selector(choices.firstWhere((option) => option.key == selected).label),
                      ),
                    ),
                  Container(width: 1, height: 24, color: Kk.border),
                  SizedBox(
                    width: menuWidth,
                    child: PopupMenuButton<_SearchField>(
                      tooltip: 'Tìm theo',
                      position: PopupMenuPosition.under,
                      offset: const Offset(0, 3),
                      constraints: BoxConstraints.tightFor(width: menuWidth),
                      shape: const RoundedRectangleBorder(side: BorderSide(color: Kk.muted3)),
                      menuPadding: EdgeInsets.zero,
                      color: Colors.white,
                      onSelected: onField,
                      itemBuilder: (_) => [
                        for (final f in fields)
                          PopupMenuItem(
                            value: f,
                            height: 30,
                            padding: EdgeInsets.zero,
                            child: Container(
                              alignment: Alignment.centerLeft,
                              constraints: const BoxConstraints(minHeight: 30),
                              color: field == f ? const Color(0xFF1967D2) : null,
                              padding: const EdgeInsets.symmetric(horizontal: 10),
                              child: Text(
                                f.label,
                                style: TextStyle(
                                  fontSize: 13,
                                  color: field == f ? Colors.white : Kk.ink,
                                  fontWeight: field == f ? FontWeight.w600 : FontWeight.w400,
                                ),
                              ),
                            ),
                          ),
                      ],
                      child: _selector(field.label, fit: true),
                    ),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Widget _selector(String label, {bool fit = false}) {
    final text = Text(
      label,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: const TextStyle(fontSize: 13, color: Kk.ink),
    );
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 10),
      child: Row(
        children: [
          Expanded(
            child: fit ? FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: text) : text,
          ),
          const Icon(Icons.keyboard_arrow_down, size: 18, color: Kk.ink),
        ],
      ),
    );
  }
}

/// "Chi tiết lần quét" (FS DKK field 17–19; CR 2026-12-15, 2.4): every row of the asset by
/// performed time, the ones marked as deleted included, and the delete mark of each row that is
/// in the file.
class _RowsSheet extends StatefulWidget {
  const _RowsSheet({required this.asset, required this.inventory, required this.document});

  /// The asset as it was when the sheet opened; the sheet follows the data from there.
  final AssetTally asset;
  final InventoryController inventory;
  final String document;

  @override
  State<_RowsSheet> createState() => _RowsSheetState();
}

class _RowsSheetState extends State<_RowsSheet> {
  /// The row whose mark is with the server.
  String? _marking;

  /// DKK-MSG05 or DKK-MSG06 of the last mark.
  ({bool done, String text})? _notice;

  late AssetTally _last = widget.asset;

  static String _time(CountRow row) {
    final time = row.performedTime.length >= 5 ? row.performedTime.substring(0, 5) : row.performedTime;
    return '${row.performedDate} · $time';
  }

  Future<void> _mark(CountRow row, int number) async {
    if (_marking != null) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => _DeleteMarkDialog(
        detail: '${row.assetCode} · Lần $number · ${_time(row).replaceFirst(' · ', ' ')} · SL ${row.countedQuantity}',
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() {
      _marking = row.transactionId;
      _notice = null;
    });
    final failure = await widget.inventory.markDeleted(row);
    if (!mounted) return;
    setState(() {
      _marking = null;
      _notice = failure == null ? (done: true, text: deleteMarkDoneMessage) : (done: false, text: failure);
    });
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.inventory,
      builder: (context, _) {
        final data = widget.inventory.data;
        // The figures follow the data: a mark just made changes them under the open sheet.
        final asset = _last = data?.book.document(widget.document).withRows(widget.asset.assetCode) ?? _last;
        return _sheet(context, asset, data?.pending ?? const {});
      },
    );
  }

  Widget _sheet(BuildContext context, AssetTally asset, Set<String> pending) {
    final inventory = widget.inventory;
    final result = asset.result;
    final bookBp = asset.book?.department;
    final notice = _notice;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SheetHandle(),
        Container(
          padding: const EdgeInsets.fromLTRB(16, 4, 4, 12),
          decoration: const BoxDecoration(
            border: Border(bottom: BorderSide(color: Kk.borderInner)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      asset.assetCode,
                      style: const TextStyle(
                        fontSize: 16,
                        height: 22 / 16,
                        fontWeight: FontWeight.w600,
                        fontFeatures: Kk.tabular,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: 'Đóng',
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close, color: Kk.muted2),
                  ),
                ],
              ),
              if (asset.assetName.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(right: 12),
                  child: Text(
                    asset.assetName,
                    style: const TextStyle(fontSize: 16, height: 22 / 16, fontWeight: FontWeight.w600),
                  ),
                ),
              const SizedBox(height: 4),
              Padding(
                padding: const EdgeInsets.only(right: 12),
                child: Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    QuantityText(label: 'Sổ sách', quantity: asset.bookQuantity, unit: ''),
                    if (asset.book case final book?)
                      statusChip(inventory, book.statusCode, book.statusName, size: ChipSize.s)
                    else
                      KkChip(label: 'Ngoài KK', palette: resultPalette(ResultKind.outside), size: ChipSize.s),
                    Text.rich(
                      TextSpan(
                        text: '· Thực tế ',
                        children: [
                          TextSpan(
                            text: '${asset.total}',
                            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: actualColor(result)),
                          ),
                        ],
                      ),
                      style: const TextStyle(fontSize: 12.5, color: Kk.muted2, fontFeatures: Kk.tabular),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        if (notice != null)
          Semantics(
            liveRegion: true,
            container: true,
            child: Container(
              margin: const EdgeInsets.fromLTRB(12, 0, 12, 0),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(color: const Color(0xFF1B2B5B), borderRadius: BorderRadius.circular(10)),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 1),
                    child: Icon(
                      notice.done ? Icons.check_circle : Icons.error,
                      size: 18,
                      color: notice.done ? const Color(0xFF7FD6A0) : const Color(0xFFFFB4AB),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      notice.text,
                      style: const TextStyle(fontSize: 14, height: 20 / 14, color: Colors.white),
                    ),
                  ),
                ],
              ),
            ),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
          child: SecHeading('Chi tiết lần quét · ${asset.rows.length} lần'),
        ),
        Flexible(
          child: ListView.separated(
            shrinkWrap: true,
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 28),
            itemCount: asset.rows.length,
            separatorBuilder: (_, _) => const Divider(height: 1, color: Kk.borderInner),
            itemBuilder: (context, i) => _line(asset.rows[i], i + 1, bookBp, pending, inventory),
          ),
        ),
      ],
    );
  }

  Widget _line(CountRow row, int number, Department? bookBp, Set<String> pending, InventoryController inventory) {
    final waiting = pending.contains(row.transactionId);
    final moved = bookBp != null && row.department.code != bookBp.code;
    final marking = _marking == row.transactionId;
    final line = Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 28,
          height: 28,
          alignment: Alignment.center,
          decoration: const BoxDecoration(color: Color(0xFFE6E9EE), shape: BoxShape.circle),
          child: Text('$number', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                _time(row),
                style: const TextStyle(
                  fontSize: 14,
                  height: 20 / 14,
                  fontWeight: FontWeight.w600,
                  fontFeatures: Kk.tabular,
                ),
              ),
              const SizedBox(height: 5),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                children: [
                  statusChip(inventory, row.statusCode, row.statusName),
                  if (row.deleted)
                    const KkChip(
                      label: 'Đã đánh dấu xóa',
                      palette: Palette(Color(0xFFA3161A), Color(0xFFFDE2E2), Icons.delete_outline),
                    ),
                ],
              ),
              const SizedBox(height: 5),
              Text(
                moved ? '→ BP mới: ${row.department.label}' : 'BP: ${row.department.label}',
                style: TextStyle(
                  fontSize: 14,
                  height: 20 / 14,
                  fontWeight: moved ? FontWeight.w600 : FontWeight.w400,
                  color: moved ? const Color(0xFF0B3FA8) : Kk.muted1,
                ),
              ),
              if (row.note.isNotEmpty) ...[
                const SizedBox(height: 3),
                Text(
                  row.note,
                  style: const TextStyle(fontSize: 13, height: 18 / 13, color: Kk.muted2),
                ),
              ],
              const SizedBox(height: 5),
              Wrap(
                spacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    row.device,
                    style: const TextStyle(fontSize: 13, height: 18 / 13, color: Kk.muted2),
                  ),
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        waiting ? Icons.schedule : Icons.check,
                        size: 14,
                        color: waiting ? const Color(0xFF6E4A00) : const Color(0xFF0B5D33),
                      ),
                      const SizedBox(width: 4),
                      Text(
                        waiting ? 'Chờ đồng bộ' : 'Đã đồng bộ',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: waiting ? const Color(0xFF6E4A00) : const Color(0xFF0B5D33),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ),
        Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            const Text(
              'SL',
              style: TextStyle(fontSize: 12, height: 16 / 12, color: Kk.muted2),
            ),
            Text(
              '${row.countedQuantity}',
              style: TextStyle(
                fontSize: 22,
                height: 28 / 22,
                fontWeight: FontWeight.w600,
                fontFeatures: Kk.tabular,
                decoration: row.deleted ? TextDecoration.lineThrough : null,
              ),
            ),
            // Only a row the server can find: in the file, under a transaction id.
            if (row.canBeMarkedDeleted && !waiting)
              marking
                  ? const SizedBox(
                      width: 40,
                      height: 40,
                      child: Padding(
                        padding: EdgeInsets.all(11),
                        child: CircularProgressIndicator(strokeWidth: 2.2, color: Color(0xFFB42318)),
                      ),
                    )
                  : IconButton(
                      tooltip: 'Đánh dấu xóa',
                      constraints: const BoxConstraints.tightFor(width: 40, height: 40),
                      padding: EdgeInsets.zero,
                      onPressed: _marking == null ? () => _mark(row, number) : null,
                      icon: const Icon(Icons.delete_outline, size: 22, color: Color(0xFFB42318)),
                    ),
          ],
        ),
      ],
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: row.deleted ? Opacity(opacity: .45, child: line) : line,
    );
  }
}

/// DKK-MSG04.
class _DeleteMarkDialog extends StatelessWidget {
  const _DeleteMarkDialog({required this.detail});

  final String detail;

  @override
  Widget build(BuildContext context) {
    ButtonStyle shape(ButtonStyle style) => style.copyWith(
      minimumSize: const WidgetStatePropertyAll(Size(0, 46)),
      shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: BorderRadius.circular(10))),
      textStyle: const WidgetStatePropertyAll(TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
    );
    return Dialog(
      backgroundColor: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 22, 20, 18),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 48,
              height: 48,
              decoration: const BoxDecoration(color: Color(0xFFFDE2E2), shape: BoxShape.circle),
              child: const Icon(Icons.delete_outline, size: 24, color: Color(0xFFB42318)),
            ),
            const SizedBox(height: 14),
            const Text(
              'Bạn chắc chắn muốn đánh dấu xóa dữ liệu kiểm kê không?',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 15, height: 22 / 15, fontWeight: FontWeight.w400, color: Kk.ink),
            ),
            const SizedBox(height: 8),
            Text(
              detail,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 14, height: 20 / 14, color: Color(0xFF4A5565), fontFeatures: Kk.tabular),
            ),
            const SizedBox(height: 18),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => Navigator.pop(context, false),
                    style: shape(
                      OutlinedButton.styleFrom(
                        foregroundColor: Kk.ink,
                        side: const BorderSide(color: Kk.pillBorder),
                      ),
                    ),
                    child: const Text('Hủy'),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    style: shape(FilledButton.styleFrom(backgroundColor: const Color(0xFFB42318))),
                    child: const Text('Xóa'),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
