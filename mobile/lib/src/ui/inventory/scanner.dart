import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../../platform/browser.dart';
import 'scan_focus.dart';

/// Opens a scanner and returns the text read, or null when the user backs out.
typedef ScannerLauncher = Future<String?> Function(BuildContext context);

/// Full-screen camera scan (FS KK field 4).
Future<String?> openCameraScanner(BuildContext context) =>
    Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => const _CameraScanPage()));

class _CameraScanPage extends StatefulWidget {
  const _CameraScanPage();

  @override
  State<_CameraScanPage> createState() => _CameraScanPageState();
}

class _CameraScanPageState extends State<_CameraScanPage> {
  final _controller = MobileScannerController(formats: const [BarcodeFormat.qrCode]);
  bool _done = false;

  /// Size of the camera preview, from the last layout.
  Size _view = Size.zero;

  /// Corners on screen of the label caught, once [_done]; null when the camera gave none.
  List<Offset>? _target;

  /// Closes the screen after the label has been shown locked; cancelled if the user leaves first.
  Timer? _close;

  /// In a browser: the zoom levels of the camera, and the one in use. Empty where the browser
  /// cannot zoom, and always in the installed app, whose camera focuses close by itself.
  List<double> _zoomSteps = const [];
  double _zoom = 1;
  bool _tuned = false;

  @override
  void initState() {
    super.initState();
    if (kIsWeb) _controller.addListener(_tuneWhenRunning);
  }

  /// Once the browser's camera runs: zoom in, so the user holds the phone far enough from the
  /// label for the lens to focus. A phone close enough for a small QR to fill the frame at 1x
  /// is inside the shortest distance its lens can focus at.
  Future<void> _tuneWhenRunning() async {
    if (_tuned || !_controller.value.isRunning) return;
    _tuned = true;
    final steps = await cameraZoomSteps();
    if (!mounted || steps.length < 2) return;
    final wanted = steps[1];
    final applied = await setCameraZoom(wanted);
    if (!mounted) return;
    setState(() {
      _zoomSteps = steps;
      if (applied) _zoom = wanted;
    });
  }

  Future<void> _nextZoom() async {
    final at = _zoomSteps.indexOf(_zoom);
    final next = _zoomSteps[(at + 1) % _zoomSteps.length];
    if (await setCameraZoom(next) && mounted) setState(() => _zoom = next);
  }

  void _onDetect(BarcodeCapture capture) {
    if (_done || _view.isEmpty) return;
    final orientation = _controller.value.deviceOrientation;
    final target = pickTarget(
      capture,
      _view,
      landscape: orientation == DeviceOrientation.landscapeLeft || orientation == DeviceOrientation.landscapeRight,
    );
    if (target == null) return;
    _done = true;
    HapticFeedback.mediumImpact();
    if (MediaQuery.of(context).disableAnimations) {
      Navigator.of(context).pop(target.text);
      return;
    }
    setState(() => _target = target.quad);
    _close = Timer(scanLockDuration + scanHoldDuration, () {
      if (mounted) Navigator.of(context).pop(target.text);
    });
  }

