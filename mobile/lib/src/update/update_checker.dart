import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;

/// A release newer than the installed build.
class AppUpdate {
  const AppUpdate({
    required this.version,
    required this.build,
    required this.notes,
    required this.required,
  });

  final String version;
  final int build;

  /// What changed, one item per line. May be empty.
  final String notes;

  /// The installed build is below the server's minimum: the app must not be used until updated.
  final bool required;
}

const _channel = MethodChannel('vn.casla.asset/native');

/// The installed build number (Android versionCode), or null where the platform side has no
/// answer (iOS, tests): then no update is ever offered.
Future<int?> installedBuildNumber() async {
  try {
    final info = await _channel.invokeMapMethod<String, Object?>('appVersion');
    return info?['build'] as int?;
  } on Object {
    return null;
  }
}

/// Opens [url] in the device's browser. False when nothing could open it.
Future<bool> openInBrowser(Uri url) async {
  try {
    return await _channel.invokeMethod<bool>('openUrl', {'url': url.toString()}) ?? false;
  } on Object {
    return false;
  }
}

/// Asks the Worker (`GET /app/version`, no token) whether a newer build exists.
///
/// Every failure means "no update": being offline or a server error must never get between
/// the user and the inventory screens. Builds are compared as numbers, never version strings.
class UpdateChecker {
  UpdateChecker({
    required this.baseUrl,
    http.Client? httpClient,
    Future<int?> Function()? installedBuild,
    Future<bool> Function(Uri url)? open,
    DateTime Function()? now,
    this.minInterval = const Duration(hours: 1),
    this.timeout = const Duration(seconds: 10),
  }) : _http = httpClient ?? http.Client(),
       _installedBuild = installedBuild ?? installedBuildNumber,
       _open = open ?? openInBrowser,
       _now = now ?? DateTime.now;

  final Uri baseUrl;
  final Duration minInterval;
  final Duration timeout;
  final http.Client _http;
  final Future<int?> Function() _installedBuild;
  final Future<bool> Function(Uri url) _open;
  final DateTime Function() _now;

  DateTime? _lastAnswer;
  AppUpdate? _last;

  /// Use the configured Worker only. The browser follows its redirect to the current APK.
  Uri get downloadUrl => baseUrl.resolve('app/download/latest.apk');

  Future<bool> openDownload() => _open(downloadUrl);

  /// The pending update, or null. Asks the server at most once per [minInterval] unless
  /// [force] is set; in between it repeats the last answer.
  Future<AppUpdate?> check({bool force = false}) async {
    final last = _lastAnswer;
    if (!force && last != null && _now().difference(last) < minInterval) return _last;
    try {
      final installed = await _installedBuild();
      if (installed == null) return null;
      final response = await _http.get(baseUrl.resolve('app/version')).timeout(timeout);
      if (response.statusCode != 200) return _last;
      final data = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
      _lastAnswer = _now();
      return _last = _decide(installed, data);
    } on Object {
      // Offline, timeout, unreadable answer: keep whatever was known before.
      return _last;
    }
  }

  static AppUpdate? _decide(int installed, Map<String, dynamic> data) {
    final latest = data['latest'];
    if (latest is! Map<String, dynamic>) return null;
    final build = latest['build'];
    if (build is! int || build <= installed) return null;
    final minBuild = data['min_build'];
    return AppUpdate(
      version: latest['version'] as String? ?? '',
      build: build,
      notes: latest['notes'] as String? ?? '',
      required: minBuild is int && installed < minBuild,
    );
  }
}
