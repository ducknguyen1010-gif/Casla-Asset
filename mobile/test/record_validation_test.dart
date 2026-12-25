import 'package:casla_asset/src/inventory/entry.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const valid = {
    'document': '6731',
    'department_code': 'BP',
    'department_name': '',
    'asset_code': 'TS',
    'asset_name': '',
    'device': 'TC22 #ABC',
    'transaction_id': 'ABC-20261217170000-000153',
    'status': '01 - Tốt',
    'book_quantity': 0,
    'counted_quantity': -1000000,
    'performed_date': '17/12/2026',
    'performed_time': '17:13:04',
    'note': '',
    'unit': '',
  };
  test('accepts a valid wire record and rejects individual invalid fields', () {
    expect(recordProblem(valid), isNull);
    for (final bad in <String, Object>{
      'document': '  =1',
      'department_code': ' ',
      'asset_code': '-A',
      'asset_name': '@a',
      'device': '',
      'transaction_id': 'ABC',
      'status': '1 - Tốt',
      'book_quantity': -1,
      'counted_quantity': 1000001,
      'performed_date': '2026-12-17',
      'performed_time': '24:00:00',
      'note': 'a' * 501,
      'unit': '+1',
    }.entries) {
      expect(recordProblem({...valid, bad.key: bad.value}), isNotNull, reason: bad.key);
    }
  });
}
