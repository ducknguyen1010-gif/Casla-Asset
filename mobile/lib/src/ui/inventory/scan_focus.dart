import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'kit.dart';

/// How long the brackets take to reach the label, then how long they stay on it before the
/// camera screen closes: about half a second from detection to closing in all.
const scanLockDuration = Duration(milliseconds: 250);
const scanHoldDuration = Duration(milliseconds: 250);

/// The frame over the camera: white brackets and a sweeping line while searching; once
/// [locked], the brackets travel from [frame] to the label's corners ([target], clockwise from
/// the top left) and turn green. Without [target] they turn green where they are.
class ScanFocusOverlay extends StatefulWidget {
  const ScanFocusOverlay({super.key, required this.frame, this.target, required this.locked});

  final Rect frame;
  final List<Offset>? target;
  final bool locked;

  @override
  State<ScanFocusOverlay> createState() => _ScanFocusOverlayState();
}

class _ScanFocusOverlayState extends State<ScanFocusOverlay> with TickerProviderStateMixin {
  late final _sweep = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600));
  late final _lock = AnimationController(vsync: this, duration: scanLockDuration);

  @override
  void initState() {
    super.initState();
    if (widget.locked) {
      _lock.value = 1;
    } else {
      _sweep.repeat(reverse: true);
    }
  }

  @override
  void didUpdateWidget(ScanFocusOverlay old) {
    super.didUpdateWidget(old);
    if (widget.locked && !old.locked) {
      _sweep.stop();
      _lock.forward(from: 0);
    } else if (!widget.locked && old.locked) {
      _lock.value = 0;
      _sweep.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _sweep.dispose();
    _lock.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final f = widget.frame;
    final from = [f.topLeft, f.topRight, f.bottomRight, f.bottomLeft];
    final to = widget.target ?? from;
    return IgnorePointer(
      child: AnimatedBuilder(
        animation: Listenable.merge([_sweep, _lock]),
        builder: (context, _) {
          final t = Curves.easeOutCubic.transform(_lock.value);
          return CustomPaint(
            size: Size.infinite,
            painter: ScanFocusPainter(
              points: [for (var i = 0; i < 4; i++) Offset.lerp(from[i], to[i], t)!],
              color: Color.lerp(Colors.white, Kk.green, t)!,
              sweep: widget.locked ? null : _sweep.value,
            ),
          );
        },
      ),
    );
  }
}

/// Paints four corner brackets at [points] (clockwise from the top left) in [color], a light fill
/// once locked, and while searching a line at [sweep] (0 top, 1 bottom) across them.
class ScanFocusPainter extends CustomPainter {
  const ScanFocusPainter({required this.points, required this.color, this.sweep});

  final List<Offset> points;
  final Color color;

  /// Null once locked.
  final double? sweep;

  static const _maxArm = 28.0;

  @override
  void paint(Canvas canvas, Size size) {
    if (points.length != 4) return;
    final stroke = Paint()
      ..color = color
      ..strokeWidth = 4
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;
    if (sweep == null) {
      canvas.drawPath(Path()..addPolygon(points, true), Paint()..color = color.withValues(alpha: 0.18));
    }
    for (var i = 0; i < 4; i++) {
      final p = points[i];
      for (final n in [points[(i + 1) % 4], points[(i + 3) % 4]]) {
        final edge = n - p;
        if (edge.distance == 0) continue;
        final arm = (edge.distance * 0.2).clamp(0.0, _maxArm);
        canvas.drawLine(p, p + edge / edge.distance * arm, stroke);
      }
    }
    final s = sweep;
    if (s != null) {
      final box = Rect.fromPoints(points[0], points[2]);
      const inset = 12.0;
      final y = box.top + inset + (box.height - inset * 2) * s;
      final line = Rect.fromLTRB(box.left + inset, y - 1, box.right - inset, y + 1);
      canvas.drawRect(
        line,
        Paint()
          ..shader = LinearGradient(
            colors: [color.withValues(alpha: 0), color.withValues(alpha: 0.9), color.withValues(alpha: 0)],
          ).createShader(line),
      );
    }
  }

  @override
  bool shouldRepaint(ScanFocusPainter old) =>
      old.color != color || old.sweep != sweep || !listEquals(old.points, points);
}

/// Camera-space [corners] on the preview widget of [viewSize], which shows the camera image of
/// [imageSize] with `BoxFit.cover` (the default of `MobileScanner`). Same math as the library's
/// `BarcodePainter`, including the flipped image size in landscape.
List<Offset> cornersOnScreen(
  List<Offset> corners, {
  required Size imageSize,
  required Size viewSize,
  bool landscape = false,
}) {
  final image = landscape ? imageSize.flipped : imageSize;
  final ratios = ScanWindowUtils.calculateBoxFitRatio(boxFit: BoxFit.cover, cameraPreviewSize: image, size: viewSize);
  final dx = (image.width * ratios.widthRatio - viewSize.width) / 2;
  final dy = (image.height * ratios.heightRatio - viewSize.height) / 2;
  return [for (final c in corners) Offset(c.dx * ratios.widthRatio - dx, c.dy * ratios.heightRatio - dy)];
}

/// The four points of [quad] clockwise on screen, starting at the top left one. A label read
/// upside down or sideways reports its corners in its own order; brackets drawn in that order
/// would cross.
List<Offset> orderFromTopLeft(List<Offset> quad) {
  final c = quad.reduce((a, b) => a + b) / quad.length.toDouble();
  // Clockwise on screen (y grows downwards) is increasing angle.
  final sorted = [...quad]..sort((a, b) => (a - c).direction.compareTo((b - c).direction));
  var start = 0;
  for (var i = 1; i < sorted.length; i++) {
    if (sorted[i].dx + sorted[i].dy < sorted[start].dx + sorted[start].dy) start = i;
  }
  return [...sorted.sublist(start), ...sorted.sublist(0, start)];
}

/// The code the camera screen takes from [capture]: the one with text whose centre is nearest the
/// middle of the preview, so the label the user aims at wins. Codes without usable corners come
/// after all codes with corners and carry no [quad]. Null when no code has text.
({String text, List<Offset>? quad})? pickTarget(BarcodeCapture capture, Size viewSize, {bool landscape = false}) {
  final middle = viewSize.center(Offset.zero);
  ({String text, List<Offset>? quad})? best;
  var bestDistance = double.infinity;
  for (final code in capture.barcodes) {
    final text = code.rawValue;
    if (text == null || text.isEmpty) continue;
    List<Offset>? quad;
    if (code.corners.length >= 4 && !capture.size.isEmpty) {
      quad = orderFromTopLeft(
        cornersOnScreen(
          code.corners.take(4).toList(),
          imageSize: capture.size,
          viewSize: viewSize,
          landscape: landscape,
        ),
      );
    }
    final distance = quad == null ? double.maxFinite : ((quad.reduce((a, b) => a + b) / 4) - middle).distance;
    if (best == null || distance < bestDistance) {
      best = (text: text, quad: quad);
      bestDistance = distance;
    }
  }
  return best;
}
