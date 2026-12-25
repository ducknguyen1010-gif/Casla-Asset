import 'package:unorm_dart/unorm_dart.dart' as unorm;

/// The content of an asset label (FS "Tổng quan" – "QR tài sản"): six "Label: value" lines.
class AssetQr {
  const AssetQr({required this.assetCode, this.departmentCode = '', this.assetName = '', this.departmentName = ''});

  final String assetCode;

  /// Empty when the label has no "Mã BP" (labels printed before the Gen QR file had that line,
  /// or an asset with no department yet). The row written never takes its department from here.
  final String departmentCode;

  /// Only used for an asset outside the open document.
  final String assetName;
  final String departmentName;
}

/// Lower case, no diacritics, single spaces: labels typed by a PDA in keyboard mode may lose
/// their accents ("Ma TS:"), so labels are compared in this form.
String _plain(String text) => unorm
    .nfd(text)
    .replaceAll(RegExp(r'[̀-ͯ]'), '')
    .replaceAll('đ', 'd')
    .replaceAll('Đ', 'D')
    .toLowerCase()
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

const _assetCode = 'ma ts';
const _assetName = 'ten ts';
const _departmentCode = 'ma bp';
const _departmentName = 'bp su dung';

/// Reads the label by its "Label:" lines, in any order. Returns null when the text is not an asset
/// label: no "Mã TS:" line, or an empty one (KK-MSG01). The other lines may be missing or empty:
/// the FS makes "Mã BP" mandatory too, but labels without it are in use (decided 2026-12-10).
AssetQr? parseAssetQr(String raw) {
  final values = <String, String>{};
  for (final line in raw.split(RegExp(r'\r\n|\r|\n'))) {
    final colon = line.indexOf(':');
    if (colon <= 0) continue;
    final label = _plain(line.substring(0, colon));
    final value = line.substring(colon + 1).replaceAll(' ', ' ').trim();
    values.putIfAbsent(label, () => value);
  }
  final assetCode = values[_assetCode];
  if (assetCode == null || assetCode.isEmpty) return null;
  return AssetQr(
    assetCode: assetCode,
    departmentCode: values[_departmentCode] ?? '',
    assetName: values[_assetName] ?? '',
    departmentName: values[_departmentName] ?? '',
  );
}
