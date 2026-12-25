import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../inventory/calc.dart';
import '../../inventory/controller.dart';
import '../../inventory/models.dart';
import '../theme.dart';
import 'kit.dart';

/// The fields of "Thông tin kiểm kê" and the cards around them, shared by the Kiểm kê tab
/// (KK04.1–KK04.4) and the manual entry screen (KK04.5).

/// Statuses offered when "DM Trạng thái" has not been read yet. They carry no default quantity:
/// that comes from the master data alone.
const fallbackStatuses = [
  AssetStatus('01', 'Đang sử dụng'),
  AssetStatus('02', 'Không sử dụng'),
  AssetStatus('03', 'Không tìm thấy'),
  AssetStatus('04', 'Chờ thanh lý'),
  AssetStatus('05', 'Hỏng chờ sửa chữa'),
  AssetStatus('06', 'Đang cho mượn'),
  AssetStatus('07', 'Không có trong chứng từ KK'),
  AssetStatus('08', 'Mang đi sửa chữa'),
];

/// Every status of the master data (01–08), or the fallback list while it is not read.
List<AssetStatus> statusesOf(InventoryController inventory) {
  final master = inventory.master?.statuses ?? const <AssetStatus>[];
  return master.isEmpty ? fallbackStatuses : master;
}

AssetStatus statusOf(InventoryController inventory, String code) {
  for (final s in statusesOf(inventory)) {
    if (s.code == code) return s;
  }
  return AssetStatus(code, '');
}

/// The departments of the open plant from the master data ("BP sử dụng"), by code; empty when
/// the master data has none for it.
List<Department> plantDepartments(InventoryController inventory) {
  final plant = inventory.plant;
  return plant == null ? const [] : (inventory.master?.departmentsOf(plant) ?? const []);
}

KkChip statusChip(
  InventoryController inventory,
  String code,
  String fileName, {
  ChipSize size = ChipSize.l,
  num? count,
}) {
  final s = inventory.master?.status(code, fallbackName: fileName) ?? AssetStatus(code, fileName);
  return KkChip(label: s.label, palette: statusPalette(code), size: size, count: count);
}

/// "SL kiểm kê": − and + around a number field that takes a leading minus.
class QuantityStepper extends StatelessWidget {
  const QuantityStepper({
    super.key,
    required this.controller,
    required this.unit,
    required this.enabled,
    required this.onStep,
    this.onChanged,
  });

  final TextEditingController controller;
  final String unit;
  final bool enabled;
  final ValueChanged<int> onStep;
  final ValueChanged<String>? onChanged;

  @override
  Widget build(BuildContext context) {
    Widget button(IconData icon, String tooltip, int delta) => Opacity(
      opacity: enabled ? 1 : .4,
      child: Material(
        color: Kk.stepBg,
        borderRadius: BorderRadius.circular(8),
        child: InkWell(
          borderRadius: BorderRadius.circular(8),
          onTap: enabled ? () => onStep(delta) : null,
          child: Tooltip(
            message: tooltip,
            child: SizedBox(width: 34, height: 34, child: Icon(icon, size: 20, color: Kk.ink)),
          ),
        ),
      ),
    );
    return FieldBox(
      label: 'SL kiểm kê',
      padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
      child: Row(
        children: [
          button(Icons.remove, 'Giảm 1', -1),
          Expanded(
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.baseline,
              textBaseline: TextBaseline.alphabetic,
              children: [
                SizedBox(
                  width: 72,
                  child: Semantics(
                    label: 'SL kiểm kê',
                    child: TextField(
                      controller: controller,
                      readOnly: !enabled,
                      onChanged: onChanged,
                      textAlign: TextAlign.right,
                      keyboardType: const TextInputType.numberWithOptions(signed: true),
                      inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'^-?\d{0,7}'))],
                      style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w400, fontFeatures: Kk.tabular),
                      decoration: const InputDecoration(
                        hintText: '0',
                        border: InputBorder.none,
                        enabledBorder: InputBorder.none,
                        focusedBorder: InputBorder.none,
                        filled: false,
                        isDense: true,
                        contentPadding: EdgeInsets.symmetric(horizontal: 4, vertical: 3),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 4),
                Text(unit, style: const TextStyle(fontSize: 13, color: Kk.muted2)),
              ],
            ),
          ),
          button(Icons.add, 'Tăng 1', 1),
        ],
      ),
    );
  }
}

