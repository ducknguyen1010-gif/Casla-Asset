import 'package:flutter/material.dart';

import '../update/update_checker.dart';
import 'theme.dart';
import 'widgets.dart';

List<String> _noteLines(String notes) => notes
    .split('\n')
    .map((line) => line.replaceFirst(RegExp(r'^\s*[-*•]\s*'), '').trim())
    .where((line) => line.isNotEmpty)
    .toList();

class _Notes extends StatelessWidget {
  const _Notes(this.notes);

  final String notes;

  @override
  Widget build(BuildContext context) {
    final lines = _noteLines(notes);
    if (lines.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final line in lines)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('•  ', style: TextStyle(color: AppColors.muted)),
                Expanded(
                  child: Text(line, style: const TextStyle(color: AppColors.body, height: 1.4)),
                ),
              ],
            ),
          ),
      ],
    );
  }
}

class _UpdateButton extends StatefulWidget {
  const _UpdateButton({required this.checker, this.onOpened});

  final UpdateChecker checker;
  final VoidCallback? onOpened;

  @override
  State<_UpdateButton> createState() => _UpdateButtonState();
}

class _UpdateButtonState extends State<_UpdateButton> {
  bool _opening = false;
  bool _failed = false;

  Future<void> _open() async {
    if (_opening) return;
    setState(() {
      _opening = true;
      _failed = false;
    });
    final opened = await widget.checker.openDownload();
    if (!mounted) return;
    setState(() {
      _opening = false;
      _failed = !opened;
    });
    if (opened) widget.onOpened?.call();
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'Trình duyệt sẽ tải tệp APK. Tải xong, hãy mở tệp và chọn Cập nhật.',
          style: TextStyle(color: AppColors.body, height: 1.4),
        ),
        const SizedBox(height: 12),
        FilledButton.icon(
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
          onPressed: _opening ? null : _open,
          icon: const Icon(Icons.open_in_new),
          label: const Text('Cập nhật'),
        ),
        if (_failed) ...[
          const SizedBox(height: 8),
          const Text('Không mở được trình duyệt. Hãy sao chép liên kết này và mở bằng Chrome.'),
          SelectableText(widget.checker.downloadUrl.toString()),
        ],
      ],
    );
  }
}

/// Shown instead of the whole app while the installed build is below the server's minimum.
/// Rows waiting in the queue stay on the device and go out after the update.
class UpdateRequiredScreen extends StatelessWidget {
  const UpdateRequiredScreen({super.key, required this.update, required this.checker, required this.onRetry});

  final AppUpdate update;
  final UpdateChecker checker;

  /// Asks the server again, for someone who has just been told the block was lifted.
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      body: Column(
        children: [
          const AppHeader(section: 'CASLA Kiểm kê', title: 'Cần cập nhật ứng dụng'),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                Text(
                  'Bản đang cài đã cũ và không còn dùng được. Hãy cài bản ${update.version} để tiếp tục.',
                  style: const TextStyle(fontSize: 16, color: AppColors.heading, height: 1.4),
                ),
                const SizedBox(height: 8),
                const Text(
                  'Dữ liệu trên máy, kể cả các dòng đang chờ đồng bộ, được giữ nguyên sau khi cập nhật.',
                  style: TextStyle(color: AppColors.body, height: 1.4),
                ),
                const SizedBox(height: 12),
                _Notes(update.notes),
                const SizedBox(height: 24),
                _UpdateButton(checker: checker),
                const SizedBox(height: 8),
                TextButton(
                  style: TextButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  onPressed: onRetry,
                  child: const Text('Tôi đã cập nhật, kiểm tra lại'),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// The prompt for an update the user may postpone.
Future<void> showUpdateDialog(BuildContext context, AppUpdate update, UpdateChecker checker) {
  return showDialog<void>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text('Có bản mới ${update.version}'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Cập nhật để có các sửa lỗi và cải tiến mới nhất. Dữ liệu trên máy được giữ nguyên.'),
            _Notes(update.notes),
            const SizedBox(height: 16),
            _UpdateButton(
              checker: checker,
              onOpened: () {
                if (dialogContext.mounted && ModalRoute.of(dialogContext)?.isCurrent == true) {
                  Navigator.of(dialogContext).pop();
                }
              },
            ),
          ],
        ),
      ),
      actions: [TextButton(onPressed: () => Navigator.of(dialogContext).pop(), child: const Text('Để sau'))],
    ),
  );
}
