import 'package:casla_asset/src/auth/kdf.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('minPasswordLength is 4 for local mode', () {
    expect(minPasswordLength, 4);
  });

  test('password length counts characters of the NFC form', () {
    // "ệ" written as e + two combining marks is one character.
    expect(passwordLength('Việt'), 4);
    expect(passwordLength('1234'), 4);
  });

  test('two spellings of one password are the same password', () {
    const composed = 'Mật khẩu 1';
    const decomposed = 'Mật khẩu 1';
    expect(composed, isNot(decomposed));
    expect(samePassword(composed, decomposed), isTrue);
    expect(samePassword(composed, 'Mat khau 1'), isFalse);
  });
}
