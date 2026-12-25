import 'package:casla_asset/src/inventory/entry.dart';
import 'package:casla_asset/src/inventory/models.dart';
import 'package:flutter_test/flutter_test.dart';

const _inUse = AssetStatus('01', 'Đang sử dụng');
const _broken = AssetStatus('05', 'Hỏng chờ sửa chữa');
const _notFound = AssetStatus('03', 'Không tìm thấy', defaultQuantity: 0);
const _lent = AssetStatus('06', 'Đang cho mượn', defaultQuantity: 2);
const _bp = Department('671101041', 'Phòng IT');

void main() {
  group('master data', () {
    test('reads default quantities and departments, and does without them', () {
      final master = MasterData.fromJson({
        'plants': [
          {'plant': '6711', 'plant_name': 'NM 1', 'company_name': 'C'},
        ],
        'statuses': [
          {'code': '01', 'name': 'Đang sử dụng', 'default_quantity': null},
          {'code': '03', 'name': 'Không tìm thấy', 'default_quantity': 0},
          {'code': '06', 'name': 'Đang cho mượn', 'default_quantity': 2.0},
          {'code': '07', 'name': 'x', 'default_quantity': 1.5},
        ],
        'departments': [
          {'plant': '6711', 'code': '671101042', 'name': 'Kho'},
          {'plant': '6712', 'code': '671201001', 'name': 'Khác'},
          {'plant': '6711', 'code': '671101041', 'name': 'Phòng IT'},
        ],
      });
      expect([for (final s in master.statuses) s.defaultQuantity], [null, 0, 2, null]);
      expect([for (final d in master.departmentsOf('6711')) d.code], ['671101041', '671101042']);
      expect(master.departmentsOf('6799'), isEmpty);

      // The copy kept on the device carries both.
      final again = MasterData.fromJson(master.toJson());
      final viewer = MasterData.fromJson({...master.toJson(), 'rights': ['view']});
      expect(MasterData.fromJson(viewer.toJson()).canCount, isFalse);
      expect(again.canCount, isTrue);
      expect([for (final s in again.statuses) s.defaultQuantity], [null, 0, 2, null]);
      expect(again.departmentsOf('6711'), hasLength(2));

      // A server from before the CR sends neither.
      final old = MasterData.fromJson({
        'plants': <Object?>[],
        'statuses': [
          {'code': '03', 'name': 'Không tìm thấy'},
        ],
      });
      expect(old.statuses.single.defaultQuantity, isNull);
      expect(old.departments, isEmpty);
    });
  });

  group('periods', () {
    test('shift across the year', () {
      expect(const Period(12, 2026).shift(1), const Period(1, 2027));
      expect(const Period(1, 2027).shift(-1), const Period(12, 2026));
      expect(const Period(6, 2026).shift(0), const Period(6, 2026));
    });
  });

  group('default SL kiểm kê', () {
    int of(AssetStatus? status, {bool inDocument = true, num book = 5, int scanned = 0}) =>
        defaultQuantity(status: status, inDocument: inDocument, bookQuantity: book, scanned: scanned);

    test('the default of the status when the master data gives one', () {
      expect(of(_notFound), 0);
      expect(of(_lent, scanned: 4), 2);
      expect(of(_lent, inDocument: false), 2);
    });

    test('what is still missing of an asset of the document, at least 1', () {
      expect(of(_inUse), 5);
      expect(of(_inUse, scanned: 3), 2);
      expect(of(_inUse, scanned: 5), 1);
      expect(of(_inUse, scanned: 9), 1);
      expect(of(_inUse, book: 0), 1);
      expect(of(null, scanned: 1), 4);
    });

    test('1 for an asset outside the document', () {
      expect(of(_inUse, inDocument: false, book: 0, scanned: 3), 1);
    });

    test('status 03 without a default in the master data is an ordinary status', () {
      expect(of(const AssetStatus('03', 'Không tìm thấy')), 5);
    });
  });

  group('SL kiểm kê when the status changes', () {
    int? change(AssetStatus? from, AssetStatus to, {int scanned = 1}) =>
        quantityOnStatusChange(from: from, to: to, inDocument: true, bookQuantity: 5, scanned: scanned);

    test('to a status with a default: that default', () {
      expect(change(_inUse, _notFound), 0);
      expect(change(_notFound, _lent), 2);
    });

    test('from a status with a default to one without: the normal default', () {
      expect(change(_notFound, _inUse), 4);
    });

    test('between two statuses without a default: what is typed stays', () {
      expect(change(_inUse, _broken), isNull);
      expect(change(null, _broken), isNull);
    });
  });

  group('checks of Xác nhận, in order', () {
    String? check(
      String quantity, {
      AssetStatus? status = _inUse,
      Department? department = _bp,
      int scanned = 0,
      bool totals = true,
    }) => entryProblem(
      assetCode: 'A1',
      quantityText: quantity,
      status: status,
      department: department,
      scanned: scanned,
      checkTotals: totals,
    );

    test('an empty quantity comes first (KK-MSG07)', () {
      expect(check('', status: null, department: null), 'Vui lòng nhập SL kiểm kê.');
      expect(check('-', status: null, department: null), 'Vui lòng nhập SL kiểm kê.');
    });

    test('then the status (KK-MSG08), then the department (KK-MSG09)', () {
      expect(check('1', status: null, department: null), 'Vui lòng chọn Trạng thái kiểm kê.');
      expect(check('1', department: null), 'Vui lòng chọn BP sử dụng kiểm kê.');
    });

    test('0 only under status 03 or a status whose default is 0 (KK-MSG18)', () {
      expect(
        check('0'),
        'SL kiểm kê = 0 không áp dụng cho trạng thái 01 · Đang sử dụng. '
        'Vui lòng nhập SL hoặc chọn trạng thái khác.',
      );
      expect(check('0', status: _lent), contains('06 · Đang cho mượn'));
      expect(check('0', status: _notFound), isNull);
      expect(check('0', status: const AssetStatus('03', 'Không tìm thấy')), isNull);
      expect(check('0', status: const AssetStatus('04', 'Chờ thanh lý', defaultQuantity: 0)), isNull);
    });

    test('the total may not go below 0 (KK-MSG16)', () {
      expect(check('-3', scanned: 2), 'Tổng SL kiểm kê của A1 sau điều chỉnh không được nhỏ hơn 0 (đã quét 2).');
      expect(check('-2', scanned: 2), isNull);
      expect(check('-1', status: _notFound, scanned: 0), contains('không được nhỏ hơn 0'));
    });

    test('KK-MSG18 before KK-MSG16, and both after the missing fields', () {
      expect(check('0', department: null), 'Vui lòng chọn BP sử dụng kiểm kê.');
      expect(check('-1', status: null), 'Vui lòng chọn Trạng thái kiểm kê.');
    });

    test('status 03 takes a quantity now', () {
      expect(check('2', status: _notFound), isNull);
    });

    test('the limits the server has are kept', () {
      expect(check('1000001'), 'SL kiểm kê phải nằm trong khoảng từ -1.000.000 đến 1.000.000.');
      expect(check('1', department: const Department('=671101041', 'x')), contains('Mã BP'));
    });

    test('an asset outside the document entered by hand takes any whole number', () {
      expect(check('0', totals: false), isNull);
      expect(check('-4', totals: false), isNull);
      expect(check('', totals: false), 'Vui lòng nhập SL kiểm kê.');
      expect(check('1', status: null, totals: false), 'Vui lòng chọn Trạng thái kiểm kê.');
    });
  });

  group('note of a row', () {
    test('a scanned asset of the document: what the user typed', () {
      expect(composeNote(inDocument: true, typed: ' ở kho '), 'ở kho');
      expect(composeNote(inDocument: true, typed: ''), '');
    });

    test('a scanned asset outside the document is marked', () {
      expect(composeNote(inDocument: false, typed: ''), 'Không có trong BBKK');
      expect(composeNote(inDocument: false, typed: 'tầng 2'), 'Không có trong BBKK. tầng 2');
    });

    test('entered by hand: the reason first', () {
      expect(
        composeNote(manualReason: manualReasons[1], inDocument: true, typed: ''),
        'Nhập tay: Tem QR hỏng, mờ, rách',
      );
      expect(
        composeNote(manualReason: manualReasons[0], inDocument: false, typed: 'tầng 2'),
        'Nhập tay: Tem QR bị mất. Không có trong BBKK. tầng 2',
      );
      expect(
        composeNote(manualReason: manualReasons[3], inDocument: false, typed: ''),
        'Nhập tay: Thiết bị quét lỗi. Không có trong BBKK',
      );
    });

    test('the reasons, the second one proposed', () {
      expect(manualReasons, ['Tem QR bị mất', 'Tem QR hỏng, mờ, rách', 'TS chưa được dán tem QR', 'Thiết bị quét lỗi']);
      expect(manualReasons[defaultManualReason], 'Tem QR hỏng, mờ, rách');
    });
  });

  group('codes are never cut or cleaned', () {
    test('asset code', () {
      expect(assetCodeProblem('20000146-0'), isNull);
      expect(assetCodeProblem('=1+1'), isNotNull);
      expect(assetCodeProblem('A' * 41), isNotNull);
    });
  });
}
