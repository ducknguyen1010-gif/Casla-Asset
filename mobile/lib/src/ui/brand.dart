import 'package:flutter/material.dart';

import 'theme.dart';
import 'widgets.dart';

/// Pieces of the account screens (DN01 sign-in, DN02 password change): flat navy header with
/// the logo and the large "A" peak, white page, bold labels above squarer fields.

const _fieldRadius = BorderRadius.all(Radius.circular(8));

/// The app theme with the account screens' fields and deep brand-blue button.
ThemeData brandFormTheme(ThemeData theme) {
  OutlineInputBorder border(Color color, [double width = 1.5]) => OutlineInputBorder(
    borderRadius: _fieldRadius,
    borderSide: BorderSide(color: color, width: width),
  );
  return theme.copyWith(
    inputDecorationTheme: theme.inputDecorationTheme.copyWith(
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      hintStyle: const TextStyle(color: AppColors.placeholder, fontSize: 16.5),
      border: border(AppColors.fieldBorder),
      enabledBorder: border(AppColors.fieldBorder),
      focusedBorder: border(AppColors.brandButton, 2),
      errorBorder: border(AppColors.error),
      focusedErrorBorder: border(AppColors.error, 2),
      disabledBorder: border(AppColors.line),
      prefixIconColor: AppColors.muted,
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: theme.filledButtonTheme.style!.copyWith(
        backgroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled) ? null : AppColors.brandButton,
        ),
        shape: const WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: _fieldRadius)),
        textStyle: const WidgetStatePropertyAll(TextStyle(fontSize: 17, fontWeight: FontWeight.w600)),
      ),
    ),
  );
}

/// Flat navy band with the logo and, on the right, the open "A" of the logo drawn large.
/// [action] (sign out, close) sits in the top-right corner.
class BrandHeader extends StatelessWidget {
  const BrandHeader({super.key, this.action});

  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final action = this.action;
    return ColoredBox(
      color: AppColors.brandNavy,
      child: ClipRect(
        child: CustomPaint(
          painter: const PeakPainter(),
          child: SafeArea(
            bottom: false,
            child: Stack(
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(24, 30, 24, 46),
                  child: Align(alignment: Alignment.centerLeft, child: AppLockup()),
                ),
                if (action != null)
                  Positioned(
                    top: 8,
                    right: 12,
                    // A navy pill keeps the gold edge of the peak from crossing the label.
                    child: DecoratedBox(
                      decoration: BoxDecoration(
                        color: AppColors.brandNavy,
                        borderRadius: const BorderRadius.all(Radius.circular(22)),
                        border: Border.all(color: Colors.white.withValues(alpha: .25)),
                      ),
                      child: action,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The logo's "A" drawn large on the right of a navy band: an equilateral triangle with a smaller
/// one cut out of its base, gold along its left edge.
class PeakPainter extends CustomPainter {
  const PeakPainter({this.fromRight = 49, this.apexTop = 15, this.thickness = 71, this.goldWidth = 1.6});

  static const _slope = 0.57735; // tan 30°: horizontal run per unit of height
  final double fromRight;
  final double apexTop;

  /// Vertical distance between the outer and the inner apex.
  final double thickness;
  final double goldWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final apex = Offset(size.width - fromRight, apexTop);
    final bottom = size.height + 4;
    Path triangle(Offset top) {
      final run = (bottom - top.dy) * _slope;
      return Path()
        ..moveTo(top.dx, top.dy)
        ..lineTo(top.dx + run, bottom)
        ..lineTo(top.dx - run, bottom)
        ..close();
    }

    final peak = Path.combine(PathOperation.difference, triangle(apex), triangle(apex.translate(0, thickness)));
    canvas.drawPath(peak, Paint()..color = AppColors.brandPeak);
    canvas.drawLine(
      apex,
      Offset(apex.dx - (bottom - apex.dy) * _slope, bottom),
      Paint()
        ..color = AppColors.brandGold
        ..strokeWidth = goldWidth,
    );
  }

  @override
  bool shouldRepaint(PeakPainter oldDelegate) =>
      oldDelegate.fromRight != fromRight ||
      oldDelegate.apexTop != apexTop ||
      oldDelegate.thickness != thickness ||
      oldDelegate.goldWidth != goldWidth;
}

/// Page title and the line under it.
class BrandTitle extends StatelessWidget {
  const BrandTitle({super.key, required this.title, this.subtitle});

  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final subtitle = this.subtitle;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(
            title,
            style: const TextStyle(
              color: AppColors.heading,
              fontSize: 32,
              height: 38 / 32,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        if (subtitle != null) ...[
          const SizedBox(height: 6),
          Text(
            subtitle,
            style: const TextStyle(color: AppColors.body, fontSize: 16, height: 22 / 16),
          ),
        ],
      ],
    );
  }
}

/// Leading icon inside a field.
class FieldIcon extends StatelessWidget {
  const FieldIcon(this.icon, {super.key});

  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsetsDirectional.only(start: 6),
      child: ExcludeSemantics(child: Icon(icon, size: 24)),
    );
  }
}

/// Grey-blue box for a quiet explanation or a checklist.
class InfoBox extends StatelessWidget {
  const InfoBox({super.key, required this.child, this.icon});

  final IconData? icon;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final icon = this.icon;
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 14),
      decoration: const BoxDecoration(color: AppColors.infoBox, borderRadius: BorderRadius.all(Radius.circular(10))),
      child: Row(
        children: [
          if (icon != null) ...[
            ExcludeSemantics(child: Icon(icon, size: 28, color: AppColors.muted)),
            const SizedBox(width: 16),
          ],
          Expanded(child: child),
        ],
      ),
    );
  }
}
