import 'package:casla_asset/src/ui/inventory/kit.dart';
import 'package:casla_asset/src/ui/inventory/scan_focus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

/// A square code of side [half] * 2 around [center], in image coordinates.
Barcode code(String text, Offset center, {double half = 40}) => Barcode(
  rawValue: text,
  size: Size(half * 2, half * 2),
  corners: [
    center + Offset(-half, -half),
    center + Offset(half, -half),
    center + Offset(half, half),
    center + Offset(-half, half),
  ],
);

Offset centre(List<Offset> quad) => quad.reduce((a, b) => a + b) / quad.length.toDouble();

void main() {
  group('geometry', () {
    test('maps the image centre to the view centre with cover overflow', () {
      final out = cornersOnScreen(
        const [Offset(360, 640), Offset.zero],
        imageSize: const Size(720, 1280),
        viewSize: const Size(400, 800),
      );
      expect(out[0].dx, closeTo(200, 0.01));
      expect(out[0].dy, closeTo(400, 0.01));
      expect(out[1].dx, closeTo(-25, 0.01));
      expect(out[1].dy, closeTo(0, 0.01));
    });

    test('flips the image size in landscape', () {
      final out = cornersOnScreen(
        const [Offset(360, 640)],
        imageSize: const Size(1280, 720),
        viewSize: const Size(800, 400),
        landscape: true,
      );
      // Flipped to 720×1280 then covered into 800×400: ratio 1.111, so the centre of the
      // flipped image, (360, 640), lands at (400, 711.1) - overflow (0, 511.1): the view centre.
      expect(out.single.dx, closeTo(400, 0.01));
      expect(out.single.dy, closeTo(200, 0.01));
    });

    test('orders a label read upside down from the top left', () {
      expect(orderFromTopLeft(const [Offset(100, 100), Offset(0, 100), Offset(0, 0), Offset(100, 0)]), const [
        Offset(0, 0),
        Offset(100, 0),
        Offset(100, 100),
        Offset(0, 100),
      ]);
    });

    test('picks the label nearest the centre and returns its text', () {
      final capture = BarcodeCapture(
        size: const Size(720, 1280),
        barcodes: [code('A', const Offset(100, 100)), code('B', const Offset(360, 640))],
      );
      final target = pickTarget(capture, const Size(400, 800))!;
      expect(target.text, 'B');
      expect(centre(target.quad!).dx, closeTo(200, 1));
      expect(centre(target.quad!).dy, closeTo(400, 1));
    });

    test('ignores codes without text, keeps one without corners', () {
      final capture = BarcodeCapture(
        size: const Size(720, 1280),
        barcodes: [
          code('', const Offset(360, 640)),
          const Barcode(rawValue: 'C'),
        ],
      );
      final target = pickTarget(capture, const Size(400, 800))!;
      expect(target.text, 'C');
      expect(target.quad, isNull);

      expect(
        pickTarget(
          BarcodeCapture(size: const Size(720, 1280), barcodes: [code('', const Offset(360, 640))]),
          const Size(400, 800),
        ),
        isNull,
      );
    });

    test('a code with corners wins over one without, wherever it is', () {
      final capture = BarcodeCapture(
        size: const Size(720, 1280),
        barcodes: [
          const Barcode(rawValue: 'C'),
          code('A', const Offset(100, 100)),
        ],
      );
      expect(pickTarget(capture, const Size(400, 800))!.text, 'A');
    });
  });

  group('overlay', () {
    const frame = Rect.fromLTWH(75, 275, 250, 250);
    final frameCorners = [frame.topLeft, frame.topRight, frame.bottomRight, frame.bottomLeft];
    const label = [Offset(150, 380), Offset(250, 390), Offset(240, 490), Offset(140, 480)];

    Future<void> pump(WidgetTester tester, {List<Offset>? target, required bool locked}) => tester.pumpWidget(
      Directionality(
        textDirection: TextDirection.ltr,
        child: SizedBox(
          width: 400,
          height: 800,
          child: ScanFocusOverlay(frame: frame, target: target, locked: locked),
        ),
      ),
    );

    ScanFocusPainter painter(WidgetTester tester) => tester
        .widgetList<CustomPaint>(find.byType(CustomPaint))
        .map((p) => p.painter)
        .whereType<ScanFocusPainter>()
        .single;

    void expectPoints(List<Offset> actual, List<Offset> expected) {
      expect(actual, hasLength(4));
      for (var i = 0; i < 4; i++) {
        expect((actual[i] - expected[i]).distance, lessThan(0.01), reason: 'point $i');
      }
    }

    testWidgets('searching shows white brackets on the frame and a sweep', (tester) async {
      await pump(tester, locked: false);
      final p = painter(tester);
      expectPoints(p.points, frameCorners);
      expect(p.color, Colors.white);
      expect(p.sweep, isNotNull);
    });

    testWidgets('locked moves the brackets onto the label in green', (tester) async {
      await pump(tester, locked: false);
      await pump(tester, target: label, locked: true);
      await tester.pump(scanLockDuration);
      final p = painter(tester);
      expectPoints(p.points, label);
      expect(p.color, Kk.green);
      expect(p.sweep, isNull);
    });

    testWidgets('locked without corners turns the frame green', (tester) async {
      await pump(tester, locked: false);
      await pump(tester, locked: true);
      await tester.pump(scanLockDuration);
      final p = painter(tester);
      expectPoints(p.points, frameCorners);
      expect(p.color, Kk.green);
    });
  });
}
