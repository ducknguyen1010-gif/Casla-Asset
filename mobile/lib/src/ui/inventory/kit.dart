import 'package:flutter/material.dart';

import '../../inventory/calc.dart';
import '../theme.dart';

/// Pieces of the inventory screens, from the design canvas "Kiểm kê tài sản" (KK01–KK05). The
/// body keeps the canvas look: white cards on grey, chips and pills.

abstract final class Kk {
  static const ink = AppColors.ink;
  static const primary = Color(0xFF2B4AA2);
  static const border = Color(0xFFE6E8F0);
  static const borderInner = Color(0xFFE8EBF2);
  static const borderRow = Color(0xFFEEF1F6);
  static const divider = Color(0xFFE1E5ED);
  static const fieldBorder = Color(0xFFD8DBE5);
  static const pillBorder = Color(0xFFC9D0DE);
  static const stepBg = Color(0xFFEEF1F6);
  static const muted1 = Color(0xFF4A5565);
  static const muted2 = Color(0xFF5B6478);
  static const muted3 = Color(0xFF6B7489);
  static const muted4 = Color(0xFF7A8398);
  static const muted5 = Color(0xFF9AA3B5);
  static const required = Color(0xFFB42318);
  static const orange = Color(0xFFC2410C);
  static const badgeRed = Color(0xFFB4232A);
  static const green = Color(0xFF09855A);

  static const tabular = [FontFeature.tabularFigures()];
}

class Palette {
  const Palette(this.fg, this.bg, this.icon);

  final Color fg;
  final Color bg;
  final IconData icon;
}

/// Asset statuses (FS "Danh mục trạng thái").
Palette statusPalette(String code) => switch (code) {
  '01' => const Palette(Color(0xFF0B5D33), Color(0xFFDDF3E4), Icons.check),
  '02' => const Palette(Color(0xFF3A4452), Color(0xFFE6E9EE), Icons.remove_circle_outline),
  '03' => const Palette(Color(0xFFA3161A), Color(0xFFFDE2E2), Icons.search_off),
  '04' => const Palette(Color(0xFF6E4A00), Color(0xFFFCEFC7), Icons.delete_outline),
  '05' => const Palette(Color(0xFF9A3412), Color(0xFFFFE6D5), Icons.build_outlined),
  '06' => const Palette(Color(0xFF0B3FA8), Color(0xFFE3ECFF), Icons.swap_horiz),
  '07' => const Palette(Color(0xFF9D174D), Color(0xFFFCE7F3), Icons.error_outline),
  '08' => const Palette(Color(0xFF5B2A9E), Color(0xFFEEE5FB), Icons.local_shipping_outlined),
  _ => const Palette(Color(0xFF3A4452), Color(0xFFE6E9EE), Icons.circle_outlined),
};

const changedPalette = Palette(Color(0xFF0F5F59), Color(0xFFD5F0EC), Icons.swap_horiz);
const outsidePalette = Palette(Color(0xFF5B2A9E), Color(0xFFEEE5FB), Icons.error_outline);

/// "Đổi BP": counted under a department other than the book's.
const departmentChangedPalette = Palette(Color(0xFF0B3FA8), Color(0xFFE3ECFF), Icons.arrow_forward);

Palette resultPalette(ResultKind kind) => switch (kind) {
  ResultKind.full => const Palette(Color(0xFF0B5D33), Color(0xFFDDF3E4), Icons.check),
  ResultKind.short => const Palette(Color(0xFFA3161A), Color(0xFFFDE2E2), Icons.remove),
  // Orange everywhere, like the "Còn lại" tile (CR 2026-12-15).
  ResultKind.over => const Palette(Kk.orange, Color(0xFFFFF4ED), Icons.add),
  ResultKind.outside => outsidePalette,
};

/// Colour of an actual quantity: ink when Đủ, otherwise the result colour.
Color actualColor(CountResult result) => result.kind == ResultKind.full ? Kk.ink : resultPalette(result.kind).fg;

