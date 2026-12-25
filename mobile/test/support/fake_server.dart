import 'dart:convert';
import 'dart:io';

import 'package:casla_asset/src/auth/api_client.dart';
import 'package:casla_asset/src/auth/kdf.dart';
import 'package:casla_asset/src/auth/models.dart';
import 'package:casla_asset/src/auth/session_store.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'dart_pbkdf2.dart';

typedef Handler = Future<http.Response> Function(http.Request request, Map<String, dynamic> body);

http.Response jsonResponse(int status, Object body) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json; charset=utf-8'});

http.Response errorResponse(int status, String code) => jsonResponse(status, {
  'error': {'code': code, 'message': code},
});

Map<String, dynamic> userJson({bool mustChangePassword = false}) => {
  'id': '00000000-0000-4000-8000-000000000001',
  'identifier': 'NV001',
  'name': 'Nguyễn Văn A',
  'role': 'user',
  'must_change_password': mustChangePassword,
  'locked': false,
  'disabled': false,
  'deleted': false,
  'created_at': 0,
  'updated_at': 0,
};

Map<String, dynamic> tokens({String access = 'access-1', String? refresh = 'sid.refresh-2', bool mustChange = false}) =>
    {
      'access_token': access,
      'expires_in': 900,
      'refresh_token': ?refresh,
      'user': userJson(mustChangePassword: mustChange),
    };

User testUser({bool mustChangePassword = false}) => User.fromJson(userJson(mustChangePassword: mustChangePassword));

/// A scripted Worker: each path answers through its handler, and every request is recorded.
class FakeServer {
  final handlers = <String, Handler>{};
  final requests = <({String path, Map<String, dynamic> body, String? auth})>[];

  int count(String path) => requests.where((r) => r.path == path).length;

  late final http.Client client = MockClient((request) async {
    final path = request.url.path;
    final body = request.body.isEmpty ? <String, dynamic>{} : jsonDecode(request.body) as Map<String, dynamic>;
    requests.add((path: path, body: body, auth: request.headers['Authorization']));
    final handler = handlers[path];
    if (handler == null) return errorResponse(404, 'not_found');
    return handler(request, body);
  });

  /// A request that never reaches the server.
  static Never offline() => throw const SocketException('offline');
}

ApiClient makeClient(FakeServer server, SessionStore store, {DateTime Function()? now}) => ApiClient(
  baseUrl: Uri.parse('http://worker.test/'),
  store: store,
  kdf: Kdf(backend: const FakePbkdf2()),
  httpClient: server.client,
  deviceName: () async => 'Test Phone',
  conflictDelay: Duration.zero,
  now: now,
);

StoredSession storedSession({String refresh = 'sid.refresh-1', bool mustChange = false}) => StoredSession(
  refreshToken: refresh,
  user: testUser(mustChangePassword: mustChange),
);
