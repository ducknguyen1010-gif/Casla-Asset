import 'dart:typed_data';

import 'package:casla_asset/src/auth/kdf.dart';
import 'package:crypto/crypto.dart';

/// Reference PBKDF2-HMAC-SHA256 in pure Dart, for tests that run without a device.
class DartPbkdf2 implements Pbkdf2Backend {
  const DartPbkdf2();

  @override
  Future<Uint8List> pbkdf2Sha256(Uint8List password, Uint8List salt, int iterations, int length) async {
    final hmac = Hmac(sha256, password);
    final out = BytesBuilder();
    for (var block = 1; out.length < length; block++) {
      final first = Uint8List(salt.length + 4)
        ..setAll(0, salt)
        ..setAll(salt.length, [block >> 24 & 0xff, block >> 16 & 0xff, block >> 8 & 0xff, block & 0xff]);
      var u = hmac.convert(first).bytes;
      final t = Uint8List.fromList(u);
      for (var i = 1; i < iterations; i++) {
        u = hmac.convert(u).bytes;
        for (var j = 0; j < t.length; j++) {
          t[j] ^= u[j];
        }
      }
      out.add(t);
    }
    return Uint8List.fromList(out.takeBytes().sublist(0, length));
  }
}

/// Instant stand-in for widget and client tests where the hash value does not matter.
class FakePbkdf2 implements Pbkdf2Backend {
  const FakePbkdf2();

  @override
  Future<Uint8List> pbkdf2Sha256(Uint8List password, Uint8List salt, int iterations, int length) async {
    return Uint8List.fromList(sha256.convert([...password, ...salt]).bytes.sublist(0, length));
  }
}
