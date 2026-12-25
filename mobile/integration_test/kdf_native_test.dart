// Runs on a device or emulator: checks the native PBKDF2 (Android SecretKeyFactory, iOS
// CommonCrypto) against the shared vectors.
//   flutter test integration_test/kdf_native_test.dart -d <device>

import 'dart:convert';

import 'package:casla_asset/src/auth/kdf.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import 'kdf_vectors.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  final shared = jsonDecode(kdfVectorsJson) as Map<String, dynamic>;
  final vectors = (shared['vectors'] as List).cast<Map<String, dynamic>>();
  final kdf = Kdf();

  for (final (i, v) in vectors.indexed) {
    testWidgets('native vector $i${v['note'] != null ? ' (${v['note']})' : ''}', (tester) async {
      final watch = Stopwatch()..start();
      final dk = await kdf.deriveDk(v['password'] as String, v['salt'] as String, v['iterations'] as int);
      // Printed so the time per hash on real hardware shows up in the run log.
      // ignore: avoid_print
      print('vector $i: ${v['iterations']} iterations in ${watch.elapsedMilliseconds} ms');
      expect(dk, v['dk']);
    });
  }
}