Palette progressPalette(DocumentState state) => switch (state) {
  DocumentState.notStarted => const Palette(Color(0xFF3A4452), Color(0xFFE6E9EE), Icons.radio_button_unchecked),
  DocumentState.inProgress => const Palette(Color(0xFF30337D), Color(0xFFE9EDFF), Icons.schedule),
  DocumentState.done => const Palette(Color(0xFF0B5D33), Color(0xFFDDF3E4), Icons.check),
};

Color progressRing(DocumentState state) => switch (state) {
  DocumentState.notStarted => Kk.muted5,
  DocumentState.inProgress => Kk.primary,
  DocumentState.done => Kk.green,
};

String progressLabel(DocumentState state) => switch (state) {
  DocumentState.notStarted => 'Chưa kiểm',
  DocumentState.inProgress => 'Đang kiểm',
  DocumentState.done => 'Hoàn thành',
};

enum ChipSize { l, kk01, m, s, tag }

/// Status or result chip.
class KkChip extends StatelessWidget {
  const KkChip({
    super.key,
    required this.label,
    required this.palette,
    this.size = ChipSize.l,
    this.count,
    this.icon = true,
  });

  final String label;
  final Palette palette;
  final ChipSize size;

  /// "× n" after the label (several statuses).
  final num? count;
  final bool icon;

  @override
  Widget build(BuildContext context) {
    final (height, padL, padR, radius, font, iconSize, weight) = switch (size) {
      ChipSize.l => (24.0, 6.0, 8.0, 12.0, 13.0, 14.0, FontWeight.w400),
      ChipSize.kk01 => (23.0, 6.0, 8.0, 12.0, 12.5, 14.0, FontWeight.w600),
      ChipSize.m => (24.0, 8.0, 10.0, 12.0, 12.5, 13.0, FontWeight.w400),
      ChipSize.s => (20.0, 6.0, 6.0, 10.0, 11.5, 11.0, FontWeight.w400),
      ChipSize.tag => (24.0, 8.0, 8.0, 12.0, 12.0, 0.0, FontWeight.w400),
    };
    final showIcon = icon && size != ChipSize.tag;
    final count = this.count;
    return Container(
      height: height,
      padding: EdgeInsets.only(left: showIcon ? padL : padR, right: padR),
      decoration: BoxDecoration(color: palette.bg, borderRadius: BorderRadius.circular(radius)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (showIcon) ...[
            Icon(palette.icon, size: iconSize, color: palette.fg),
            SizedBox(width: size == ChipSize.s ? 4 : 5),
          ],
          Flexible(
            child: Text.rich(
              TextSpan(
                text: label,
                children: [
                  if (count != null)
                    TextSpan(
                      text: '  × ${formatQuantity(count)}',
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                ],
              ),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: font, color: palette.fg, fontWeight: weight, fontFeatures: Kk.tabular),
            ),
          ),
        ],
      ),
    );
  }
}

/// Text button in a card header (Tìm kiếm, Quét QR, Check, Làm mới).
class TextAction extends StatelessWidget {
  const TextAction({
    super.key,
    required this.icon,
    required this.label,
    required this.onPressed,
    this.busy = false,
    this.busyLabel,
    this.semanticLabel,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;
  final bool busy;
  final String? busyLabel;
  final String? semanticLabel;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: semanticLabel,
      excludeSemantics: semanticLabel != null,
      child: TextButton(
        onPressed: busy ? null : onPressed,
        style: TextButton.styleFrom(
          foregroundColor: Kk.primary,
          disabledForegroundColor: Kk.primary,
          minimumSize: const Size(38, 38),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          textStyle: const TextStyle(fontFamily: 'Roboto', fontSize: 14, fontWeight: FontWeight.w600),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (busy)
              const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2.2, color: Kk.primary),
              )
            else
              Icon(icon, size: 19),
            const SizedBox(width: 6),
            Text(busy ? (busyLabel ?? label) : label),
          ],
        ),
      ),
    );
  }
}

/// White card with an icon tile, a title and an optional header action.
class KkCard extends StatelessWidget {
  const KkCard({
    super.key,
    required this.icon,
    required this.title,
    this.trailing,
    this.child,
    this.headerDivider = true,
    this.headerRight = 5,
  });

