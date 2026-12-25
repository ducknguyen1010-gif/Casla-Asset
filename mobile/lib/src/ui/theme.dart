import 'package:flutter/material.dart';

/// Colours of the design canvas ("Kiểm kê tài sản" and "Đăng nhập" pages).
abstract final class AppColors {
  static const ink = Color(0xFF1B2B5B);
  static const muted = Color(0xFF5B6478);
  static const placeholder = muted;
  static const background = Color(0xFFF2F4F8);
  static const surface = Colors.white;
  static const line = Color(0xFFDCE1EB);
  static const fieldBorder = Color(0xFFCBD2DF);
  static const primary = Color(0xFF123594);
  static const primaryBusy = Color(0xFF7D90C9);
  static const error = Color(0xFFB42318);
  static const success = Color(0xFF17733F);
  static const iconTile = Color(0xFFE4E9F3);
  static const subtle = Color(0xFFF6F7FA);

  // Brand screen (DN01, redesigned): flat navy header with the CASLA "A" peak.
  static const brandNavy = Color(0xFF04165C);
  static const brandPeak = Color(0xFF172E77);
  static const brandGold = Color(0xFFD8BD95);
  static const brandButton = primary;
  static const heading = Color(0xFF0B1650);
  static const body = Color(0xFF4B5363);
  static const infoBox = Color(0xFFEAEEF6);
}

const headerGradient = LinearGradient(
  begin: Alignment.topLeft,
  end: Alignment.bottomRight,
  colors: [Color(0xFF071462), Color(0xFF0A1A7A), Color(0xFF0D238F)],
);

ThemeData buildTheme() {
  final base = ThemeData(
    useMaterial3: true,
    colorScheme: ColorScheme.fromSeed(
      seedColor: AppColors.primary,
      primary: AppColors.primary,
      error: AppColors.error,
      surface: AppColors.surface,
    ),
    scaffoldBackgroundColor: AppColors.background,
    fontFamily: 'Roboto',
  );
  const radius = BorderRadius.all(Radius.circular(8));
  OutlineInputBorder border(Color color, [double width = 1.5]) => OutlineInputBorder(
    borderRadius: radius,
    borderSide: BorderSide(color: color, width: width),
  );
  return base.copyWith(
    textTheme: base.textTheme.apply(bodyColor: AppColors.ink, displayColor: AppColors.ink),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      floatingLabelBehavior: FloatingLabelBehavior.always,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
      labelStyle: const TextStyle(color: AppColors.ink, fontWeight: FontWeight.w500),
      floatingLabelStyle: const TextStyle(color: AppColors.ink, fontWeight: FontWeight.w500),
      hintStyle: const TextStyle(color: AppColors.placeholder),
      border: border(AppColors.fieldBorder),
      enabledBorder: border(AppColors.fieldBorder),
      focusedBorder: border(AppColors.primary, 2),
      errorBorder: border(AppColors.error),
      focusedErrorBorder: border(AppColors.error, 2),
      disabledBorder: border(AppColors.line),
      errorStyle: const TextStyle(color: AppColors.error, fontSize: 13),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: AppColors.primary,
        foregroundColor: Colors.white,
        disabledBackgroundColor: AppColors.line,
        disabledForegroundColor: AppColors.muted,
        minimumSize: const Size.fromHeight(52),
        shape: const RoundedRectangleBorder(borderRadius: radius),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: AppColors.ink,
        minimumSize: const Size.fromHeight(52),
        side: const BorderSide(color: AppColors.fieldBorder, width: 1.5),
        shape: const RoundedRectangleBorder(borderRadius: radius),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
      ),
    ),
  );
}