/// A field that shows the chosen value and opens a bottom sheet when tapped.
class SheetField extends StatelessWidget {
  const SheetField({
    super.key,
    required this.label,
    required this.child,
    required this.onTap,
    this.enabled = true,
    this.padding = const EdgeInsets.only(left: 10, right: 8),
  });

  final String label;
  final Widget child;
  final VoidCallback onTap;
  final bool enabled;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: label,
      child: InkWell(
        onTap: enabled ? onTap : null,
        borderRadius: BorderRadius.circular(10),
        child: FieldBox(
          label: label,
          padding: padding,
          child: Row(
            children: [
              Expanded(child: child),
              const SizedBox(width: 10),
              const Icon(Icons.keyboard_arrow_down, size: 20, color: Kk.muted2),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Trạng thái kiểm kê": the chosen status, "Khác sổ sách" when it is not the book's.
class StatusField extends StatelessWidget {
  const StatusField({
    super.key,
    required this.inventory,
    required this.status,
    required this.bookStatus,
    required this.enabled,
    required this.onSelected,
  });

  final InventoryController inventory;
  final String? status;

  /// The status on the book, for an asset of the document; null otherwise.
  final String? bookStatus;
  final bool enabled;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) {
    final status = this.status;
    return SheetField(
      label: 'Trạng thái kiểm kê',
      enabled: enabled,
      padding: const EdgeInsets.only(left: 7, right: 8),
      onTap: () async {
        final chosen = await showStatusSheet(context, statuses: statusesOf(inventory), selected: status);
        if (chosen != null) onSelected(chosen);
      },
      child: Row(
        children: [
          StatusTile(code: status),
          const SizedBox(width: 10),
          Expanded(
            child: status == null
                ? const Text('Chọn trạng thái', style: placeholderStyle)
                : Text(
                    statusOf(inventory, status).label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
                  ),
          ),
          if (bookStatus != null && status != null && status != bookStatus)
            const KkChip(
              label: 'Khác sổ sách',
              palette: Palette(Color(0xFF6E4A00), Color(0xFFFCEFC7), Icons.info),
              size: ChipSize.tag,
            ),
        ],
      ),
    );
  }
}

/// "Chọn trạng thái kiểm kê".
Future<String?> showStatusSheet(
  BuildContext context, {
  required List<AssetStatus> statuses,
  required String? selected,
}) => showKkSheet<String>(
  context,
  (context) => KkSheet(
    title: 'Chọn trạng thái kiểm kê',
    child: ListView(
      shrinkWrap: true,
      padding: const EdgeInsets.only(bottom: 20),
      children: [
        for (final s in statuses)
          SheetOption(
            selected: s.code == selected,
            semanticLabel: s.label,
            onTap: () => Navigator.pop(context, s.code),
            child: Row(
              children: [
                StatusTile(code: s.code),
                const SizedBox(width: 10),
                Expanded(child: Text(s.label)),
              ],
            ),
          ),
      ],
    ),
  ),
);

/// "BP sử dụng kiểm kê": the chosen department, "BP mới" when it is not the book's.
class DepartmentField extends StatelessWidget {
  const DepartmentField({
    super.key,
    required this.inventory,
    required this.document,
    required this.documentDepartments,
    required this.department,
    required this.bookDepartmentCode,
    required this.enabled,
    required this.onSelected,
  });

  final InventoryController inventory;
  final String document;

  /// The departments of the open document (DataKK columns C and D, each once).
  final List<Department> documentDepartments;
  final Department? department;

  /// The department code on the book; empty when the asset has none to compare with.
  final String bookDepartmentCode;
  final bool enabled;
  final ValueChanged<Department> onSelected;

  @override
  Widget build(BuildContext context) {
    final department = this.department;
    return SheetField(
      label: 'BP sử dụng kiểm kê',
      enabled: enabled,
      onTap: () async {
        final chosen = await showDepartmentSheet(
          context,
          inventory: inventory,
          document: document,
          departments: documentDepartments,
          selected: department,
        );
        if (chosen != null) onSelected(chosen);
      },
      child: Row(
        children: [
          Expanded(
            child: department == null
                ? const Text('Chọn BP sử dụng', style: placeholderStyle)
                : Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: DefaultTextStyle.merge(
                      style: const TextStyle(fontSize: 14, height: 1.35, fontWeight: FontWeight.w500),
                      child: Wrap(
                        children: [
                          if (department.name.isNotEmpty) Text('${department.code} · '),
                          Text(
                            department.name.isEmpty ? department.code : department.name,
                            key: const ValueKey('count-department'),
                          ),
                        ],
                      ),
                    ),
                  ),
          ),
          if (department != null && bookDepartmentCode.isNotEmpty && department.code != bookDepartmentCode)
            const KkChip(
              label: 'BP mới',
              palette: Palette(Color(0xFF0B3FA8), Color(0xFFE3ECFF), Icons.info),
              size: ChipSize.tag,
            ),
        ],
      ),
    );
  }
}

Widget _departmentLine(Department d) => Row(
  children: [
    SizedBox(
      width: 84,
      child: Text(
        d.code,
        style: const TextStyle(fontSize: 13, color: Kk.muted3, fontFeatures: Kk.tabular),
      ),
    ),
    Expanded(child: Text(d.name)),
  ],
);

/// "Chọn BP sử dụng kiểm kê": the departments of the document, then "Tất cả bộ phận", which
/// opens the plant's departments from the master data. That last row is left out when the
/// master data has no department for the plant.
Future<Department?> showDepartmentSheet(
  BuildContext context, {
  required InventoryController inventory,
  required String document,
  required List<Department> departments,
  required Department? selected,
}) async {
  final all = plantDepartments(inventory);
  const more = Object();
  final chosen = await showKkSheet<Object>(
    context,
    (context) => KkSheet(
      title: 'Chọn BP sử dụng kiểm kê',
      subtitle: 'Bộ phận trong chứng từ $document',
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: 20),
        children: [
          for (final d in departments)
            SheetOption(
              selected: d == selected,
              semanticLabel: d.label,
              onTap: () => Navigator.pop(context, d),
              child: _departmentLine(d),
            ),
          if (all.isNotEmpty)
            Semantics(
              button: true,
              child: InkWell(
                onTap: () => Navigator.pop(context, more),
                child: Container(
                  constraints: const BoxConstraints(minHeight: 52),
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: const Row(
                    children: [
                      Icon(Icons.add, size: 18, color: Kk.primary),
                      SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          'Tất cả bộ phận',
                          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Kk.primary),
                        ),
                      ),
                      Icon(Icons.chevron_right, size: 20, color: Kk.primary),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    ),
  );
  if (chosen is Department) return chosen;
  if (!identical(chosen, more) || !context.mounted) return null;
  final plant = inventory.plant;
  final plantName = plant == null ? '' : (inventory.master?.plant(plant)?.name ?? plant);
  return showKkSheet<Department>(
    context,
    (context) => _AllDepartmentsSheet(departments: all, selected: selected, plantName: plantName),
  );
}

/// "Chọn bộ phận": every department of the plant, with a search over code and name (KK-MSG20
/// when nothing matches).
class _AllDepartmentsSheet extends StatefulWidget {
  const _AllDepartmentsSheet({required this.departments, required this.selected, required this.plantName});

  final List<Department> departments;
  final Department? selected;
  final String plantName;

  @override
  State<_AllDepartmentsSheet> createState() => _AllDepartmentsSheetState();
}

class _AllDepartmentsSheetState extends State<_AllDepartmentsSheet> {
  String _query = '';

  @override
  Widget build(BuildContext context) {
    final query = _query.trim().toLowerCase();
    final found = [
      for (final d in widget.departments)
        if (query.isEmpty || d.code.toLowerCase().contains(query) || d.name.toLowerCase().contains(query)) d,
    ];
    return KkSheet(
      title: 'Chọn bộ phận',
      subtitle: '${widget.plantName} · ${widget.departments.length} bộ phận',
      header: Padding(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
        child: SizedBox(
          height: 44,
          child: TextField(
            onChanged: (text) => setState(() => _query = text),
            style: const TextStyle(fontSize: 15),
            decoration: const InputDecoration(
              hintText: 'Tìm mã hoặc tên bộ phận',
              hintStyle: placeholderStyle,
              prefixIcon: Icon(Icons.search, size: 20, color: Kk.muted2),
              contentPadding: EdgeInsets.symmetric(horizontal: 14),
            ),
          ),
        ),
      ),
      child: found.isEmpty
          ? const Padding(
              padding: EdgeInsets.fromLTRB(16, 20, 16, 40),
              child: Text(
                'Không tìm thấy bộ phận',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 14, height: 20 / 14, color: Kk.muted2),
              ),
            )
          : ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.only(bottom: 20),
              children: [
                for (final d in found)
                  SheetOption(
                    selected: d == widget.selected,
                    semanticLabel: d.label,
                    minHeight: 44,
                    onTap: () => Navigator.pop(context, d),
                    child: _departmentLine(d),
                  ),
              ],
            ),
    );
  }
}

/// "Ghi chú".
class NoteField extends StatelessWidget {
  const NoteField({super.key, required this.controller, required this.enabled, required this.hint});

  final TextEditingController controller;
  final bool enabled;
  final String hint;

  @override
  Widget build(BuildContext context) {
    return FieldBox(
      label: 'Ghi chú',
      requiredMark: false,
      minHeight: 84,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      child: TextField(
        controller: controller,
        enabled: enabled,
        minLines: 3,
        maxLines: 6,
        maxLength: 400,
        style: const TextStyle(fontSize: 14, height: 19 / 14),
        decoration: InputDecoration(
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
        ),
      ),
    );
  }
}

/// The white strip that keeps Xác nhận on screen above the tab bar.
class ConfirmBar extends StatelessWidget {
  const ConfirmBar({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
    decoration: const BoxDecoration(
      color: Colors.white,
      border: Border(top: BorderSide(color: Kk.border)),
    ),
    child: child,
  );
}

/// Xác nhận. Without [onPressed] it is locked: white with a blue border while there is nothing
/// to confirm, the busy blue while [saving].
class ConfirmButton extends StatelessWidget {
  const ConfirmButton({super.key, required this.onPressed, this.saving = false});

  final VoidCallback? onPressed;
  final bool saving;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 40,
      child: FilledButton(
        onPressed: saving ? null : onPressed,
        style: FilledButton.styleFrom(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
            side: saving || onPressed != null ? BorderSide.none : const BorderSide(color: Kk.primary, width: 1.5),
          ),
          backgroundColor: Kk.primary,
          disabledBackgroundColor: saving ? AppColors.primaryBusy : Colors.white,
          disabledForegroundColor: saving ? Colors.white : Kk.primary,
          textStyle: const TextStyle(fontFamily: 'Roboto', fontSize: 15, fontWeight: FontWeight.w600),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (saving)
              const SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white),
              )
            else
              const Icon(Icons.check, size: 22),
            const SizedBox(width: 10),
            Text(saving ? 'Đang lưu…' : 'Xác nhận'),
          ],
        ),
      ),
    );
  }
}

