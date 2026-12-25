import 'models.dart';

/// Rules of FS "Mapping đọc dữ liệu" section D, per asset code within one inventory document.

enum ResultKind { full, short, over, outside }

class CountResult {
  const CountResult(this.kind, [this.amount = 0]);

  final ResultKind kind;

  /// How many short or over.
  final num amount;

  /// "Đủ", "Thiếu 2", "Thừa 1", "Ngoài KK".
  String get label => switch (kind) {
    ResultKind.full => 'Đủ',
    ResultKind.short => 'Thiếu ${_n(amount)}',
    ResultKind.over => 'Thừa ${_n(amount)}',
    ResultKind.outside => 'Ngoài KK',
  };
}

String _n(num n) => n == n.roundToDouble() ? n.toInt().toString() : n.toString();

/// Quantity text without a trailing ".0".
String formatQuantity(num n) => _n(n);

/// Every inventory row of one asset in one document, with the totals the screens show.
class AssetTally {
  AssetTally({required this.assetCode, required this.book, required List<CountRow> rows, this.reference})
    : rows = List.unmodifiable([...rows]..sort((a, b) => a.performedSortKey.compareTo(b.performedSortKey)));

  final String assetCode;

  /// The DataKK row of this asset in the document; null for an asset outside the document.
  final BookRow? book;

  /// For an asset outside the document: its DataKK row under another document of the data
  /// file, when there is one. Its name and unit are the asset's (CR 2026-12-15, 2.5).
  final BookRow? reference;

  /// Every inventory row by performed date and time, synced and pending, rows marked as deleted
  /// included: the list of "Chi tiết lần quét". The figures are made from [valid] alone.
  final List<CountRow> rows;

  /// The rows that count: not marked as deleted (CR 2026-12-15, 2.4).
  late final List<CountRow> valid = List.unmodifiable([
    for (final r in rows)
      if (!r.deleted) r,
  ]);

  bool get inDocument => book != null;

  String get assetName => book?.assetName ?? _referenceOr((b) => b.assetName, (r) => r.assetName);
  String get unit => book?.unit ?? _referenceOr((b) => b.unit, (r) => r.unit);
  num get bookQuantity => book?.bookQuantity ?? 0;

  String _referenceOr(String Function(BookRow) fromBook, String Function(CountRow) fromRow) {
    final reference = this.reference;
    if (reference != null) return fromBook(reference);
    return rows.isEmpty ? '' : fromRow(valid.isEmpty ? rows.first : valid.first);
  }

  /// "Đã quét" / "Thực tế": sum of counted quantities, correction rows included.
  int get total => valid.fold(0, (sum, r) => sum + r.countedQuantity);

  bool get hasNotFound => valid.any((r) => r.statusCode == AssetStatus.notFound);

  /// A row that counts and records 0 on purpose: Xác nhận only lets 0 through under status 03
  /// or a status whose default quantity (SLKK) is 0, e.g. 06 and 08.
  bool get hasZeroRow => valid.any((r) => r.countedQuantity == 0);

  /// "TS đã KK": at least one row that counts and (a non-zero total, a row with status 03, or
  /// a row that records 0). Without the last, an asset confirmed with 0 under a status of
  /// default quantity 0 would stay in "TS chưa KK" with a row nobody can see or mark as
  /// deleted. Rows that cancel each other out (5 then -5) still leave the asset uncounted.
  /// An asset whose rows are all marked as deleted is uncounted again.
  bool get counted => valid.isNotEmpty && (total != 0 || hasNotFound || hasZeroRow);

  /// Whether a row that counts was taken under the department [code].
  bool countedIn(String code) => valid.any((r) => r.department.code == code);

  CountResult get result {
    if (!inDocument) return const CountResult(ResultKind.outside);
    final diff = total - bookQuantity;
    if (diff == 0) return const CountResult(ResultKind.full);
    return diff < 0 ? CountResult(ResultKind.short, -diff) : CountResult(ResultKind.over, diff);
  }

  /// Quantity per status code, in order of first appearance; groups summing to 0 are left out.
  List<({String code, String name, int quantity})> get statusGroups {
    final sums = <String, int>{};
    final names = <String, String>{};
    for (final r in valid) {
      sums[r.statusCode] = (sums[r.statusCode] ?? 0) + r.countedQuantity;
      names.putIfAbsent(r.statusCode, () => r.statusName);
    }
    return [
      for (final e in sums.entries)
        if (e.value != 0) (code: e.key, name: names[e.key]!, quantity: e.value),
    ];
  }

  /// "Đổi trạng thái": an asset of the document with a status other than its book status whose
  /// rows add up to more than 0.
  bool get statusChanged {
    final book = this.book;
    if (book == null) return false;
    return statusGroups.any((g) => g.code != book.statusCode && g.quantity > 0);
  }

  /// "BP mới": departments other than the book department whose rows add up to more than 0.
  List<Department> get newDepartments {
    final book = this.book;
    if (book == null) return const [];
    final sums = <String, int>{};
    final departments = <String, Department>{};
    for (final r in valid) {
      sums[r.department.code] = (sums[r.department.code] ?? 0) + r.countedQuantity;
      departments.putIfAbsent(r.department.code, () => r.department);
    }
    return [
      for (final e in sums.entries)
        if (e.key != book.department.code && e.value > 0) departments[e.key]!,
    ];
  }

  /// "Đổi BP": an asset of the document with a department code other than its book department
  /// whose rows add up to more than 0. An asset outside the document never has it.
  bool get departmentChanged => newDepartments.isNotEmpty;
}

class Progress {
  const Progress(this.counted, this.total);

  final int counted;
  final int total;

  int get remaining => total - counted;
  int get percent => total == 0 ? 0 : (counted * 100 / total).round();

