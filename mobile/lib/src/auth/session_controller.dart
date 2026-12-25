import 'dart:async';

import 'package:flutter/foundation.dart';

import 'api_client.dart';
import 'models.dart';
import 'saved_login.dart';
import 'session_store.dart';

enum AuthStatus { starting, signedOut, mustChangePassword, signedIn }

/// Which screen the app shows, decided from the stored session and the server's answers.
class SessionController extends ChangeNotifier {
  SessionController({required this.api, required this._store, SavedLoginStore? savedLogin})
    : _savedLogin = savedLogin ?? MemorySavedLoginStore() {
    _subscriptions = [api.sessionEnded.listen((_) => _signOut(sessionExpired: true)), api.userChanged.listen(_setUser)];
  }

  final ApiClient api;
  final SessionStore _store;
  final SavedLoginStore _savedLogin;
  late final List<StreamSubscription<Object?>> _subscriptions;

  AuthStatus _status = AuthStatus.starting;
  User? _user;
  bool _sessionExpired = false;
  bool _passwordChangedNotice = false;

  AuthStatus get status => _status;
  User? get user => _user;

  /// True when the last sign-out came from the server (revoked, expired, account disabled).
  bool get sessionExpired => _sessionExpired;

  /// Right after the forced change of a temporary password: keep the confirmation on screen
  /// until the user moves on.
  bool get passwordChangedNotice => _passwordChangedNotice;

  void acknowledgePasswordChanged() {
    _passwordChangedNotice = false;
    notifyListeners();
  }

  /// Opens straight into the app from the stored session, so it works without network, then
  /// checks the session with the server in the background.
  Future<void> start() async {
    final stored = await _store.read();
    if (stored == null) {
      _status = AuthStatus.signedOut;
      notifyListeners();
      return;
    }
    _setUser(stored.user);
    unawaited(revalidate());
  }

  /// Asks the server for the current user. A revoked session ends through [ApiClient.sessionEnded];
  /// network errors, 5xx and quota errors leave everything as it is.
  Future<void> revalidate() async {
    if (_status != AuthStatus.signedIn && _status != AuthStatus.mustChangePassword) return;
    try {
      await api.me();
    } on ApiException {
      // Only session_invalid ends the session, and that arrives through the stream.
    } on NetworkException {
      // Offline: keep working with what is on the device.
    }
  }

  /// The sign-in details this device was asked to remember, for the sign-in screen to fill in.
  Future<SavedLogin?> savedLogin() => _savedLogin.read();

  /// [remember] keeps the identifier and password on the device (secure storage) so the
  /// sign-in screen can fill them in after the session ends; without it any saved copy goes.
  Future<void> login(String identifier, String password, {bool remember = false}) async {
    final user = await api.login(identifier, password);
    if (remember) {
      await _savedLogin.write((identifier: identifier, password: password));
    } else {
      await _savedLogin.clear();
    }
    _sessionExpired = false;
    _setUser(user);
  }

  Future<void> changePassword(String oldPassword, String newPassword) async {
    final identifier = _user?.identifier;
    if (identifier == null) throw StateError('No signed-in user');
    // Set before the call: the new user also arrives through api.userChanged, and the
    // confirmation must already be pending when the status flips to signed in.
    _passwordChangedNotice = _status == AuthStatus.mustChangePassword;
    try {
      final user = await api.changePassword(identifier, oldPassword, newPassword);
      // A remembered password must follow the change, or the next sign-in would offer the
      // old (often temporary) one.
      final saved = await _savedLogin.read();
      if (saved != null && saved.identifier.toLowerCase() == identifier.toLowerCase()) {
        await _savedLogin.write((identifier: saved.identifier, password: newPassword));
      }
      _setUser(user);
    } on Object {
      _passwordChangedNotice = false;
      rethrow;
    }
  }

  /// Signing out by hand also forgets a remembered password: the device may be changing
  /// hands. A session ended by the server keeps it, which is what remembering is for.
  Future<void> logout() async {
    await api.logout();
    await _savedLogin.clear();
    _signOut(sessionExpired: false);
  }

  void _setUser(User user) {
    _user = user;
    _status = user.mustChangePassword ? AuthStatus.mustChangePassword : AuthStatus.signedIn;
    notifyListeners();
  }

  void _signOut({required bool sessionExpired}) {
    if (_status == AuthStatus.signedOut) return;
    _user = null;
    _passwordChangedNotice = false;
    _sessionExpired = sessionExpired;
    _status = AuthStatus.signedOut;
    notifyListeners();
  }

  @override
  void dispose() {
    for (final s in _subscriptions) {
      s.cancel();
    }
    super.dispose();
  }
}