  final IconData icon;
  final Widget title;
  final Widget? trailing;
  final Widget? child;
  final bool headerDivider;
  final double headerRight;

  @override
  Widget build(BuildContext context) {
    final child = this.child;
    return Material(
      color: Colors.white,
      shape: RoundedRectangleBorder(
        side: const BorderSide(color: Kk.border),
        borderRadius: BorderRadius.circular(12),
      ),
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            constraints: const BoxConstraints(minHeight: 41),
            padding: EdgeInsets.only(left: 11, right: headerRight),
            decoration: BoxDecoration(
              border: Border(
                bottom: BorderSide(color: headerDivider && child != null ? Kk.border : Colors.transparent),
              ),
            ),
            child: Row(
              children: [
                Container(
                  width: 24,
                  height: 24,
                  decoration: BoxDecoration(color: const Color(0xFFEEF0F8), borderRadius: BorderRadius.circular(7)),
                  child: Icon(icon, size: 18, color: Kk.ink),
                ),
                const SizedBox(width: 8),
                Expanded(child: Semantics(header: true, child: title)),
                ?trailing,
              ],
            ),
          ),
          ?child,
        ],
      ),
    );
  }
}

/// "Tài sản *": a card title with the required mark.
class CardTitle extends StatelessWidget {
  const CardTitle(this.text, {super.key, this.requiredMark = false});

  final String text;
  final bool requiredMark;

  @override
  Widget build(BuildContext context) {
    return Text.rich(
      TextSpan(
        text: text,
        children: [
          if (requiredMark)
            const TextSpan(
              text: ' *',
              style: TextStyle(color: Kk.required),
            ),
        ],
      ),
      style: const TextStyle(fontSize: 15, height: 18 / 15, fontWeight: FontWeight.w600, color: Kk.ink),
    );
  }
}

/// Italic grey hint line inside an empty card.
class CardHint extends StatelessWidget {
  const CardHint(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(11, 8, 11, 9),
    child: Text(
      text,
      style: const TextStyle(fontSize: 12, height: 16 / 12, fontStyle: FontStyle.italic, color: Kk.muted4),
    ),
  );
}

enum BannerKind { warning, info, outside, success, error }

/// Message strip above the cards (KK-MSG02…05, 17, 19 and the screen messages).
class KkBanner extends StatelessWidget {
  const KkBanner({super.key, required this.kind, required this.text});

  final BannerKind kind;
  final String text;

