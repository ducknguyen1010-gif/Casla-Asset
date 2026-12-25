// What the app asks of a browser. This is the side compiled into the installed app, where
// none of it is ever called: main.dart only takes these paths when `kIsWeb` is true.

import 'package:idb_shim/idb.dart';

import '../auth/kdf.dart';

Pbkdf2Backend browserPbkdf2() => throw UnsupportedError('not running in a browser');

/// The browser's IndexedDB, where the web app keeps its copy of the data and its queue.
IdbFactory browserDatabase() => throw UnsupportedError('not running in a browser');

/// Shown to the admin in the device list, e.g. "iPhone (trình duyệt)".
String browserDeviceName() => throw UnsupportedError('not running in a browser');

/// The address the page was served from: the Worker serves the app and the API together.
Uri browserOrigin() => throw UnsupportedError('not running in a browser');

/// Whether the page runs from the Home Screen (iOS) or as an installed web app.
bool runsFromHomeScreen() => false;

/// Asks the browser not to evict this site's storage. False when it refused or cannot say.
Future<bool> askToKeepStorage() async => false;

/// The zoom levels the camera now on screen can be set to (1x, 2x, 3x within what the camera
/// allows), or none where the browser cannot zoom a camera.
Future<List<double>> cameraZoomSteps() async => const [];

/// Sets the optical/digital zoom of the camera on screen. False when the browser refused.
Future<bool> setCameraZoom(double zoom) async => false;

/// Asks the camera on screen to focus again, where the browser lets a page do that.
Future<void> refocusCamera() async {}
