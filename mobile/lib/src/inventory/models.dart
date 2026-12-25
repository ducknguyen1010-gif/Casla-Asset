/// Data of the inventory part, read from the Excel files on OneDrive (system prompt §9, FS sheet
/// "Mapping đọc dữ liệu").
library;

class Plant {
  const Plant({required this.code, required this.name, required this.companyName});

  final String code;
  final String name;
  final String companyName;

  factory Plant.fromJson(Map<String, dynamic> json) => Plant(
    code: json['plant'] as String,
    name: json['plant_name'] as String,
    companyName: json['company_name'] as String? ?? '',
  );

  Map<String, dynamic> toJson() => {'plant': code, 'plant_name': name, 'company_name': companyName};
}

class AssetStatus {
  const AssetStatus(this.code, this.name, {this.defaultQuantity});

  final String code;
  final String name;

  /// "SLKK" of "DM Trạng thái": the SL kiểm kê proposed when this status is chosen. Null when
  /// the sheet leaves it empty, or the server (or the copy on the device) predates the column.
  final int? defaultQuantity;

  static const notFound = '03';
  static const outsideDocument = '07';

  /// "01 - Đang sử dụng", the form used in the files (DataKK column I, report column K).
  String get fileText => '$code - $name';

  /// "01 · Đang sử dụng", the form shown on screen.
  String get label => '$code · $name';

  factory AssetStatus.fromJson(Map<String, dynamic> json) {
    final quantity = json['default_quantity'];
    return AssetStatus(
      json['code'] as String,
      json['name'] as String,
      defaultQuantity: quantity is num && quantity.isFinite && quantity == quantity.roundToDouble()
          ? quantity.toInt()
          : null,
    );
  }

  Map<String, dynamic> toJson() => {'code': code, 'name': name, 'default_quantity': ?defaultQuantity};

  @override
  bool operator ==(Object other) => other is AssetStatus && other.code == code;

  @override
  int get hashCode => code.hashCode;
}

class MasterData {
  const MasterData({required this.plants, required this.statuses, this.departments = const [], this.canCount = true});

  final bool canCount;

  final List<Plant> plants;
  final List<AssetStatus> statuses;

  /// Sheet "BP sử dụng" of the master data, every plant together. Empty when the server (or the
  /// copy on the device) predates the sheet.
  final List<PlantDepartment> departments;

  /// The departments of [plant], by code.
  List<Department> departmentsOf(String plant) {
    final seen = <String>{};
    return [
      for (final d in departments)
        if (d.plant == plant && seen.add(d.department.code)) d.department,
    ]..sort((a, b) => a.code.compareTo(b.code));
  }

  /// Name of a status code from "DM Trạng thái"; falls back to the name found in the file.
  AssetStatus status(String code, {String fallbackName = ''}) {
    for (final s in statuses) {
      if (s.code == code) return s;
    }
    return AssetStatus(code, fallbackName);
  }

  Plant? plant(String code) {
    for (final p in plants) {
      if (p.code == code) return p;
    }
    return null;
  }

  factory MasterData.fromJson(Map<String, dynamic> json) => MasterData(
    canCount: json['rights'] is List ? (json['rights'] as List).contains('count') : json['canCount'] != false,
    plants: [for (final p in json['plants'] as List) Plant.fromJson(p as Map<String, dynamic>)],
    statuses: [for (final s in json['statuses'] as List) AssetStatus.fromJson(s as Map<String, dynamic>)],
    departments: [
      for (final d in (json['departments'] as List? ?? const []))
        if (d is Map<String, dynamic> && d['plant'] is String && d['code'] is String)
          PlantDepartment(d['plant'] as String, Department(d['code'] as String, d['name'] as String? ?? '')),
    ],
  );

  Map<String, dynamic> toJson() => {
    'canCount': canCount,
    'plants': [for (final p in plants) p.toJson()],
    'statuses': [for (final s in statuses) s.toJson()],
    'departments': [
      for (final d in departments) {'plant': d.plant, 'code': d.department.code, 'name': d.department.name},
    ],
  };
}

/// A department of a plant, from the master data.
class PlantDepartment {
  const PlantDepartment(this.plant, this.department);

  final String plant;
  final Department department;
}

/// An inventory period: a month (FS CT field 2; CR 2026-12-15: the previous, the current or the
/// next month of the device's clock).
class Period {
  const Period(this.month, this.year);

  factory Period.of(DateTime time) => Period(time.month, time.year);

  /// The period [months] after this one (before, when negative).
  Period shift(int months) => Period.of(DateTime(year, month + months));

  final int month;
  final int year;

  /// MMYY, used in folder and file names.
  String get code => '${month.toString().padLeft(2, '0')}${(year % 100).toString().padLeft(2, '0')}';