  @override
  void dispose() {
    _close?.cancel();
    if (kIsWeb) _controller.removeListener(_tuneWhenRunning);
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: const Text('Quét QR tài sản'),
        actions: [
          IconButton(
            tooltip: 'Bật / tắt đèn',
            onPressed: _controller.toggleTorch,
            icon: const Icon(Icons.flashlight_on_outlined),
          ),
        ],
      ),
      body: LayoutBuilder(
        builder: (context, constraints) {
          _view = constraints.biggest;
          final frame = Rect.fromCenter(center: _view.center(Offset.zero), width: 250, height: 250);
          return Stack(
            fit: StackFit.expand,
            children: [
              MobileScanner(
                controller: _controller,
                onDetect: _onDetect,
                errorBuilder: (context, error) => _CameraError(error: error),
              ),
              // The frame and the hint only make sense over a working camera; the error text replaces them.
              ValueListenableBuilder(
                valueListenable: _controller,
                builder: (context, state, _) => state.error != null
                    ? const SizedBox.shrink()
                    : Stack(
                        fit: StackFit.expand,
                        children: [
                          ScanFocusOverlay(frame: frame, target: _target, locked: _done),
                          // In a browser a tap asks the lens to focus again.
                          if (kIsWeb) GestureDetector(behavior: HitTestBehavior.translucent, onTap: refocusCamera),
                          Positioned(
                            left: 24,
                            right: 24,
                            bottom: 48,
                            child: Text(
                              kIsWeb
                                  ? 'Đưa mã QR vào khung. Nếu hình mờ, đưa máy ra xa tem khoảng 20 cm.'
                                  : 'Đưa mã QR trên tem tài sản vào khung',
                              textAlign: TextAlign.center,
                              style: const TextStyle(color: Colors.white, fontSize: 16),
                            ),
                          ),
                          if (_zoomSteps.length > 1)
                            Positioned(
                              left: 0,
                              right: 0,
                              bottom: 112,
                              child: Center(
                                child: Semantics(
                                  button: true,
                                  label: 'Đổi mức phóng to',
                                  child: Material(
                                    color: Colors.black54,
                                    shape: const StadiumBorder(side: BorderSide(color: Colors.white70)),
                                    child: InkWell(
                                      customBorder: const StadiumBorder(),
                                      onTap: _nextZoom,
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 12),
                                        child: Text(
                                          '${_zoom == _zoom.roundToDouble() ? _zoom.toInt() : _zoom.toStringAsFixed(1)}x',
                                          style: const TextStyle(
                                            color: Colors.white,
                                            fontSize: 16,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _CameraError extends StatelessWidget {
  const _CameraError({required this.error});

  final MobileScannerException error;

  @override
  Widget build(BuildContext context) {
    final text = error.errorCode == MobileScannerErrorCode.permissionDenied
        ? 'App chưa được cấp quyền dùng camera. Mở Cài đặt của máy để cấp quyền, hoặc dùng đầu đọc PDA.'
        : 'Không mở được camera. Hãy thử lại hoặc dùng đầu đọc PDA.';
    return ColoredBox(
      color: Colors.black,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(color: Colors.white, fontSize: 16),
          ),
        ),
      ),
    );
  }
}

/// Receives reads from a PDA's built-in scanner while [child] is on screen, in both output modes:
///  - broadcast: the native side forwards the scanner's intent (`vn.casla.asset/scans`);
///  - keyboard: the scanner types the text as key presses. A read is the burst of keys that ends
///    when no key comes for [idle]. The label spans several lines, so Enter is part of the text
///    and never ends a read. Keys go to a text field instead when one has focus.
class PdaScanListener extends StatefulWidget {
  const PdaScanListener({
    super.key,
    required this.onScan,
    required this.child,
    this.idle = const Duration(milliseconds: 150),
  });

  final ValueChanged<String> onScan;
  final Widget child;
  final Duration idle;

  static const channel = EventChannel('vn.casla.asset/scans');

  @override
  State<PdaScanListener> createState() => _PdaScanListenerState();
}

class _PdaScanListenerState extends State<PdaScanListener> {
  final _buffer = StringBuffer();
  Timer? _timer;
  StreamSubscription<Object?>? _broadcasts;

  @override
  void initState() {
    super.initState();
    HardwareKeyboard.instance.addHandler(_onKey);
    try {
      _broadcasts = PdaScanListener.channel.receiveBroadcastStream().listen((event) {
        if (event is String && event.trim().isNotEmpty) widget.onScan(event);
      }, onError: (Object _) {});
    } on MissingPluginException {
      // No native side (tests, other platforms).
    }
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_onKey);
    _timer?.cancel();
    _broadcasts?.cancel();
    super.dispose();
  }

  bool get _textFieldFocused {
    final context = FocusManager.instance.primaryFocus?.context;
    if (context == null) return false;
    return context.widget is EditableText || context.findAncestorWidgetOfExactType<EditableText>() != null;
  }

  bool _onKey(KeyEvent event) {
    if (!mounted || (ModalRoute.of(context)?.isCurrent ?? true) == false) return false;
    if (_textFieldFocused) return false;
    if (event is KeyUpEvent) return false;
    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.enter || key == LogicalKeyboardKey.numpadEnter) {
      _buffer.write('\n');
    } else if (key == LogicalKeyboardKey.tab) {
      _buffer.write('\t');
    } else {
      final text = event.character;
      if (text == null || text.isEmpty) return false;
      _buffer.write(text);
    }
    _timer?.cancel();
    _timer = Timer(widget.idle, _flush);
    return true;
  }

  void _flush() {
    final text = _buffer.toString();
    _buffer.clear();
    if (text.trim().isNotEmpty && mounted) widget.onScan(text);
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
