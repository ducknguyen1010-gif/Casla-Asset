// The browser side of browser_stub.dart. Compiled only for the web build.

import 'dart:js_interop';
import 'dart:js_interop_unsafe';
import 'dart:typed_data';

import 'package:idb_shim/idb_browser.dart';
import 'package:web/web.dart' as web;

import '../auth/kdf.dart';

/// The `Pbkdf2Params` dictionary of WebCrypto, which package:web does not declare.
extension type _Pbkdf2Params._(JSObject _) implements JSObject {
  external factory _Pbkdf2Params({String name, JSUint8Array salt, int iterations, String hash});
}

/// PBKDF2 from the browser's WebCrypto: native speed, and the same bytes as the Android and
/// iOS code for the vectors in shared/kdf-test-vectors.json. Needs a secure context (HTTPS or
/// localhost), which the camera needs as well.
class WebCryptoPbkdf2 implements Pbkdf2Backend {
  const WebCryptoPbkdf2();

  @override
  Future<Uint8List> pbkdf2Sha256(Uint8List password, Uint8List salt, int iterations, int length) async {
    final subtle = web.window.crypto.subtle;
    final key = await subtle
        .importKey('raw', password.toJS, 'PBKDF2'.toJS, false, <JSString>['deriveBits'.toJS].toJS)
        .toDart;
    final params = _Pbkdf2Params(name: 'PBKDF2', salt: salt.toJS, iterations: iterations, hash: 'SHA-256');
    final bits = await subtle.deriveBits(params, key, length * 8).toDart;
    final dk = Uint8List.fromList(bits.toDart.asUint8List());
    if (dk.length != length) throw StateError('WebCrypto PBKDF2 returned an unexpected result');
    return dk;
  }
}

Pbkdf2Backend browserPbkdf2() => const WebCryptoPbkdf2();

IdbFactory browserDatabase() => idbFactoryNative;

String browserDeviceName() {
  final agent = web.window.navigator.userAgent;
  final device = agent.contains('iPhone')
      ? 'iPhone'
      : agent.contains('iPad')
      ? 'iPad'
      : agent.contains('Android')
      ? 'Android'
      : agent.contains('Macintosh')
      ? 'Mac'
      : agent.contains('Windows')
      ? 'Windows'
      : 'Máy khác';
  return '$device (trình duyệt)';
}

Uri browserOrigin() => Uri.parse(web.window.location.origin);

bool runsFromHomeScreen() => web.window.matchMedia('(display-mode: standalone)').matches;

Future<bool> askToKeepStorage() async {
  try {
    return (await web.window.navigator.storage.persist().toDart).toDart;
  } on Object {
    return false;
  }
}

// The camera. mobile_scanner opens it (1920x1080, continuous focus where the browser has it)
// but cannot zoom on the web. A phone held close enough for a small label to fill the frame is
// inside the lens's shortest focus distance, so the picture never gets sharp; zooming lets the
// user hold the phone further away, where the lens can focus. Chrome on Android and Safari
// from iOS 17 let a page set `zoom` on the video track; elsewhere these calls do nothing.

web.HTMLVideoElement? _findVideo(web.Node root) {
  final nodes = root.isA<web.Document>()
      ? (root as web.Document).querySelectorAll('*')
      : (root as web.DocumentFragment).querySelectorAll('*');
  for (var i = 0; i < nodes.length; i++) {
    final node = nodes.item(i);
    if (node == null || !node.isA<web.Element>()) continue;
    if (node.isA<web.HTMLVideoElement>()) return node as web.HTMLVideoElement;
    // Flutter may keep its platform views behind a shadow root.
    final shadow = (node as web.Element).shadowRoot;
    if (shadow != null) {
      final found = _findVideo(shadow);
      if (found != null) return found;
    }
  }
  return null;
}

web.MediaStreamTrack? _cameraTrack() {
  final source = _findVideo(web.document)?.srcObject;
  if (source == null || !source.isA<web.MediaStream>()) return null;
  final tracks = (source as web.MediaStream).getVideoTracks().toDart;
  return tracks.isEmpty ? null : tracks.first;
}

JSObject? _capability(web.MediaStreamTrack track, String name) {
  final value = (track.getCapabilities() as JSObject).getProperty<JSAny?>(name.toJS);
  return value != null && value.isA<JSObject>() ? value as JSObject : null;
}

double? _number(JSObject object, String name) {
  final value = object.getProperty<JSAny?>(name.toJS);
  return value != null && value.isA<JSNumber>() ? (value as JSNumber).toDartDouble : null;
}

Future<bool> _constrain(web.MediaStreamTrack track, Map<String, Object> constraint) async {
  try {
    await track
        .applyConstraints(
          {
                'advanced': [constraint],
              }.jsify()!
              as web.MediaTrackConstraints,
        )
        .toDart;
    return true;
  } on Object {
    return false;
  }
}

Future<List<double>> cameraZoomSteps() async {
  try {
    final track = _cameraTrack();
    if (track == null) return const [];
    final zoom = _capability(track, 'zoom');
    if (zoom == null) return const [];
    final min = _number(zoom, 'min'), max = _number(zoom, 'max');
    if (min == null || max == null || max < 1.5 || max <= min) return const [];
    final lowest = min > 1 ? min : 1.0;
    return [
      lowest,
      for (final step in const [2.0, 3.0])
        if (step > lowest && step <= max) step,
    ];
  } on Object {
    return const [];
  }
}

Future<bool> setCameraZoom(double zoom) async {
  final track = _cameraTrack();
  return track != null && await _constrain(track, {'zoom': zoom});
}

Future<void> refocusCamera() async {
  try {
    final track = _cameraTrack();
    if (track == null) return;
    final modes = (track.getCapabilities() as JSObject).getProperty<JSAny?>('focusMode'.toJS);
    if (modes == null || !modes.isA<JSArray>()) return;
    final names = (modes as JSArray<JSString>).toDart.map((m) => m.toDart).toSet();
    // A single shot makes the lens hunt again now; continuous keeps it following afterwards.
    if (names.contains('single-shot')) await _constrain(track, {'focusMode': 'single-shot'});
    if (names.contains('continuous')) await _constrain(track, {'focusMode': 'continuous'});
  } on Object {
    // Best effort.
  }
}
