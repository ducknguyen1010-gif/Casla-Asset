import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'src/app.dart';
import 'src/auth/api_client.dart';
import 'src/auth/saved_login.dart';
import 'src/auth/session_controller.dart';
import 'src/auth/session_store.dart';
import 'src/config.dart';
import 'src/inventory/store.dart';
import 'src/platform/browser.dart';
import 'src/update/update_checker.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (kIsWeb) {
    // The queue of rows waiting to be sent lives in the browser's storage: ask for it not to
    // be evicted. A refusal changes nothing here; the sign-in screen tells the user how to
    // keep the app on the Home Screen, which is what makes the storage last on an iPhone.
    await askToKeepStorage();
  }
  final InventoryStore inventoryStore = kIsWeb
      ? await IdbInventoryStore.open(browserDatabase())
      : await SqliteInventoryStore.open();
  final store = SecureSessionStore();
  final api = ApiClient(
    baseUrl: apiBaseUrl,
    store: store,
    deviceName: deviceName,
    clientType: clientType,
  );
  // A browser has no Keystore or Keychain, so a password is never kept there: "Nhớ mật khẩu"
  // is not offered on the web and nothing outlives the page.
  final savedLogin = kIsWeb ? MemorySavedLoginStore() : SecureSavedLoginStore();
  final controller = SessionController(api: api, store: store, savedLogin: savedLogin)..start();
  runApp(
    CaslaApp(
      controller: controller,
      inventoryStore: inventoryStore,
      deviceName: deviceName,
      updates: UpdateChecker(baseUrl: apiBaseUrl),
    ),
  );
}