/// The line under SL kiểm kê that says why Xác nhận did not save (KK04.5).
class FieldError extends StatelessWidget {
  const FieldError(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(2, 6, 2, 0),
      child: Text(
        text,
        style: const TextStyle(fontSize: 13, height: 18 / 13, fontWeight: FontWeight.w600, color: Kk.required),
      ),
    ),
  );
}

/// "Kết quả kiểm kê" with the Check action: a hint until Check was pressed, then the book
/// against what was counted so far (rows marked as deleted left out).
class ResultCard extends StatelessWidget {
  const ResultCard({
    super.key,
    required this.inventory,
    required this.tally,
    required this.unit,
    required this.checked,
    required this.checking,
    required this.onCheck,
  });

  final InventoryController inventory;

  /// Null while no asset is loaded.
  final AssetTally? tally;
  final String unit;
  final bool checked;
  final bool checking;
  final VoidCallback onCheck;

  @override
  Widget build(BuildContext context) {
    final check = TextAction(icon: Icons.refresh, label: 'Check', busy: checking, onPressed: onCheck);
    final tally = this.tally;
    if (tally == null || !checked) {
      return KkCard(
        icon: Icons.history,
        title: const CardTitle('Kết quả kiểm kê'),
        trailing: check,
        child: const CardHint('Ấn Check để kiểm tra dữ liệu mới nhất'),
      );
    }
    final result = tally.result;
    final groups = tally.statusGroups;
    final book = tally.book;
    return KkCard(
      icon: Icons.history,
      title: Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Kết quả kiểm kê',
              style: TextStyle(fontSize: 12.5, height: 16 / 12.5, fontWeight: FontWeight.w500, color: Kk.muted3),
            ),
            const SizedBox(height: 4),
            KkChip(label: result.label, palette: resultPalette(result.kind), size: ChipSize.m),
          ],
        ),
      ),
      trailing: check,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 7, 12, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _compareRow(
              'Sổ sách',
              book == null ? null : statusChip(inventory, book.statusCode, book.statusName, size: ChipSize.s),
              tally.bookQuantity,
              Kk.ink,
            ),
            const Divider(height: 12, color: Kk.divider),
            _compareRow(
              'Thực tế',
              groups.length == 1
                  ? statusChip(inventory, groups.single.code, groups.single.name, size: ChipSize.s)
                  : null,
              tally.total,
              actualColor(result),
            ),
            if (tally.valid.isNotEmpty)
              Align(
                alignment: Alignment.centerRight,
                child: Text(
                  'Đã quét ${tally.valid.length} lần · ${tally.total}/${formatQuantity(tally.bookQuantity)} $unit'
                      .trim(),
                  style: const TextStyle(
                    fontSize: 13,
                    height: 20 / 13,
                    color: Color(0xFF3A4452),
                    fontFeatures: Kk.tabular,
                  ),
                ),
              ),
            if (groups.length > 1) ...[
              const SizedBox(height: 4),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  for (final g in groups) statusChip(inventory, g.code, g.name, size: ChipSize.s, count: g.quantity),
                ],
              ),
            ],
            if (tally.statusChanged || !tally.inDocument) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  if (tally.statusChanged) const KkChip(label: 'Đổi trạng thái', palette: changedPalette),
                  if (!tally.inDocument) const KkChip(label: 'Không có trong CTKK', palette: outsidePalette),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _compareRow(String label, Widget? chip, num value, Color color) {
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 28),
      child: Row(
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Kk.muted1),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Align(alignment: Alignment.centerLeft, child: chip ?? const SizedBox.shrink()),
          ),
          const SizedBox(width: 8),
          Text(
            formatQuantity(value),
            style: TextStyle(
              fontSize: 17,
              height: 22 / 17,
              fontWeight: FontWeight.w600,
              color: color,
              fontFeatures: Kk.tabular,
            ),
          ),
        ],
      ),
    );
  }
}

