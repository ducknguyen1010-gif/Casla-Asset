import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_svg/flutter_svg.dart';

import 'brand.dart';
import 'theme.dart';

/// The CASLA logo (without the QUARTZ line), from `assets/brand/`.
class CaslaWordmark extends StatelessWidget {
  const CaslaWordmark({super.key, this.height = 24});

  /// The white logo for navy backgrounds.
  static const asset = 'assets/brand/casla-logo-white.svg';

  final double height;

  @override
  Widget build(BuildContext context) {
    return SvgPicture.asset(asset, height: height, semanticsLabel: 'CASLA');
  }
}

/// The app's own mark: the open "A" inside four gold scanner corners, CASLA's star above it.
/// Drawn in white and gold for navy backgrounds; the launcher icon is the same mark on navy.
class AppMark extends StatelessWidget {
  const AppMark({super.key, this.size = 24});

  static const asset = 'assets/brand/casla-kiemke-mark.svg';

  /// The artwork fills the middle half of its square, so [size] is larger than it looks.
  final double size;

  @override
  Widget build(BuildContext context) {
    return SvgPicture.asset(asset, width: size, height: size, excludeFromSemantics: true);
  }
}

/// The app's name as a lockup: the mark, then the CASLA logo over "Kiểm kê".
class AppLockup extends StatelessWidget {
  const AppLockup({super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'CASLA Kiểm kê',
      excludeSemantics: true,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          // The mark has empty margins inside its square: pull it left so it lines up with the text below.
          Transform.translate(offset: const Offset(-18, 0), child: const AppMark(size: 84)),
          Transform.translate(
            offset: const Offset(-24, 0),
            child: const Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CaslaWordmark(height: 26),
                SizedBox(height: 6),
                Text(
                  'KIỂM KÊ TÀI SẢN',
                  style: TextStyle(
                    color: AppColors.brandGold,
                    fontSize: 12,
                    height: 1,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 2.2,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Compact inventory header or the navy account header.
class AppHeader extends StatelessWidget {
  const AppHeader({
    super.key,
    this.section,
    this.inventory = false,
    this.bottom,
    required this.title,
    this.subtitle,
    this.onBack,
    this.backLabel = 'Quay lại',
    this.actions = const [],
    this.action,
  });

  final bool inventory;
  final Widget? bottom;
  final String? section;
  final String title;
  final String? subtitle;
  final VoidCallback? onBack;
  final String backLabel;
  final List<Widget> actions;

  /// Kept for screens with a single action.
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    // White status-bar icons over the navy band.
    return AnnotatedRegion<SystemUiOverlayStyle>(value: SystemUiOverlayStyle.light, child: _band());
  }

  Widget _band() {
    final section = this.section;
    final subtitle = this.subtitle;
    final content = SafeArea(
      bottom: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(minHeight: inventory ? (section == null ? 43 : 55) : 64),
        child: Padding(
          padding: inventory
              ? EdgeInsets.fromLTRB(onBack == null ? 15 : 0, 0, 9, 0)
              : const EdgeInsets.fromLTRB(20, 8, 8, 10),
          child: Row(
            children: [
              if (onBack != null)
                IconButton(
                  onPressed: onBack,
                  style: inventory
                      ? IconButton.styleFrom(
                          minimumSize: const Size.square(43),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        )
                      : null,
                  tooltip: backLabel,
                  icon: Icon(inventory ? Icons.chevron_left : Icons.arrow_back, color: Colors.white),
                ),
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (section != null) ...[
                      Row(
                        children: [
                          CaslaWordmark(height: inventory ? 13 : 16),
                          Container(
                            width: 1,
                            height: 14,
                            margin: const EdgeInsets.symmetric(horizontal: 8),
                            color: Colors.white.withValues(alpha: .35),
                          ),
                          // Shortened rather than overflowing when the actions on the
                          // right (the Chờ đồng bộ badge) leave little room.
                          Flexible(
                            child: Text(
                              section,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: Colors.white.withValues(alpha: .85),
                                fontSize: inventory ? 12 : 13,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                    ],
                    Semantics(
                      header: true,
                      child: Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: Colors.white,
                          fontSize: inventory ? (section == null ? 15 : 16) : 18,
                          height: inventory ? 1.25 : 24 / 18,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    if (subtitle != null)
                      Text(
                        subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: Colors.white.withValues(alpha: .8),
                          fontSize: inventory ? 12 : 12.5,
                          height: 1.3,
                        ),
                      ),
                  ],
                ),
              ),
              ...actions,
              ?action,
            ],
          ),
        ),
      ),
    );
    if (!inventory) {
      return ColoredBox(
        color: AppColors.brandNavy,
        child: ClipRect(
          child: CustomPaint(
            painter: const PeakPainter(fromRight: 30, apexTop: 4, thickness: 34, goldWidth: 1.2),
            child: content,
          ),
        ),
      );
    }
    return CustomPaint(
      painter: _InventoryHeaderPainter(section != null),
      child: Column(mainAxisSize: MainAxisSize.min, children: [content, ?bottom]),
    );
  }
}

class _InventoryHeaderPainter extends CustomPainter {
  const _InventoryHeaderPainter(this.home);
  final bool home;

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final rect = Offset.zero & size;
    // Project the corners onto the gradient axis, as CSS linear-gradient does.
    void layer(double degrees, List<Color> colors, List<double> stops) {
      final angle = degrees * math.pi / 180;
      final dx = math.sin(angle);
      final dy = -math.cos(angle);
      final length = dx.abs() * size.width + dy.abs() * size.height;
      final end = Alignment(dx * length / size.width, dy * length / size.height);
      final gradient = LinearGradient(begin: -end, end: end, colors: colors, stops: stops);
      canvas.drawRect(rect, Paint()..shader = gradient.createShader(rect));
    }

    layer(120, const [Color(0xFF071462), Color(0xFF0A1A7A), Color(0xFF0D238F)], const [0, .5, 1]);
    if (home) {
      layer(172, const [Color(0x00648CFF), Color(0x47648CFF), Color(0x00648CFF)], const [.7, .8, .9]);
    }
    layer(
      168,
      const [Color(0x003860F0), Color(0x733860F0), Color(0x332446D2), Color(0x002446D2)],
      const [.52, .66, .74, .82],
    );
  }

  @override
  bool shouldRepaint(_InventoryHeaderPainter oldDelegate) => home != oldDelegate.home;
}

/// A round navy-backed icon button for the header, so the peak's gold edge never crosses it.
class HeaderIconButton extends StatelessWidget {
  const HeaderIconButton({super.key, required this.icon, required this.tooltip, required this.onPressed, this.badge});

  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;

  /// A small dot or count on the icon.
  final Widget? badge;

  @override
  Widget build(BuildContext context) {
    final badge = this.badge;
    return Padding(
      padding: const EdgeInsets.only(left: 4),
      child: Material(
        color: AppColors.brandNavy,
        shape: CircleBorder(side: BorderSide(color: Colors.white.withValues(alpha: .25))),
        child: IconButton(
          onPressed: onPressed,
          tooltip: tooltip,
          icon: badge == null
              ? Icon(icon, color: Colors.white)
              : Badge(
                  label: badge,
                  backgroundColor: const Color(0xFFF0A020),
                  child: Icon(icon, color: Colors.white),
                ),
        ),
      ),
    );
  }
}

/// White card with a header row (icon tile + title), as on the canvas.
class SectionCard extends StatelessWidget {
  const SectionCard({super.key, required this.icon, required this.title, required this.child});

  final IconData icon;
  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    // A Material, not a decorated box, so list tiles inside can paint their ink.
    return Material(
      color: AppColors.surface,
      shape: RoundedRectangleBorder(
        side: const BorderSide(color: AppColors.line),
        borderRadius: BorderRadius.circular(12),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            constraints: const BoxConstraints(minHeight: 56),
            padding: const EdgeInsets.symmetric(horizontal: 18),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: AppColors.line)),
            ),
            child: Row(
              children: [
                Container(
                  width: 32,
                  height: 32,
                  decoration: BoxDecoration(color: AppColors.iconTile, borderRadius: BorderRadius.circular(8)),
                  child: Icon(icon, size: 18, color: AppColors.ink),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Semantics(
                    header: true,
                    child: Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600)),
                  ),
                ),
              ],
            ),
          ),
          child,
        ],
      ),
    );
  }
}