  /// "T12/2026".
  String get label => 'T$month/$year';

  @override
  bool operator ==(Object other) => other is Period && other.month == month && other.year == year;

  @override
  int get hashCode => Object.hash(month, year);
}

String dataFileName(String plant, Period period) => 'Data-$plant-${period.code}.xlsx';
String reportFileName(String plant, Period period) => 'BBKK-$plant-${period.code}.xlsx';

class Department {
  const Department(this.code, this.name);

  final String code;
  final String name;

  String get label => '$code · $name';

  @override
  bool operator ==(Object other) => other is Department && other.code == code;

  @override
  int get hashCode => code.hashCode;
}

/// One row of sheet "DataKK" (columns A–I).
class BookRow {
  const BookRow({
    required this.document,
    required this.department,
    required this.assetCode,
    required this.assetName,
    required this.unit,
    required this.bookQuantity,
    required this.statusCode,
    required this.statusName,
  });

  final String document;
  final Department department;
  final String assetCode;
  final String assetName;
  final String unit;
  final num bookQuantity;
  final String statusCode;

  /// Name as written in the file, used only when "DM Trạng thái" lacks the code.
  final String statusName;
}

/// One inventory row: a row of sheet "Mẫu BBKK", or a row still waiting in the device queue.
class CountRow {
  const CountRow({
    required this.transactionId,
    required this.document,
    required this.department,
    required this.assetCode,
    required this.assetName,
    required this.unit,
    required this.bookQuantity,
    required this.countedQuantity,
    required this.statusCode,
    required this.statusName,
    required this.note,
    required this.performedDate,
    required this.performedTime,
    required this.device,
    required this.synced,
    this.deleted = false,
    this.deletedAt = '',
    this.deletedDevice = '',
  });

  final String transactionId;
  final String document;
  final Department department;
  final String assetCode;
  final String assetName;
  final String unit;
  final num bookQuantity;
  final int countedQuantity;
  final String statusCode;
  final String statusName;
  final String note;

  /// dd/MM/yyyy and HH:mm:ss, as written in columns M and N.
  final String performedDate;
  final String performedTime;
  final String device;

  /// In the report file ("Đã đồng bộ") rather than only on this device ("Chờ đồng bộ").
  final bool synced;

  /// Marked "X" in column "Đánh dấu xóa" of the report (CR 2026-12-15): the row is still listed
  /// among the scans of its asset, and counts in no figure.
  final bool deleted;

  /// When and on which device the mark was made, as written in the report; empty when unknown.
  final String deletedAt;
  final String deletedDevice;

  /// A row of the file that has no transaction id is known by its place in the sheet instead.
  static const rowIdPrefix = 'row-';

  /// Whether the server can find this row to mark it as deleted: it is in the file, under a
  /// transaction id, and not marked yet.
  bool get canBeMarkedDeleted => synced && !deleted && !transactionId.startsWith(rowIdPrefix);

  /// Sort key from the performed date and time; rows with an unreadable date sort first.
  String get performedSortKey {
    final d = performedDate.split('/');
    if (d.length != 3) return '';
    return '${d[2]}${d[1].padLeft(2, '0')}${d[0].padLeft(2, '0')} $performedTime';
  }

  /// The record sent to `POST /inventory/{plant}/{period}/records`.
  Map<String, dynamic> toRecordJson() => {
    'transaction_id': transactionId,
    'document': document,
    'department_code': department.code,
    'department_name': department.name,
    'asset_code': assetCode,
    'asset_name': assetName,
    'unit': unit,
    'book_quantity': bookQuantity,
    'counted_quantity': countedQuantity,
    'status': '$statusCode - $statusName',
    'note': note,
    'performed_date': performedDate,
    'performed_time': performedTime,
    'device': device,
  };

  factory CountRow.fromRecordJson(Map<String, dynamic> json, {required bool synced}) {
    final status = json['status'] as String;
    final dash = status.indexOf('-');
    return CountRow(
      transactionId: json['transaction_id'] as String,
      document: json['document'] as String,
      department: Department(json['department_code'] as String, json['department_name'] as String),
      assetCode: json['asset_code'] as String,
      assetName: json['asset_name'] as String,
      unit: json['unit'] as String? ?? '',
      bookQuantity: json['book_quantity'] as num,
      countedQuantity: json['counted_quantity'] as int,
      statusCode: dash < 0 ? status.trim() : status.substring(0, dash).trim(),
      statusName: dash < 0 ? '' : status.substring(dash + 1).trim(),
      note: json['note'] as String? ?? '',
      performedDate: json['performed_date'] as String,
      performedTime: json['performed_time'] as String,
      device: json['device'] as String,
      synced: synced,
    );
  }
}
