import 'package:casla_asset/src/inventory/qr.dart';
import 'package:casla_asset/src/ui/inventory/scanner.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

/// Point the Android back camera at the portal label, or launch the emulator
/// with `-camera-back imagefile:<path>`. No credentials or inventory writes.
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('read the Portal label through the inventory camera', (tester) async {
    const code = String.fromEnvironment('QR_ASSET');
    const department = String.fromEnvironment('QR_DEPARTMENT');
    const name = String.fromEnvironment('QR_NAME');
    expect(code, isNotEmpty);
    String? raw;
    await tester.pumpWidget(const MaterialApp(home: Scaffold()));
    final ready = DateTime.now().add(const Duration(seconds: 25));
    while (tester.view.physicalSize.isEmpty && DateTime.now().isBefore(ready)) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    expect(tester.view.physicalSize.isEmpty, isFalse);
    final scan = openCameraScanner(tester.element(find.byType(Scaffold)));
    scan.then((result) {
      raw = result;
    });
    final deadline = DateTime.now().add(const Duration(seconds: 60));
    while (raw == null && DateTime.now().isBefore(deadline)) {
      await tester.pump(const Duration(milliseconds: 150));
    }
    expect(raw, isNotNull, reason: 'The camera did not detect the label');
    final asset = parseAssetQr(raw!);
    expect(asset?.assetCode, code);
    if (department.isNotEmpty) expect(asset?.departmentCode, department);
    if (name.isNotEmpty) expect(asset?.assetName, name);
    debugPrint('PORTAL_QR_CAMERA_OK');
    await tester.pumpWidget(const SizedBox());
  });
}
