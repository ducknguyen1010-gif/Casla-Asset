import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import 'kdf.dart';
import 'models.dart';
import 'session_store.dart';

/// An error answer from the Worker. Clients branch on [code], never on [message].
class ApiException implements Exception {
  const ApiException(this.status, this.code, this.message, [this.details, this.retryAfter]);

  final int status;
  final String code;
  final String message;
  final Object? details;

  /// How long the server asked to wait before the same request is sent again (`Retry-After`).
  final Duration? retryAfter;

  /// The server said plainly that this session is over: the only reason to sign out.
  bool get endsSession => code == 'session_invalid';

  @override
  String toString() => 'ApiException($status, $code)';
}

/// The longest wait taken from `Retry-After`, the same bound as the Worker's.
const maxRetryAfter = Duration(days: 1);

/// The wait a response asks for in `Retry-After`, when it is a number of seconds. Kept as asked
/// (sending earlier only draws the same refusal); the bound of a day is there for a nonsense
/// header, not to shorten a real wait.
Duration? retryAfterOf(Map<String, String> headers) {
  final seconds = int.tryParse(headers['retry-after']?.trim() ?? '');
  if (seconds == null || seconds <= 0) return null;
  return seconds > maxRetryAfter.inSeconds ? maxRetryAfter : Duration(seconds: seconds);
}

/// The request never got an answer (no network, timeout). Never a reason to sign out.
class NetworkException implements Exception {
  const NetworkException(this.cause);

  final Object cause;

  @override
  String toString() => 'NetworkException';
}

class TokenResponse {
  const TokenResponse({required this.accessToken, required this.expiresIn, this.refreshToken, required this.user});

  factory TokenResponse.fromJson(Map<String, dynamic> json) => TokenResponse(
    accessToken: json['access_token'] as String,
    expiresIn: json['expires_in'] as int? ?? 900,
    refreshToken: json['refresh_token'] as String?,
    user: User.fromJson(json['user'] as Map<String, dynamic>),
  );

  final String accessToken;
  final int expiresIn;
  final String? refreshToken;
  final User user;
}

class ApiClient {
  ApiClient({
    required this.baseUrl,
    required this._store,
    Kdf? kdf,
    http.Client? httpClient,
    Future<String> Function()? deviceName,
    this.clientType = 'mobile',
    this.timeout = const Duration(seconds: 20),
    this.conflictDelay = const Duration(milliseconds: 300),
    DateTime Function()? now,
  }) : _http = httpClient ?? http.Client(),
       _deviceName = deviceName ?? (() async => 'unknown'),
       _now = now ?? DateTime.now;

  final Uri baseUrl;

  /// `client_type` of the sessions this client opens: `mobile`, or `web` in a browser.
  final String clientType;
  final Duration timeout;
  final Duration conflictDelay;
  final SessionStore _store;
  final http.Client _http;
  final Future<String> Function() _deviceName;
  final DateTime Function() _now;

  // The access token stays in memory; a new launch gets a fresh one from the refresh token.
  String? _accessToken;
  DateTime? _accessExpiresAt;
  Future<User>? _refreshing;

  /// Counts the sessions this client has held: it goes up at every sign-in and whenever the
  /// session ends. A request remembers the number it started under and never goes on, sends
  /// again, stores a token or ends the session under another one: the device may have changed
  /// hands while the request was out, and the token in memory is then someone else's.
  int _epoch = 0;

  /// The user the access token in memory belongs to.
  String? _userId;

  static const _sessionChanged = ApiException(0, 'session_changed', 'The sign-in changed while the request was out.');

  /// A sign-in begins or the session ends: requests still out belong to the past.
  void _newEpoch() {
    _epoch++;
    _userId = null;
    // A renewal still out is the old session's; the next caller starts its own.
    _refreshing = null;
  }

  final _sessionEnded = StreamController<void>.broadcast();
  final _userChanged = StreamController<User>.broadcast();

  /// Fires when the server ended the session (revoked, expired, account disabled).
  Stream<void> get sessionEnded => _sessionEnded.stream;

  /// Fires with the user the server returned on every token exchange.
  Stream<User> get userChanged => _userChanged.stream;

