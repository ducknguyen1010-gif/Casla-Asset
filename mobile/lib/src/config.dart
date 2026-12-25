import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'platform/browser.dart';

/// Worker address, set at build time:
///   flutter run --dart-define=API_BASE_URL=https://casla-asset.example.workers.dev
/// Without it the installed app reaches `npm run dev` on the host machine from the Android
/// emulator, and the web app calls the address it was served from: the Worker serves both the
/// app and the API, so the browser never makes a cross-origin call.
const String _configured = String.fromEnvironment('API_BASE_URL');

final String _apiBaseUrl = _configured.isNotEmpty
    ? _configured
    : kIsWeb
    ? browserOrigin().toString()
    : 'http://10.0.2.2:8787';

/// Always ends with `/`, so relative paths resolve under it.
final Uri apiBaseUrl = Uri.parse(_apiBaseUrl.endsWith('/') ? _apiBaseUrl : '$_apiBaseUrl/');

/// What the session is to the server (`client_type`). A browser session gets a shorter life:
/// its refresh token cannot be kept in a Keystore or Keychain.
const String clientType = kIsWeb ? 'web' : 'mobile';

const _channel = MethodChannel('vn.casla.asset/native');

/// Shown to the admin in the device list, e.g. "samsung SM-A546E".
Future<String> deviceName() async {
  if (kIsWeb) return browserDeviceName();
  try {
    final name = await _channel.invokeMethod<String>('deviceName');
    if (name != null && name.trim().isNotEmpty) {
      return name.trim().length > 100 ? name.trim().substring(0, 100) : name.trim();
    }
  } on Object {
    // Fall through.
  }
  return 'Điện thoại';
}