enum NoticeKind { error, warning, info, success }

class Notice extends StatelessWidget {
  const Notice({super.key, required this.kind, required this.title, this.text});

  final NoticeKind kind;
  final String title;
  final String? text;

  @override
  Widget build(BuildContext context) {
    final (bg, border, fg, icon) = switch (kind) {
      NoticeKind.error => (const Color(0xFFFEF3F2), const Color(0xFFFDA29B), AppColors.error, Icons.error_outline),
      NoticeKind.warning => (const Color(0xFFFFF6E5), const Color(0xFFF5C26B), const Color(0xFF7A4100), Icons.wifi_off),
      NoticeKind.info => (
        const Color(0xFFEAF0FC),
        const Color(0xFF4A6FD1),
        const Color(0xFF1E3A8A),
        Icons.info_outline,
      ),
      NoticeKind.success => (
        const Color(0xFFE8F6EE),
        const Color(0xFF7CC79A),
        const Color(0xFF0B5D33),
        Icons.check_circle_outline,
      ),
    };
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        decoration: BoxDecoration(
          color: bg,
          border: Border.all(color: border),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: Icon(icon, size: 20, color: fg),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: TextStyle(color: fg, fontSize: 14.5, height: 20 / 14.5, fontWeight: FontWeight.w600),
                  ),
                  if (text != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      text!,
                      style: TextStyle(color: fg, fontSize: 13.5, height: 19 / 13.5),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Primary 52px button that shows a spinner and a busy label while [busy].
class PrimaryButton extends StatelessWidget {
  const PrimaryButton({super.key, required this.label, required this.onPressed, this.busy = false, this.busyLabel});

  final String label;
  final String? busyLabel;
  final VoidCallback? onPressed;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: busy ? null : onPressed,
      style: busy
          ? FilledButton.styleFrom(
              disabledBackgroundColor: AppColors.primaryBusy,
              disabledForegroundColor: Colors.white,
            )
          : null,
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (busy) ...[
            const SizedBox(
              width: 20,
              height: 20,
              child: CircularProgressIndicator(strokeWidth: 2.6, color: Colors.white),
            ),
            const SizedBox(width: 10),
          ],
          Text(busy ? (busyLabel ?? label) : label),
        ],
      ),
    );
  }
}

/// A bold label above an input; screen readers hear the label on the input itself.
class LabeledField extends StatelessWidget {
  const LabeledField({super.key, required this.label, required this.child});

  final String label;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ExcludeSemantics(
          child: Text(
            label,
            style: const TextStyle(
              fontSize: 17,
              height: 22 / 17,
              fontWeight: FontWeight.w700,
              color: AppColors.heading,
            ),
          ),
        ),
        const SizedBox(height: 10),
        Semantics(label: label, child: child),
      ],
    );
  }
}

/// Eye button for a password field.
class PasswordToggle extends StatelessWidget {
  const PasswordToggle({super.key, required this.visible, required this.onPressed});

  final bool visible;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return IconButton(
      onPressed: onPressed,
      tooltip: visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu',
      icon: Icon(visible ? Icons.visibility_off_outlined : Icons.visibility_outlined, color: AppColors.muted),
    );
  }
}
