// Copy of shared/kdf-test-vectors.json for tests that run on a device, where the repo is
// not readable. test/kdf_test.dart fails if this copy drifts from the shared file.
const kdfVectorsJson = r'''
{
  "algorithm": "PBKDF2-HMAC-SHA256",
  "dk_length": 32,
  "encoding": "base64url without padding",
  "normalization": "NFC, then UTF-8",
  "vectors": [
    {
      "password": "password",
      "salt": "c2FsdHNhbHRzYWx0c2FsdA",
      "iterations": 1000,
      "dk": "8nX7hwFEzIB8aPajJTYK8weHQc5Ngz0pFVAKvSu4jQA"
    },
    {
      "password": "correct horse battery staple",
      "salt": "AAECAwQFBgcICQoLDA0ODw",
      "iterations": 600000,
      "dk": "7xdxRO7JQgy8EJPSqLNEqSvFBtDU7JwCjdGfgyTYweY"
    },
    {
      "password": "Mật khẩu tiếng Việt 123",
      "salt": "_-_-_-_-_-_-_-_-_-_-_w",
      "iterations": 600000,
      "dk": "MdULgvNy0qTSWyDuhaMvizlYV8PBSk1D-Kw0adpCQvE"
    },
    {
      "password": "Mật khẩu tiếng Việt 123",
      "salt": "_-_-_-_-_-_-_-_-_-_-_w",
      "iterations": 600000,
      "dk": "MdULgvNy0qTSWyDuhaMvizlYV8PBSk1D-Kw0adpCQvE",
      "note": "NFD input; must equal the NFC vector above"
    }
  ]
}
''';
