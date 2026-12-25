import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The identifier and password a user asked this device to remember ("Nhớ mật khẩu").
typedef SavedLogin = ({String identifier, String password});

/// Opt-in copy of the sign-in details, so a session that ended on the server (revoked,
/// expired) can be replaced without typing the password again. Nothing is kept unless the
/// user ticked the box, and signing out by hand removes it.
abstract interface class SavedLoginStore {
  Future<SavedLogin?> read();
  Future<void> write(SavedLogin login);
  Future<void> clear();
}

/// Android Keystore or iOS Keychain, like the session. Never SharedPreferences, a file or
/// SQLite, and never a log line.
class SecureSavedLoginStore implements SavedLoginStore {
  SecureSavedLoginStore([FlutterSecureStorage? storage])
    : _storage =
          storage ??
          const FlutterSecureStorage(
            aOptions: AndroidOptions(),
            // This device only: the password must not follow a Keychain backup to another phone.
            iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device),
          );

  static const _key = 'casla.saved_login';
  final FlutterSecureStorage _storage;

  @override
  Future<SavedLogin?> read() async {
    final raw = await _storage.read(key: _key);
    if (raw == null) return null;
    try {
      final json = jsonDecode(raw) as Map<String, dynamic>;
      return (identifier: json['identifier'] as String, password: json['password'] as String);
    } on Object {
      // Unreadable entry: forget it rather than fail on every visit to the sign-in screen.
      await _storage.delete(key: _key);
      return null;
    }
  }

  @override
  Future<void> write(SavedLogin login) =>
      _storage.write(key: _key, value: jsonEncode({'identifier': login.identifier, 'password': login.password}));

  @override
  Future<void> clear() => _storage.delete(key: _key);
}

class MemorySavedLoginStore implements SavedLoginStore {
  MemorySavedLoginStore([this.login]);

  SavedLogin? login;

  @override
  Future<SavedLogin?> read() async => login;

  @override
  Future<void> write(SavedLogin login) async => this.login = login;

  @override
  Future<void> clear() async => login = null;
}