  Future<Object?> _send(
    String method,
    String path, {
    Object? body,
    Map<String, String> headers = const {},
    Duration? timeout,
    void Function(int status, Map<String, String> headers)? onAnswer,
  }) async {
    final request = http.Request(method, baseUrl.resolve(path));
    request.headers.addAll(headers);
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    final http.Response response;
    try {
      response = await http.Response.fromStream(await _http.send(request).timeout(timeout ?? this.timeout));
    } on Object catch (e) {
      // Socket errors, TLS errors, timeouts: the server never answered.
      throw NetworkException(e);
    }
    // "Not modified" is an answer only to a caller that asked a conditional question, and
    // such a caller listens with [onAnswer].
    if (response.statusCode == 304 && onAnswer != null) {
      onAnswer(304, response.headers);
      return null;
    }
    Object? data;
    try {
      data = response.body.isEmpty ? null : jsonDecode(utf8.decode(response.bodyBytes));
    } on FormatException {
      data = null;
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final error = data is Map<String, dynamic> ? data['error'] : null;
      if (error is Map<String, dynamic>) {
        throw ApiException(
          response.statusCode,
          error['code'] as String? ?? 'http_${response.statusCode}',
          error['message'] as String? ?? '',
          error['details'],
          retryAfterOf(response.headers),
        );
      }
      throw ApiException(
        response.statusCode,
        'http_${response.statusCode}',
        response.reasonPhrase ?? '',
        null,
        retryAfterOf(response.headers),
      );
    }
    onAnswer?.call(response.statusCode, response.headers);
    return data;
  }

  Future<void> _endSession({bool notify = true}) async {
    _newEpoch();
    _accessToken = null;
    _accessExpiresAt = null;
    await _store.clear();
    if (notify) _sessionEnded.add(null);
  }

  void _useTokens(TokenResponse tokens) {
    _accessToken = tokens.accessToken;
    _accessExpiresAt = _now().add(Duration(seconds: tokens.expiresIn));
    _userId = tokens.user.id;
    _userChanged.add(tokens.user);
  }

  /// How many inventory rows of the signed-in user wait on this device. Sent with each token
  /// renewal as `pending_rows`, so the admin web can show devices that hold unsent rows. Set
  /// once the queue exists; never allowed to get in the way of the renewal.
  Future<int> Function()? pendingRows;

  Future<int?> _pendingRows() async {
    try {
      final count = await pendingRows?.call();
      return count == null || count < 0 ? null : count;
    } on Object {
      return null;
    }
  }

  Future<User> _rotate() async {
    final epoch = _epoch;
    final waiting = await _pendingRows();
    for (var attempt = 0; ; attempt++) {
      // Read inside the loop: a concurrent rotation may have stored a newer token.
      final stored = await _store.read();
      if (stored == null) {
        await _endSession();
        throw const ApiException(401, 'session_invalid', 'No session on this device.');
      }
      try {
        final data = await _send(
          'POST',
          'auth/refresh',
          body: {'refresh_token': stored.refreshToken, 'pending_rows': ?waiting},
        );
        final tokens = TokenResponse.fromJson(data as Map<String, dynamic>);
        // Someone else signed in while this renewal was out: its tokens are the previous
        // user's and must not replace the session stored since.
        if (_epoch != epoch) throw _sessionChanged;
        // Persist the new refresh token before anything else: the old one is now spent.
        await _store.write(StoredSession(refreshToken: tokens.refreshToken ?? stored.refreshToken, user: tokens.user));
        _useTokens(tokens);
        return tokens.user;
      } on ApiException catch (e) {
        if (_epoch != epoch) throw _sessionChanged;
        if (e.code == 'refresh_conflict' && attempt < 2) {
          await Future<void>.delayed(conflictDelay);
          if (_epoch != epoch) throw _sessionChanged;
          continue;
        }
        if (e.endsSession) await _endSession();
        rethrow;
      }
    }
  }

  /// Exchange the refresh token. Refresh tokens are single-use, so concurrent callers share
  /// one exchange.
  Future<User> refreshSession() {
    final running = _refreshing;
    if (running != null) return running;
    late final Future<User> mine;
    mine = _rotate().whenComplete(() {
      if (identical(_refreshing, mine)) _refreshing = null;
    });
    return _refreshing = mine;
  }

  bool get _accessUsable {
    final expiresAt = _accessExpiresAt;
    return _accessToken != null &&
        expiresAt != null &&
        _now().isBefore(expiresAt.subtract(const Duration(seconds: 30)));
  }

