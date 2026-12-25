import CommonCrypto
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "CaslaNative") {
      NativeChannel.register(messenger: registrar.messenger())
    }
  }
}

/// Native helpers for Dart: PBKDF2 through CommonCrypto and the device name.
enum NativeChannel {
  static func register(messenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(name: "vn.casla.asset/native", binaryMessenger: messenger)
    channel.setMethodCallHandler { call, result in
      switch call.method {
      case "pbkdf2":
        guard let args = call.arguments as? [String: Any],
              let password = (args["password"] as? FlutterStandardTypedData)?.data,
              let salt = (args["salt"] as? FlutterStandardTypedData)?.data,
              let iterations = args["iterations"] as? Int,
              let length = args["length"] as? Int else {
          result(FlutterError(code: "invalid_arguments", message: "password, salt, iterations and length are required", details: nil))
          return
        }
        // About a second of CPU: run it off the main thread.
        DispatchQueue.global(qos: .userInitiated).async {
          let dk = pbkdf2Sha256(password: password, salt: salt, iterations: iterations, length: length)
          DispatchQueue.main.async {
            if let dk = dk {
              result(FlutterStandardTypedData(bytes: dk))
            } else {
              result(FlutterError(code: "pbkdf2_failed", message: "CCKeyDerivationPBKDF failed", details: nil))
            }
          }
        }
      case "deviceName":
        result(UIDevice.current.name.isEmpty ? UIDevice.current.model : UIDevice.current.name)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  /// PBKDF2-HMAC-SHA256 over the exact password bytes Dart sent (UTF-8 of the NFC form).
  static func pbkdf2Sha256(password: Data, salt: Data, iterations: Int, length: Int) -> Data? {
    var derived = Data(count: length)
    let status = derived.withUnsafeMutableBytes { derivedPtr -> Int32 in
      password.withUnsafeBytes { passwordPtr -> Int32 in
        salt.withUnsafeBytes { saltPtr -> Int32 in
          CCKeyDerivationPBKDF(
            CCPBKDFAlgorithm(kCCPBKDF2),
            passwordPtr.baseAddress?.assumingMemoryBound(to: Int8.self),
            password.count,
            saltPtr.baseAddress?.assumingMemoryBound(to: UInt8.self),
            salt.count,
            CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
            UInt32(iterations),
            derivedPtr.baseAddress?.assumingMemoryBound(to: UInt8.self),
            length
          )
        }
      }
    }
    return status == Int32(kCCSuccess) ? derived : nil
  }
}
