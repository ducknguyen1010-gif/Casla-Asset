import 'package:flutter/material.dart';

import '../../inventory/controller.dart';
import '../widgets.dart';

/// Header icon shown while rows wait on this device ("Chờ đồng bộ", FS CKK field 17). Tapping it
/// sends them now.
class SyncStatusButton extends StatefulWidget {
  const SyncStatusButton({super.key, required this.inventory});

  final InventoryController inventory;

  @override
  State<SyncStatusButton> createState() => _SyncStatusButtonState();
}

class _SyncStatusButtonState extends State<SyncStatusButton> {
  bool _busy = false;

  Future<void> _push() async {
    setState(() => _busy = true);
    final outcome = await widget.inventory.pushNow();
    if (!mounted) return;
    setState(() => _busy = false);
    // The session ended meanwhile: the sign-in screen is on its way, and nothing was sent.
    if (outcome == null) return;
    final text = pushOutcomeMessage(outcome, reportFile: 'BBKK');
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.inventory,
      builder: (context, _) {
        final pending = widget.inventory.pending;
        if (pending == 0 && !_busy) return const SizedBox.shrink();
        return HeaderIconButton(
          icon: Icons.cloud_upload_outlined,
          tooltip: '$pending dòng chờ đồng bộ. Đồng bộ ngay',
          onPressed: _busy ? null : _push,
          badge: Text('$pending'),
        );
      },
    );
  }
}
