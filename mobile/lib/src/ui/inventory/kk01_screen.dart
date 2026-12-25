import 'package:flutter/material.dart';

import '../../auth/session_controller.dart';
import '../../inventory/calc.dart';
import '../../inventory/controller.dart';
import '../../inventory/models.dart';
import '../change_password_screen.dart';
import '../widgets.dart';
import 'entry_fields.dart';
import 'document_screen.dart';
import 'kit.dart';
import 'sync_status.dart';

/// KK01: select a plant and period, then open a whole document or one department.
class DocumentPickerScreen extends StatefulWidget {
  const DocumentPickerScreen({
    super.key,
    required this.session,
    required this.inventory,
    this.scanner,
    this.updateAction,
  });

  /// The header button announcing a newer release, while one is waiting.
  final Widget? updateAction;

  final SessionController session;
  final InventoryController inventory;

  /// Camera scanner, replaceable in tests.
  final ScannerLauncher? scanner;

  @override
  State<DocumentPickerScreen> createState() => _DocumentPickerScreenState();
}

class _DocumentPickerScreenState extends State<DocumentPickerScreen> {
  InventoryController get _inv => widget.inventory;

  Future<void> _choosePlant() async {
    final plants = _inv.master?.plants;
    if (plants == null) return;
    final chosen = await showKkSheet<String>(
      context,
      (context) => KkSheet(
        title: 'Chọn nhà máy',
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.only(bottom: 20),
          children: [
            for (final p in plants)
              SheetOption(
                selected: p.code == _inv.plant,
                onTap: () => Navigator.pop(context, p.code),
                semanticLabel: '${p.code} ${p.name}',
                child: Row(
                  children: [
                    SizedBox(
                      width: 44,
                      child: Text(p.code, style: const TextStyle(fontSize: 13, color: Kk.muted3)),
                    ),
                    Expanded(child: Text(p.name)),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
    if (mounted && chosen != null) _inv.selectPlant(chosen);
  }

  /// "Chọn kỳ kiểm kê": the previous, the current and the next month. Another period empties the
  /// list until the next sync; the one already chosen changes nothing.
  Future<void> _choosePeriod() async {
    final current = _inv.currentPeriod;
    final chosen = await showKkSheet<Period>(
      context,
      (context) => KkSheet(
        title: 'Chọn kỳ kiểm kê',
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.only(bottom: 20),
          children: [
            for (final (i, p) in _inv.periodChoices.indexed)
              SheetOption(
                selected: p == _inv.period,
                semanticLabel: 'Kỳ ${p.label}, ${_periodTags[i]}',
                minHeight: 50,
                onTap: () => Navigator.pop(context, p),
                child: Row(
                  children: [
                    Text('Kỳ ${p.label}', style: const TextStyle(fontFeatures: Kk.tabular)),
                    const SizedBox(width: 10),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(
                        color: p == current ? const Color(0xFFE3ECFF) : const Color(0xFFE6E9EE),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        _periodTags[i],
                        style: TextStyle(
                          fontSize: 12,
                          height: 18 / 12,
                          fontWeight: FontWeight.w600,
                          color: p == current ? const Color(0xFF0B3FA8) : const Color(0xFF3A4452),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
    if (chosen != null) _inv.selectPeriod(chosen);
  }

  static const _periodTags = ['Kỳ trước', 'Kỳ hiện tại', 'Kỳ sau'];

  void _open(String document, Department? department) {
    // A search is out: its answer replaces what is listed, possibly with another period's
    // documents, and a document opened now would be counted against the wrong book.
    if (_inv.searching) return;
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) =>
            DocumentScreen(inventory: _inv, document: document, initialDepartment: department, scanner: widget.scanner),
      ),
    );
  }

  Future<void> _accountMenu() async {
    final user = widget.session.user;
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ListTile(
              leading: const CircleAvatar(child: Icon(Icons.person_outline)),
              title: Text(user?.name ?? '', style: const TextStyle(fontWeight: FontWeight.w600)),
              subtitle: Text('Mã đăng nhập: ${user?.identifier ?? ''}'),
            ),
            const Divider(),
            ListTile(
              leading: const Icon(Icons.key_outlined),
              title: const Text('Đổi mật khẩu'),
              onTap: () => Navigator.pop(context, 'password'),
            ),
            ListTile(
              leading: const Icon(Icons.logout),
              title: const Text('Đăng xuất'),
              onTap: () => Navigator.pop(context, 'logout'),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (!mounted) return;
    if (choice == 'password') {
      await Navigator.of(
        context,
      ).push(MaterialPageRoute<void>(builder: (_) => ChangePasswordScreen(controller: widget.session, forced: false)));
    } else if (choice == 'logout') {
      await _signOut();
    }
  }

  /// Rows still waiting are sent first; what is left stays on the device for that user's next
  /// sign-in (system prompt §9 "Đổi tài khoản trên cùng máy").
  Future<void> _signOut() async {
    if (_inv.pending > 0) await _inv.pushNow();
    if (!mounted) return;
    final waiting = _inv.pending;
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Đăng xuất?'),
        content: Text(
          waiting > 0
              ? 'Còn $waiting dòng kiểm kê Chờ đồng bộ. Các dòng này vẫn được giữ trên máy và chỉ được '
                    'gửi khi bạn đăng nhập lại trên máy này.'
              : 'Máy này sẽ cần đăng nhập lại bằng mật khẩu.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Huỷ')),
          TextButton(onPressed: () => Navigator.pop(context, true), child: const Text('Đăng xuất')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await widget.session.logout();
    } on Object {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Cần có mạng để đăng xuất. Thử lại khi có kết nối.')));
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _inv,
      builder: (context, _) => Scaffold(
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AppHeader(
              inventory: true,
              section: 'Kiểm kê tài sản',
              title: 'Biên bản kiểm kê',
              actions: [
                SyncStatusButton(inventory: _inv),
                ?widget.updateAction,
                HeaderIconButton(icon: Icons.person_outline, tooltip: 'Tài khoản', onPressed: _accountMenu),
              ],
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(12, 15, 12, 24),
                children: [_infoCard(), ..._documents()],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _infoCard() {
    final master = _inv.master;
    final plantCode = _inv.plant;
    final plant = plantCode == null ? null : master?.plant(plantCode);
    final period = _inv.period;
    return KkCard(
      icon: Icons.assignment_turned_in_outlined,
      title: const CardTitle('Thông tin kiểm kê'),
      trailing: Padding(
        padding: const EdgeInsets.only(right: 10),
        child: Semantics(
          button: true,
          label: 'Kỳ kiểm kê ${period.label}, chạm để chọn kỳ khác',
          excludeSemantics: true,
          child: Material(
            color: const Color(0xFFEEF0FF),
            shape: const StadiumBorder(side: BorderSide(color: Color(0xFF9695CF))),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: _inv.searching ? null : _choosePeriod,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 6, 8, 6),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Text('Kỳ ', style: TextStyle(fontSize: 12.5, color: Kk.ink)),
                    Text(
                      period.label,
                      style: const TextStyle(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                        color: Color(0xFF1E3A8A),
                        fontFeatures: Kk.tabular,
                      ),
                    ),
                    const SizedBox(width: 2),
                    const Icon(Icons.keyboard_arrow_down, size: 18, color: Color(0xFF1E3A8A)),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 15, 12, 4),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (_inv.masterMessage case final message?) ...[
              KkBanner(kind: BannerKind.error, text: message.text),
              Align(
                alignment: Alignment.centerRight,
                child: TextAction(
                  icon: Icons.refresh,
                  label: 'Thử lại',
                  busy: _inv.masterLoading,
                  busyLabel: 'Đang đọc…',
                  onPressed: _inv.loadMaster,
                ),
              ),
              const SizedBox(height: 14),
            ],
            SheetField(
              label: 'Nhà máy',
              enabled: master != null,
              onTap: _choosePlant,
              child: plantCode == null
                  ? Text(
                      master == null && _inv.masterLoading ? 'Đang tải danh mục…' : 'Chọn nhà máy',
                      style: placeholderStyle,
                    )
                  : Row(
                      children: [
                        Text(plantCode, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            plant?.name ?? '',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500),
                          ),
                        ),
                      ],
                    ),
            ),
            const SizedBox(height: 2),
            // The data file of the chosen plant and period, and the button that reads it.
            Row(
              children: [
                const Icon(Icons.insert_drive_file_outlined, size: 18, color: Kk.muted2),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    plantCode == null ? '' : dataFileName(plantCode, period).replaceFirst(RegExp(r'\.xlsx$'), ''),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, fontFeatures: Kk.tabular),
                  ),
                ),
                const SizedBox(width: 10),
                _syncButton(),
              ],
            ),
          ],
        ),
      ),
    );
  }

  /// Reads the documents of the chosen plant and period. Busy and locked while a read is out.
  Widget _syncButton() {
    final busy = _inv.searching;
    return Semantics(
      button: true,
      enabled: !busy,
      label: busy ? 'Đang đồng bộ chứng từ' : 'Đồng bộ chứng từ',
      excludeSemantics: true,
      child: Tooltip(
        message: 'Đồng bộ chứng từ',
        child: Material(
          color: Colors.transparent,
          shape: const CircleBorder(),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: busy ? null : _inv.search,
            child: SizedBox(
              width: 40,
              height: 40,
              child: Center(
                child: busy
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2.2, color: Kk.primary),
                      )
                    : const Icon(Icons.sync, size: 22, color: Kk.primary),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// The messages of the last read and its documents, one card each, straight under the
  /// information card.
  List<Widget> _documents() {
    final data = _inv.data;
    final message = _inv.searchMessage;
    final documents = data?.book.documents ?? const <String>[];
    // Nothing is listed while a search is out: see [_open].
    final showList = _inv.searched && !_inv.searching && data != null && !data.dataCreated;
    return [
      if (message != null) ...[
        const SizedBox(height: 12),
        KkBanner(kind: _bannerKind(message.kind), text: message.text),
      ],
      if (showList && documents.isEmpty) ...[
        const SizedBox(height: 12),
        _DashedBox(text: 'Nhà máy ${_inv.plant} chưa có chứng từ trong kỳ ${_inv.dataPeriod.label}.'),
      ] else if (showList)
        for (final d in documents) ...[
          const SizedBox(height: 12),
          _VoucherCard(view: data.book.document(d), onOpen: (bp) => _open(d, bp)),
        ],
    ];
  }
}

BannerKind _bannerKind(MessageKind kind) => switch (kind) {
  MessageKind.error => BannerKind.error,
  MessageKind.warning => BannerKind.warning,
  MessageKind.info => BannerKind.info,
  MessageKind.success => BannerKind.success,
};

class _DashedBox extends StatelessWidget {
  const _DashedBox({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      painter: _DashPainter(),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 18, horizontal: 12),
        child: Text(
          text,
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 14, height: 20 / 14, color: Kk.muted2),
        ),
      ),
    );
  }
}

class _DashPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final path = Path()..addRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(10)).deflate(.75));
    final paint = Paint()
      ..color = Kk.fieldBorder
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.5;
    for (final metric in path.computeMetrics()) {
      for (var d = 0.0; d < metric.length; d += 9) {
        canvas.drawPath(metric.extractPath(d, d + 5), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_DashPainter oldDelegate) => false;
}

class _VoucherCard extends StatelessWidget {
  const _VoucherCard({required this.view, required this.onOpen});

  final DocumentView view;
  final void Function(Department? department) onOpen;

  @override
  Widget build(BuildContext context) {
    final progress = view.progress();
    final palette = progressPalette(progress.state);
    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: Kk.border),
        borderRadius: BorderRadius.circular(12),
      ),
      clipBehavior: Clip.antiAlias,
      child: Material(
        color: Colors.white,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Semantics(
              button: true,
              label: 'Mở tất cả bộ phận của chứng từ ${view.document}',
              child: InkWell(
                onTap: () => onOpen(null),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Ink(
                      color: const Color(0xFFF5F7FC),
                      padding: const EdgeInsets.fromLTRB(10, 8, 10, 8),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              view.document,
                              style: const TextStyle(
                                fontSize: 16,
                                height: 22 / 16,
                                fontWeight: FontWeight.w700,
                                fontFeatures: Kk.tabular,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          KkChip(label: progressLabel(progress.state), palette: palette, size: ChipSize.kk01),
                        ],
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Row(
                            children: [
                              _Ring(percent: progress.percent, color: progressRing(progress.state)),
                              const SizedBox(width: 14),
                              Expanded(
                                child: DefaultTextStyle.merge(
                                  style: const TextStyle(
                                    fontSize: 13.5,
                                    height: 20 / 13.5,
                                    color: Kk.muted2,
                                    fontFeatures: Kk.tabular,
                                  ),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text.rich(
                                        TextSpan(
                                          text: 'Đã kiểm ',
                                          children: [
                                            TextSpan(
                                              text: '${progress.counted}',
                                              style: const TextStyle(
                                                fontSize: 16,
                                                fontWeight: FontWeight.w600,
                                                color: Kk.ink,
                                              ),
                                            ),
                                            TextSpan(text: ' / ${progress.total}'),
                                          ],
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text.rich(
                                        TextSpan(
                                          text: 'Còn lại ',
                                          children: [
                                            TextSpan(
                                              text: '${progress.remaining}',
                                              style: const TextStyle(
                                                fontSize: 16,
                                                fontWeight: FontWeight.w600,
                                                color: Kk.orange,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
            for (final bp in view.departments) _departmentRow(bp),
          ],
        ),
      ),
    );
  }

  Widget _departmentRow(Department bp) {
    final p = view.progress(bp);
    final palette = progressPalette(p.state);
    final done = p.state == DocumentState.done;
    return InkWell(
      onTap: () => onOpen(bp),
      child: Container(
        constraints: const BoxConstraints(minHeight: 56),
        padding: const EdgeInsets.fromLTRB(10, 6, 6, 6),
        decoration: const BoxDecoration(
          border: Border(top: BorderSide(color: Kk.borderRow)),
        ),
        child: Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    bp.name.isEmpty ? bp.code : bp.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 15, height: 21 / 15, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'BP ${bp.code} · ${p.counted}/${p.total}',
                    style: const TextStyle(fontSize: 13, height: 18 / 13, color: Kk.muted2, fontFeatures: Kk.tabular),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 10),
            Icon(palette.icon, size: 16, color: palette.fg),
            const SizedBox(width: 4),
            Text(
              done ? 'Xong' : 'Còn ${p.remaining}',
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: palette.fg),
            ),
            const SizedBox(width: 6),
            const Icon(Icons.chevron_right, size: 20, color: Kk.muted5),
          ],
        ),
      ),
    );
  }
}

class _Ring extends StatelessWidget {
  const _Ring({required this.percent, required this.color});

  final int percent;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 48,
      height: 48,
      child: Stack(
        alignment: Alignment.center,
        children: [
          SizedBox(
            width: 42,
            height: 42,
            child: CircularProgressIndicator(
              value: percent / 100,
              strokeWidth: 5,
              strokeCap: StrokeCap.round,
              backgroundColor: Kk.borderInner,
              color: color,
            ),
          ),
          Text(
            '$percent%',
            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, fontFeatures: Kk.tabular),
          ),
        ],
      ),
    );
  }
}