  DocumentState get state => counted == 0
      ? DocumentState.notStarted
      : counted >= total
      ? DocumentState.done
      : DocumentState.inProgress;
}

/// "Chưa kiểm", "Đang kiểm", "Hoàn thành" (FS CT field 8).
enum DocumentState { notStarted, inProgress, done }

/// One inventory document with its assets and inventory rows.
class DocumentView {
  DocumentView._(this.document, this.departments, this.assets, this.outside, this._hidden);

  final String document;

  /// Departments of the document in DataKK order.
  final List<Department> departments;

  /// Assets of the document in DataKK order.
  final List<AssetTally> assets;

  /// Counted assets outside the document (an asset adjusted back to 0 is hidden).
  final List<AssetTally> outside;

  List<AssetTally> assetsOf(Department? department) => department == null
      ? assets
      : [
          for (final a in assets)
            if (a.book!.department == department) a,
        ];

  Progress progress([Department? department]) {
    final list = assetsOf(department);
    return Progress(list.where((a) => a.counted).length, list.length);
  }

  /// The counted assets outside the document that belong to [department]: every one of them
  /// under "Tất cả", otherwise those with a row that counts taken under that department code
  /// (one asset may belong to several departments).
  List<AssetTally> outsideOf(Department? department) => department == null
      ? outside
      : [
          for (final a in outside)
            if (a.countedIn(department.code)) a,
        ];

  /// "TS đã KK" under the department filter: the counted assets of the document, then the
  /// ones outside it. The list of KK05 and the badge of its tab are both this.
  List<AssetTally> countedOf(Department? department) => [
    for (final a in assetsOf(department))
      if (a.counted) a,
    ...outsideOf(department),
  ];

  /// Assets outside the document whose rows no longer count (adjusted back to 0, or every row
  /// marked as deleted): listed nowhere, yet their rows are still theirs.
  final List<AssetTally> _hidden;

  /// [asset], or the tally of an asset outside the document that is no longer listed: what
  /// "Chi tiết lần quét" keeps showing after the last row of such an asset was marked as deleted.
  AssetTally? withRows(String assetCode) {
    final listed = asset(assetCode);
    if (listed != null) return listed;
    for (final a in _hidden) {
      if (a.assetCode == assetCode) return a;
    }
    return null;
  }

  AssetTally? asset(String assetCode) {
    for (final a in assets) {
      if (a.assetCode == assetCode) return a;
    }
    for (final a in outside) {
      if (a.assetCode == assetCode) return a;
    }
    return null;
  }
}

/// The book data and the inventory rows of one plant and period.
class InventoryBook {
  InventoryBook({
    required List<BookRow> bookRows,
    required List<CountRow> fileRows,
    required List<CountRow> pendingRows,
  }) : bookRows = List.unmodifiable(bookRows),
       countRows = _merge(fileRows, pendingRows);

  final List<BookRow> bookRows;

  /// Report rows and rows waiting on this device, one per transaction id.
  final List<CountRow> countRows;

  static List<CountRow> _merge(List<CountRow> file, List<CountRow> pending) {
    final ids = {for (final r in file) r.transactionId};
    return List.unmodifiable([...file, ...pending.where((r) => !ids.contains(r.transactionId))]);
  }

  /// Document numbers in ascending order (FS CT field 6).
  List<String> get documents => ({for (final r in bookRows) r.document}.toList()..sort());

  DocumentView document(String document) {
    final departments = <Department>[];
    final books = <String, BookRow>{};
    for (final r in bookRows) {
      if (r.document != document) continue;
      if (!departments.contains(r.department)) departments.add(r.department);
      books.putIfAbsent(r.assetCode, () => r);
    }
    final rowsByAsset = <String, List<CountRow>>{};
    for (final r in countRows) {
      if (r.document != document) continue;
      (rowsByAsset[r.assetCode] ??= []).add(r);
    }
    final assets = [
      for (final b in books.values)
        AssetTally(assetCode: b.assetCode, book: b, rows: rowsByAsset[b.assetCode] ?? const []),
    ];
    final allOutside = [
      for (final e in rowsByAsset.entries)
        if (!books.containsKey(e.key))
          AssetTally(assetCode: e.key, book: null, rows: e.value, reference: elsewhere(e.key, document)),
    ];
    return DocumentView._(
      document,
      List.unmodifiable(departments),
      List.unmodifiable(assets),
      List.unmodifiable(allOutside.where((a) => a.counted)),
      List.unmodifiable(allOutside.where((a) => !a.counted)),
    );
  }

  /// The DataKK row of [assetCode] under a document other than [document], if any: where an
  /// asset outside the open document takes its name and unit from.
  BookRow? elsewhere(String assetCode, String document) {
    for (final r in bookRows) {
      if (r.assetCode == assetCode && r.document != document) return r;
    }
    return null;
  }

  /// The DataKK row an asset code typed by hand stands for (KK04.5): compared without regard to
  /// letter case over the whole sheet, the row of [document] first (TH1), then any other (TH2).
  /// Null when the data file does not know the code (TH3).
  BookRow? findTyped(String typed, String document) {
    final wanted = typed.trim().toLowerCase();
    if (wanted.isEmpty) return null;
    BookRow? other;
    for (final r in bookRows) {
      if (r.assetCode.toLowerCase() != wanted) continue;
      if (r.document == document) return r;
      other ??= r;
    }
    return other;
  }

  /// Other documents of the data file that list this asset (KK-MSG19).
  List<String> otherDocumentsWith(String assetCode, String document) => {
    for (final r in bookRows)
      if (r.assetCode == assetCode && r.document != document) r.document,
  }.toList()..sort();
}
