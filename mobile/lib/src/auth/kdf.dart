// Password hashing happens on the device, because the Worker's CPU budget is too small for
// a slow KDF. The server only ever receives the derived key.
//
// Every client must produce the same key for the same input. The contract is:
//   dk = PBKDF2-HMAC-SHA256(UTF-8(NFC(password)), salt, iterations) -> 32 bytes
// and shared/kdf-test-vectors.json holds the vectors each client is tested against.

import 'dart:convert';
import 'dart:math';

import 'package:flutter/services.dart';
import 'package:unorm_dart/unorm_dart.dart' as unorm;

const int defaultIterations = 600000;
const int minPasswordLength = 4;
const int _saltBytes = 16;
const int _dkBytes = 32;

/// The raw PBKDF2-HMAC-SHA256 primitive. The app uses the platform's native code; tests
/// substitute a pure-Dart one.
abstract interface class Pbkdf2Backend {
  Future<Uint8List> pbkdf2Sha256(Uint8List password, Uint8List salt, int iterations, int length);
}

/// Android `SecretKeyFactory` or iOS CommonCrypto, via a method channel. A pure-Dart
/// PBKDF2 is several times slower and would keep the user waiting.
class NativePbkdf2 implements Pbkdf2Backend {
  const NativePbkdf2();

  static const _channel = MethodChannel('vn.casla.asset/native');

  @override
  Future<Uint8List> pbkdf2Sha256(Uint8List password, Uint8List salt, int iterations, int length) async {
    final dk = await _channel.invokeMethod<Uint8List>('pbkdf2', {
      'password': password,
      'salt': salt,
      'iterations': iterations,
      'length': length,
    });
    if (dk == null || dk.length != length) {
      throw StateError('Native PBKDF2 returned an unexpected result');
    }
    return dk;
  }
}

String toBase64Url(List<int> bytes) => base64Url.encode(bytes).replaceAll('=', '');

Uint8List fromBase64Url(String value) => base64Url.decode(base64Url.normalize(value));

/// Length as the user sees it: characters of the NFC form, not UTF-16 code units.
int passwordLength(String password) => unorm.nfc(password).runes.length;

/// Whether two inputs are the same password to the server: the KDF hashes the NFC form, so
/// "ệ" typed as one character or as "e" with two marks is one password.
bool samePassword(String a, String b) => unorm.nfc(a) == unorm.nfc(b);

class Credential {
  const Credential({required this.salt, required this.dk, required this.iterations});

  final String salt;
  final String dk;
  final int iterations;
}

class Kdf {
  Kdf({this._backend = const NativePbkdf2(), Random? random}) : _random = random ?? Random.secure();

  final Pbkdf2Backend _backend;
  final Random _random;

  Future<String> deriveDk(String password, String salt, int iterations) async {
    final bytes = Uint8List.fromList(utf8.encode(unorm.nfc(password)));
    try {
      final dk = await _backend.pbkdf2Sha256(bytes, fromBase64Url(salt), iterations, _dkBytes);
      return toBase64Url(dk);
    } finally {
      bytes.fillRange(0, bytes.length, 0);
    }
  }

  /// What the API expects whenever a password is being set: a fresh salt and its key.
  Future<Credential> newCredential(String password, {int iterations = defaultIterations}) async {
    final salt = toBase64Url(List<int>.generate(_saltBytes, (_) => _random.nextInt(256)));
    return Credential(salt: salt, dk: await deriveDk(password, salt, iterations), iterations: iterations);
  }
}
