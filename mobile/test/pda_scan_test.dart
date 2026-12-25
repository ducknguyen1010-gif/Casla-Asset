import 'package:casla_asset/src/inventory/qr.dart';
import 'package:casla_asset/src/ui/inventory/scanner.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> typeScan(WidgetTester tester, String text) async {
  for (final ch in text.split('')) {
    if (ch == '\n') {
      await simulateKeyDownEvent(LogicalKeyboardKey.enter);
      await simulateKeyUpEvent(LogicalKeyboardKey.enter);
    } else {
      await simulateKeyDownEvent(LogicalKeyboardKey.keyA, character: ch);
      await simulateKeyUpEvent(LogicalKeyboardKey.keyA);
    }
  }
}

void main() {
  testWidgets('a keyboard-mode PDA read spans lines and ends when keys stop', (tester) async {
    final reads = <String>[];
    await tester.pumpWidget(MaterialApp(home: PdaScanListener(onScan: reads.add, child: const SizedBox())));

    await typeScan(tester, 'Ma TS: A2\nMa BP: 671101041\n');
    expect(reads, isEmpty);
    await tester.pump(const Duration(milliseconds: 200));
    expect(reads, ['Ma TS: A2\nMa BP: 671101041\n']);

    await typeScan(tester, 'Ma TS: A3\nMa BP: 1');
    await tester.pump(const Duration(milliseconds: 200));
    expect(reads.last, 'Ma TS: A3\nMa BP: 1');
  });

  testWidgets('a printed label typed by a keyboard-mode PDA is read as an asset', (tester) async {
    final reads = <String>[];
    await tester.pumpWidget(MaterialApp(home: PdaScanListener(onScan: reads.add, child: const SizedBox())));

    // The label of the Gen QR file (sample of 2026-12-09), with its padding spaces.
    await typeScan(
      tester,
      'Mã CT: 6710\nMã TS: 10000000-0\nTên TS: Máy dán túi vải PP không dệt model: ZW-FMF600- Zhengwei; HD 0002849\n'
      'Mã BP: 671101021\nBP Sử dụng: Xưởng Kéo sợi quai\nNgày đưa vào sử dụng: 31/03/2020      ',
    );
    await tester.pump(const Duration(milliseconds: 200));
    expect(reads, hasLength(1));
    final qr = parseAssetQr(reads.single)!;
    expect(qr.assetCode, '10000000-0');
    expect(qr.departmentCode, '671101021');
    expect(qr.departmentName, 'Xưởng Kéo sợi quai');
  });

  testWidgets('keys go to a focused text field instead', (tester) async {
    final reads = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: PdaScanListener(onScan: reads.add, child: const TextField(autofocus: true))),
      ),
    );
    await tester.pump();
    await typeScan(tester, 'abc');
    await tester.pump(const Duration(milliseconds: 200));
    expect(reads, isEmpty);
  });
}