  @override
  Widget build(BuildContext context) {
    final (bg, border, fg, icon, iconColor) = switch (kind) {
      BannerKind.warning => (
        const Color(0xFFFFF8DB),
        const Color(0xFFF2D27A),
        const Color(0xFF8A4B00),
        Icons.warning_rounded,
        const Color(0xFFF0A020),
      ),
      BannerKind.info => (
        const Color(0xFFEAF0FC),
        const Color(0xFFA9BCEB),
        const Color(0xFF1E3A8A),
        Icons.info,
        const Color(0xFF4A6FD1),
      ),
      BannerKind.outside => (
        const Color(0xFFEEE5FB),
        const Color(0xFFCDB6F0),
        const Color(0xFF5B2A9E),
        Icons.error,
        const Color(0xFF7C4DC4),
      ),
      BannerKind.success => (
        const Color(0xFFDDF3E4),
        const Color(0xFF8FD0A9),
        const Color(0xFF0B5D33),
        Icons.check_circle,
        Kk.green,
      ),
      BannerKind.error => (
        const Color(0xFFFEF3F2),
        const Color(0xFFFDA29B),
        AppColors.error,
        Icons.error,
        AppColors.error,
      ),
    };
    return Semantics(
      liveRegion: true,
      container: true,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: bg,
          border: Border.all(color: border),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: Icon(icon, size: 18, color: iconColor),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                text,
                style: TextStyle(fontSize: 13, height: 18 / 13, color: fg),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// A pill of a horizontally scrolling filter row.
class FilterPill extends StatelessWidget {
  const FilterPill({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    this.compact = false,
    this.icon,
    this.color,
    this.count,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  /// The 30 px pills of KK05; the BP pills of KK02 are 36 px.
  final bool compact;
  final IconData? icon;

  /// Text colour when not selected (KK05 result pills).
  final Color? color;
  final int? count;

  @override
  Widget build(BuildContext context) {
    final fg = selected ? Colors.white : (color ?? Kk.ink);
    final count = this.count;
    return Semantics(
      selected: selected,
      button: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(compact ? 7 : 18),
        child: SizedBox(
          height: compact ? 44 : 48,
          child: Center(
            child: Container(
              height: compact ? 30 : 36,
              padding: EdgeInsets.symmetric(horizontal: compact ? 9 : 14),
              decoration: BoxDecoration(
                color: selected ? Kk.primary : Colors.white,
                border: Border.all(color: selected ? Kk.primary : Kk.pillBorder),
                borderRadius: BorderRadius.circular(compact ? 7 : 18),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (icon != null) ...[Icon(icon, size: 13, color: fg), const SizedBox(width: 5)],
                  Text(
                    label,
                    style: TextStyle(fontSize: compact ? 13 : 14, fontWeight: FontWeight.w600, color: fg),
                  ),
                  if (count != null) ...[
                    const SizedBox(width: 5),
                    Container(
                      constraints: const BoxConstraints(minWidth: 18),
                      height: 18,
                      padding: const EdgeInsets.symmetric(horizontal: 5),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: selected ? Colors.white.withValues(alpha: .22) : const Color(0xFFE6E9EE),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Text(
                        '$count',
                        style: TextStyle(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          color: fg,
                          fontFeatures: Kk.tabular,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class PillRow extends StatelessWidget {
  const PillRow({super.key, required this.children});

  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    // The row scrolls sideways inside the same 16 px margins as the cards above and below
    // it, so its first pill lines up with their left edge and pills are cut at their right edge.
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            for (var i = 0; i < children.length; i++) ...[if (i > 0) const SizedBox(width: 6), children[i]],
          ],
        ),
      ),
    );
  }
}

/// White card with an icon and a centred line (nothing to list).
class EmptyCard extends StatelessWidget {
  const EmptyCard({super.key, required this.icon, required this.text, this.iconColor = Kk.green});

  final IconData icon;
  final String text;
  final Color iconColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 32, horizontal: 16),
      decoration: BoxDecoration(
        color: Colors.white,
        border: Border.all(color: Kk.border),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        children: [
          Icon(icon, size: 40, color: iconColor),
          const SizedBox(height: 10),
          Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 17, height: 24 / 17, fontWeight: FontWeight.w600),
          ),
        ],
      ),
    );
  }
}

/// UPPERCASE small section heading.
class SecHeading extends StatelessWidget {
  const SecHeading(this.text, {super.key, this.lead});

  final String text;

  /// A count shown before the heading, not upper-cased ("8/14").
  final String? lead;

  @override
  Widget build(BuildContext context) {
    final lead = this.lead;
    return Text.rich(
      TextSpan(
        children: [
          if (lead != null)
            TextSpan(
              text: '$lead   ',
              style: const TextStyle(color: Kk.muted2, letterSpacing: 0),
            ),
          TextSpan(text: text.toUpperCase()),
        ],
      ),
      style: const TextStyle(
        fontSize: 12,
        height: 16 / 12,
        fontWeight: FontWeight.w600,
        letterSpacing: .78,
        color: Kk.muted1,
        fontFeatures: Kk.tabular,
      ),
    );
  }
}

/// A bordered field box with a label cut into its top edge.
class FieldBox extends StatelessWidget {
  const FieldBox({
    super.key,
    required this.label,
    required this.child,
    this.requiredMark = true,
    this.focused = false,
    this.padding = const EdgeInsets.symmetric(horizontal: 10),
    this.minHeight = 40,
  });

  final String label;
  final Widget child;
  final bool requiredMark;
  final bool focused;
  final EdgeInsets padding;
  final double minHeight;

  @override
  Widget build(BuildContext context) {
    return Stack(
      clipBehavior: Clip.none,
      children: [
        Container(
          constraints: BoxConstraints(minHeight: minHeight),
          padding: padding,
          alignment: Alignment.centerLeft,
          decoration: BoxDecoration(
            color: Colors.white,
            border: Border.all(color: focused ? Kk.ink : Kk.fieldBorder, width: focused ? 1.5 : 1),
            borderRadius: BorderRadius.circular(10),
            boxShadow: focused ? const [BoxShadow(color: Color(0x1F1B2B5B), spreadRadius: 3)] : null,
          ),
          child: child,
        ),
        Positioned(
          top: -8,
          left: 12,
          child: ExcludeSemantics(
            child: Container(
              color: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 5),
              child: Text.rich(
                TextSpan(
                  text: label,
                  children: [
                    if (requiredMark)
                      const TextSpan(
                        text: ' *',
                        style: TextStyle(color: Kk.required),
                      ),
                  ],
                ),
                style: const TextStyle(fontSize: 12, height: 16 / 12, fontWeight: FontWeight.w500, color: Kk.ink),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// One option of an inline dropdown menu.
class MenuOption<T> {
  const MenuOption(this.value, this.child, {required this.semanticLabel});

  final T value;
  final Widget child;
  final String semanticLabel;
}

/// A field that opens a list right under it (pushing the content down), as on the canvas.
class InlineDropdown<T> extends StatelessWidget {
  const InlineDropdown({
    super.key,
    required this.label,
    required this.value,
    required this.display,
    required this.options,
    required this.open,
    required this.onToggle,
    required this.onSelected,
    this.enabled = true,
    this.padding = const EdgeInsets.only(left: 10, right: 8),
  });

  final String label;
  final T? value;

  /// What the closed field shows.
  final Widget display;
  final List<MenuOption<T>> options;
  final bool open;
  final VoidCallback onToggle;
  final ValueChanged<T> onSelected;
  final bool enabled;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          button: true,
          expanded: open,
          label: label,
          child: InkWell(
            onTap: enabled ? onToggle : null,
            borderRadius: BorderRadius.circular(10),
            child: FieldBox(
              label: label,
              focused: open,
              padding: padding,
              child: Row(
                children: [
                  Expanded(child: display),
                  const SizedBox(width: 10),
                  Icon(open ? Icons.keyboard_arrow_up : Icons.keyboard_arrow_down, size: 20, color: Kk.muted2),
                ],
              ),
            ),
          ),
        ),
        if (open) ...[
          const SizedBox(height: 6),
          Container(
            decoration: BoxDecoration(
              color: Colors.white,
              border: Border.all(color: Kk.border),
              borderRadius: BorderRadius.circular(10),
              boxShadow: const [BoxShadow(color: Color(0x14141B2E), blurRadius: 16, offset: Offset(0, 6))],
            ),
            clipBehavior: Clip.antiAlias,
            child: Material(
              color: Colors.white,
              child: Column(
                children: [for (var i = 0; i < options.length; i++) _option(options[i], last: i == options.length - 1)],
              ),
            ),
          ),
        ],
      ],
    );
  }

  Widget _option(MenuOption<T> option, {required bool last}) {
    final selected = option.value == value;
    return Semantics(
      selected: selected,
      button: true,
      label: option.semanticLabel,
      excludeSemantics: true,
      child: InkWell(
        onTap: () => onSelected(option.value),
        child: Container(
          constraints: const BoxConstraints(minHeight: 44),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
          decoration: BoxDecoration(
            color: selected ? const Color(0xFFEEF2FB) : Colors.white,
            border: last ? null : const Border(bottom: BorderSide(color: Kk.borderRow)),
          ),
          child: Row(
            children: [
              Expanded(
                child: DefaultTextStyle.merge(
                  style: TextStyle(
                    fontSize: 15,
                    color: Kk.ink,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                  ),
                  child: option.child,
                ),
              ),
              const SizedBox(width: 10),
              Icon(Icons.check, size: 16, color: selected ? Kk.primary : Colors.transparent),
            ],
          ),
        ),
      ),
    );
  }
}

/// Tile with the status icon on its colour, used in the status dropdown.
class StatusTile extends StatelessWidget {
  const StatusTile({super.key, required this.code, this.size = 28});

  final String? code;
  final double size;

  @override
  Widget build(BuildContext context) {
    final code = this.code;
    final palette = code == null ? const Palette(Kk.muted4, Kk.stepBg, Icons.remove) : statusPalette(code);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: palette.bg, borderRadius: BorderRadius.circular(7)),
      child: Icon(palette.icon, size: size * .57, color: palette.fg),
    );
  }
}

const placeholderStyle = TextStyle(fontSize: 12, fontStyle: FontStyle.italic, color: Kk.muted4);

enum DocTab { notCounted, count, counted }

/// The fixed bottom bar of the three voucher tabs, with counts. One widget for every inventory
/// screen of a document (KK02, KK04.1–KK04.5, KK05), so its height is the same on all of them:
/// 44 px of tabs, 2 px under them, 8 px above them and the 1 px line above, about 54 px tall.
class DocTabBar extends StatelessWidget {
  const DocTabBar({
    super.key,
    required this.current,
    required this.onSelect,
    required this.notCounted,
    required this.counted,
  });

  static const double tabHeight = 38;

  final DocTab current;
  final ValueChanged<DocTab> onSelect;
  final int notCounted;
  final int counted;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(top: BorderSide(color: Kk.border)),
        boxShadow: [BoxShadow(color: Color(0x0D141B2E), blurRadius: 12, offset: Offset(0, -4))],
      ),
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(9, 8, 9, 2),
          child: Row(
            children: [
              _tab(DocTab.notCounted, 'TS chưa KK', Icons.format_list_bulleted, notCounted, Kk.badgeRed),
              _tab(DocTab.count, 'Kiểm kê', Icons.qr_code_scanner, 0, Kk.primary),
              _tab(DocTab.counted, 'TS đã KK', Icons.assignment_turned_in_outlined, counted, Kk.green),
            ],
          ),
        ),
      ),
    );
  }

  Widget _tab(DocTab tab, String label, IconData icon, int badge, Color badgeColor) {
    final active = tab == current;
    final color = active ? Kk.primary : Kk.muted3;
    return Expanded(
      child: Semantics(
        selected: active,
        button: true,
        label: badge > 0 ? '$label, $badge' : label,
        excludeSemantics: true,
        child: InkWell(
          onTap: active ? null : () => onSelect(tab),
          child: SizedBox(
            height: tabHeight,
            child: Stack(
              children: [
                Positioned(
                  top: 0,
                  left: 8,
                  right: 8,
                  child: Container(
                    height: 3,
                    decoration: BoxDecoration(
                      color: active ? Kk.primary : Colors.transparent,
                      borderRadius: const BorderRadius.vertical(bottom: Radius.circular(3)),
                    ),
                  ),
                ),
                Align(
                  alignment: Alignment.topCenter,
                  child: Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Column(
                      children: [
                        Badge(
                          isLabelVisible: badge > 0,
                          largeSize: 18,
                          offset: const Offset(3, -3),
                          textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w600),
                          backgroundColor: badgeColor,
                          label: Text('$badge', style: const TextStyle(fontFeatures: Kk.tabular)),
                          child: Icon(icon, size: 20, color: color),
                        ),
                        const SizedBox(height: 2),
                        Flexible(
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            child: Text(
                              label,
                              maxLines: 1,
                              style: TextStyle(
                                fontSize: 12,
                                height: 15 / 12,
                                fontWeight: FontWeight.w600,
                                color: color,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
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

/// "Sổ sách 1 Chiếc": label, big number, unit on one baseline.
class QuantityText extends StatelessWidget {
  const QuantityText({super.key, required this.label, required this.quantity, required this.unit, this.size = 18});

  final String label;
  final num quantity;
  final String unit;
  final double size;

  @override
  Widget build(BuildContext context) {
    return Text.rich(
      TextSpan(
        children: [
          TextSpan(
            text: '$label ',
            style: const TextStyle(fontSize: 12.5, color: Kk.muted2),
          ),
          TextSpan(
            text: formatQuantity(quantity),
            style: TextStyle(fontSize: size, fontWeight: FontWeight.w600, color: Kk.ink),
          ),
          if (unit.isNotEmpty)
            TextSpan(
              text: ' $unit',
              style: const TextStyle(fontSize: 12.5, color: Kk.muted2),
            ),
        ],
      ),
      style: const TextStyle(fontFeatures: Kk.tabular),
    );
  }
}

/// The frame of a bottom sheet of the inventory screens: grab handle, a title (with an optional
/// line under it), the close button, then [child] under a hairline. Used through [showKkSheet].
class KkSheet extends StatelessWidget {
  const KkSheet({super.key, required this.title, this.subtitle, this.header, required this.child});

  final String title;
  final String? subtitle;

  /// Between the title and the list, not scrolling (a search field).
  final Widget? header;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final subtitle = this.subtitle;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SheetHandle(),
        Padding(
          padding: EdgeInsets.fromLTRB(16, 4, 4, header == null ? 8 : 0),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Semantics(
                      header: true,
                      child: Text(
                        title,
                        style: const TextStyle(
                          fontSize: 17,
                          height: 24 / 17,
                          fontWeight: FontWeight.w600,
                          color: Kk.ink,
                        ),
                      ),
                    ),
                    if (subtitle != null)
                      Text(
                        subtitle,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 13,
                          height: 18 / 13,
                          color: Kk.muted2,
                          fontFeatures: Kk.tabular,
                        ),
                      ),
                  ],
                ),
              ),
              IconButton(
                tooltip: 'Đóng',
                onPressed: () => Navigator.pop(context),
                icon: const Icon(Icons.close, color: Kk.muted2),
              ),
            ],
          ),
        ),
        ?header,
        const Divider(height: 1, thickness: 1, color: Kk.borderInner),
        Flexible(child: child),
      ],
    );
  }
}

class SheetHandle extends StatelessWidget {
  const SheetHandle({super.key});

  @override
  Widget build(BuildContext context) => Center(
    child: Container(
      width: 40,
      height: 4,
      margin: const EdgeInsets.only(top: 8),
      decoration: BoxDecoration(color: Kk.pillBorder, borderRadius: BorderRadius.circular(2)),
    ),
  );
}

/// Opens a bottom sheet the way every inventory screen does: white, rounded top, at most 80% of
/// the screen, above the keyboard.
Future<T?> showKkSheet<T>(BuildContext context, WidgetBuilder builder) => showModalBottomSheet<T>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .8),
  backgroundColor: Colors.white,
  shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(20))),
  builder: (context) => Padding(
    padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
    child: builder(context),
  ),
);

/// One row of a sheet's list: [child], then a tick when it is the chosen one.
class SheetOption extends StatelessWidget {
  const SheetOption({
    super.key,
    required this.selected,
    required this.onTap,
    required this.semanticLabel,
    required this.child,
    this.minHeight = 52,
  });

  final bool selected;
  final VoidCallback onTap;
  final String semanticLabel;
  final Widget child;
  final double minHeight;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      selected: selected,
      button: true,
      label: semanticLabel,
      excludeSemantics: true,
      child: Material(
        color: selected ? const Color(0xFFEEF2FF) : Colors.white,
        child: InkWell(
          onTap: onTap,
          child: Container(
            constraints: BoxConstraints(minHeight: minHeight),
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
            decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: Kk.borderRow)),
            ),
            child: Row(
              children: [
                Expanded(
                  child: DefaultTextStyle.merge(
                    style: TextStyle(
                      fontSize: 15,
                      color: Kk.ink,
                      fontWeight: selected ? FontWeight.w600 : FontWeight.w400,
                    ),
                    child: child,
                  ),
                ),
                const SizedBox(width: 10),
                Icon(Icons.check, size: 18, color: selected ? Kk.primary : Colors.transparent),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