  /// A call that needs the access token. Renews it when it is about to expire, and once more
  /// when the server says it is no longer valid. [timeout] overrides the client's default, for
  /// calls the server may take long to answer (writing to OneDrive).
  ///
  /// The call belongs to the session it started under, and to [asUser] when given (the user
  /// whose data the body carries: the server records the signed-in user as its author). If
  /// the device changes hands while the call waits for a token or for an answer, it ends
  /// with `session_changed` instead of being sent, or sent again, as the new user.
  ///
  /// [headers] go out with the call. [onAnswer] hears the status and headers of the answer
  /// the call returns with; with it, a 304 is such an answer (the call then returns null).
  Future<Object?> request(
    String method,
    String path, {
    Object? body,
    Duration? timeout,
    String? asUser,
    Map<String, String> headers = const {},
    void Function(int status, Map<String, String> headers)? onAnswer,
  }) async {
    final epoch = _epoch;
    void sameSession() {
      if (_epoch != epoch || (asUser != null && _userId != asUser)) throw _sessionChanged;
    }

    if (!_accessUsable) await refreshSession();
    Future<Object?> attempt() {
      sameSession();
      return _send(
        method,
        path,
        body: body,
        headers: {...headers, 'Authorization': 'Bearer $_accessToken'},
        timeout: timeout,
        onAnswer: onAnswer,
      );
    }

    // An answer, good or bad, is about the session the call was sent under. If another one
    // has started since, the caller must not act on it: a 200 for the previous user (their
    // profile from /me, say) would otherwise be stored or shown as the new user's.
    Future<Object?> answered() async {
      final data = await attempt();
      sameSession();
      return data;
    }

    try {
      return await answered();
    } on ApiException catch (e) {
      if (identical(e, _sessionChanged)) rethrow;
      // No renewal, no resend and no sign-out either for a session that is not this call's.
      sameSession();
      if (e.code == 'token_expired' || e.code == 'unauthorized') {
        await refreshSession();
        try {
          return await answered();
        } on ApiException catch (e) {
          if (e.endsSession && _epoch == epoch) await _endSession();
          rethrow;
        }
      }
      if (e.endsSession) await _endSession();
      rethrow;
    }
  }

  Future<User> login(String identifier, String password) async {
    final data = await _send(
      'POST',
      'auth/login',
      body: {'identifier': identifier, 'password': password, 'client_type': clientType, 'device_name': await _deviceName()},
    );
    final tokens = TokenResponse.fromJson(data as Map<String, dynamic>);
    _newEpoch();
    await _store.write(StoredSession(refreshToken: tokens.refreshToken!, user: tokens.user));
    _useTokens(tokens);
    return tokens.user;
  }

  Future<User> changePassword(String identifier, String oldPassword, String newPassword) async {
    final epoch = _epoch;
    final data = await request(
      'POST',
      'auth/change-password',
      body: {'old_password': oldPassword, 'new_password': newPassword},
    );
    final tokens = TokenResponse.fromJson(data as Map<String, dynamic>);
    await _storeUser(tokens.user, epoch);
    _useTokens(tokens);
    return tokens.user;
  }

  /// Puts [user] next to the stored refresh token, if the session is still the one numbered
  /// [epoch]: a user must never be stored beside another user's token.
  Future<void> _storeUser(User user, int epoch) async {
    final stored = await _store.read();
    if (_epoch != epoch) throw _sessionChanged;
    if (stored != null) await _store.write(StoredSession(refreshToken: stored.refreshToken, user: user));
  }

  Future<User> me() async {
    final epoch = _epoch;
    final data = await request('GET', 'me') as Map<String, dynamic>;
    final user = User.fromJson(data['user'] as Map<String, dynamic>);
    await _storeUser(user, epoch);
    _userChanged.add(user);
    return user;
  }

  /// Revokes this session on the server, then forgets it here. Needs the server's answer:
  /// dropping the token while offline would leave the session alive on the server.
  Future<void> logout() async {
    try {
      await request('POST', 'auth/logout');
    } on ApiException catch (e) {
      // Already over on the server: nothing left to revoke.
      if (!e.endsSession && e.code != 'unauthorized') rethrow;
    }
    await _endSession(notify: false);
  }

  void close() {
    _http.close();
    _sessionEnded.close();
    _userChanged.close();
  }
}