/// The block under an asset's code on its card: name, department line, book quantity and status.
class AssetSummary extends StatelessWidget {
  const AssetSummary({
    super.key,
    required this.inventory,
    required this.name,
    required this.departmentLine,
    required this.bookQuantity,
    required this.unit,
    required this.book,
    this.trailing,
    this.showBook = true,
  });

  final InventoryController inventory;
  final String name;

  /// The "Sổ sách" line: left out for an asset the open document has no book quantity for.
  final bool showBook;

  /// "BP sử dụng: …" or "BP trên sổ TSCĐ: …"; empty when the asset has no department to show.
  final String departmentLine;
  final num bookQuantity;
  final String unit;

  /// The DataKK row in the open document, for the status chip; null outside the document.
  final BookRow? book;

  /// To the right of the name (the button that drops the asset).
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final book = this.book;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // An asset outside the document may carry no name.
        if (name.isNotEmpty || trailing != null)
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(name, style: const TextStyle(fontSize: 15, height: 1.35, fontWeight: FontWeight.w600)),
              ),
              ?trailing,
            ],
          ),
        if (departmentLine.isNotEmpty) ...[
          const SizedBox(height: 2),
          Text(
            departmentLine,
            style: const TextStyle(fontSize: 14, height: 20 / 14, color: Kk.muted1),
          ),
        ],
        if (showBook)
          Container(
            margin: const EdgeInsets.only(top: 6),
            padding: const EdgeInsets.only(top: 6),
            decoration: const BoxDecoration(
              border: Border(top: BorderSide(color: Kk.borderInner)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      text: 'Sổ sách ',
                      children: [
                        TextSpan(
                          text: formatQuantity(bookQuantity),
                          style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w600, color: Kk.ink),
                        ),
                        if (unit.isNotEmpty) TextSpan(text: ' $unit'),
                      ],
                    ),
                    style: const TextStyle(fontSize: 14, color: Kk.muted1, fontFeatures: Kk.tabular),
                  ),
                ),
                if (book != null) statusChip(inventory, book.statusCode, book.statusName),
              ],
            ),
          ),
      ],
    );
  }
}

/// "BP sử dụng: 671101041 · Xưởng Cắt" for an asset of the document, "BP trên sổ TSCĐ: …" for
/// one outside it; empty when [department] has neither code nor name.
String departmentLineOf(Department department, {required bool inDocument}) {
  if (department.code.isEmpty && department.name.isEmpty) return '';
  final text = [if (department.code.isNotEmpty) department.code, if (department.name.isNotEmpty) department.name];
  return '${inDocument ? 'BP sử dụng' : 'BP trên sổ TSCĐ'}: ${text.join(' · ')}';
}
