import java.util.Properties

plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Release signing: android/key.properties (never committed) names the keystore. The release
// pipeline writes it from its secrets; on a developer machine it is optional, and without it
// a release build falls back to the debug key so `flutter run --release` still works. An APK
// signed with the debug key cannot update one signed with the release key, or the reverse.
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
val hasReleaseKey = keystorePropertiesFile.exists()
if (hasReleaseKey) keystorePropertiesFile.inputStream().use { keystoreProperties.load(it) }

android {
    namespace = "vn.casla.casla_asset"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        // TODO: Specify your own unique Application ID (https://developer.android.com/studio/build/application-id.html).
        applicationId = "vn.casla.casla_asset"
        // You can update the following values to match your application needs.
        // For more information, see: https://flutter.dev/to/review-gradle-config.
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
    }

    signingConfigs {
        if (hasReleaseKey) {
            create("release") {
                storeFile = rootProject.file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            // `-P e2eIdSuffix=.e2e` (flutter: `--android-project-arg e2eIdSuffix=.e2e`) installs a
            // debug build next to the released app instead of over it, so an end-to-end run on
            // a device in use leaves that app, its session and its waiting rows alone.
            (project.findProperty("e2eIdSuffix") as String?)?.let { applicationIdSuffix = it }
        }
        release {
            signingConfig = signingConfigs.getByName(if (hasReleaseKey) "release" else "debug")
        }
    }

    // Native libraries are most of the APK. Stored compressed, the download is about half the
    // size; Android unpacks them at install, so the installed app takes more room instead.
    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }
}

// Phones and PDAs are ARM. Plugins (the barcode scanner) also ship x86_64 libraries, which only
// an emulator would load: leave them out of the release file users download. Debug builds keep
// them, so the app still runs on the emulator.
androidComponents {
    onVariants(selector().withBuildType("release")) { variant ->
        variant.packaging.jniLibs.excludes.add("lib/x86_64/**")
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    // FileProvider, for handing the downloaded update to the system installer.
    implementation("androidx.core:core:1.13.1")
}
