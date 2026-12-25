import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../auth/api_client.dart';
import '../auth/kdf.dart';
import '../auth/session_controller.dart';
import 'brand.dart';
import 'theme.dart';
import 'widgets.dart';

/// DN02 on the design canvas. [forced] is the first sign-in with a temporary password: no way
/// out except signing out. Otherwise it is opened from the home screen and can be closed.
class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({super.key, required this.controller, required this.forced});

  final SessionController controller;
  final bool forced;

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _again = TextEditingController();
  bool _show = false;
  bool _busy = false;
  bool _done = false;
  bool _signingOut = false;
  String? _currentError;
  ({NoticeKind kind, String title, String? text})? _message;

  String get _currentLabel => widget.forced ? 'Mật khẩu tạm' : 'Mật khẩu hiện tại';

  @override
  void initState() {
    super.initState();
    for (final c in [_current, _next, _again]) {
      c.addListener(() => setState(() {}));
    }
  }

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    _again.dispose();
    super.dispose();
  }

  // Checked here: the server never sees the password itself, only its derived key.
  bool get _longEnough => passwordLength(_next.text) >= minPasswordLength;
  // Compared as the KDF hashes them (NFC): the same Vietnamese password typed with another
  // keyboard is not a new password, although its characters differ.
  bool get _differs => _next.text.isNotEmpty && !samePassword(_next.text, _current.text);
  bool get _matches => _again.text.isNotEmpty && samePassword(_again.text, _next.text);
  bool get _valid => _current.text.isNotEmpty && _longEnough && _differs && _matches;

  Future<void> _submit() async {
    if (_busy || !_valid) return;
    setState(() {
      _busy = true;
      _currentError = null;
      _message = null;
    });
    try {
      await widget.controller.changePassword(_current.text, _next.text);
      if (mounted) setState(() => _done = true);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        switch (e.code) {
          case 'invalid_credentials':
            _currentError = '$_currentLabel không đúng';
            _current.clear();
          case 'rate_limited':
            _message = (
              kind: NoticeKind.warning,
              title: 'Bạn đã thử quá nhiều lần',
              text: 'Vui lòng đợi vài phút rồi thử lại.',
            );
          case 'session_invalid':
            break; // The app root returns to the sign-in screen.
          case 'password_conflict':
            // Another request of this session changed the password first; the session lives on.
            _message = (
              kind: NoticeKind.warning,
              title: 'Mật khẩu vừa được đổi',
              text: 'Một thao tác đổi mật khẩu khác của bạn đã hoàn tất trước. Lần đổi này không được áp dụng.',
            );
          default:
            _message = (
              kind: NoticeKind.error,
              title: 'Chưa lưu được mật khẩu mới',
              text: 'Máy chủ đang gặp sự cố. Vui lòng thử lại sau ít phút.',
            );
        }
      });
    } on NetworkException {
      if (!mounted) return;
      setState(
        () => _message = (
          kind: NoticeKind.warning,
          title: 'Chưa lưu được mật khẩu mới',
          text:
              'Không kết nối được máy chủ. ${widget.forced ? 'Mật khẩu tạm' : 'Mật khẩu cũ'} vẫn còn hiệu lực; thử lại khi có mạng.',
        ),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _signOut() async {
    setState(() => _signingOut = true);
    try {
      await widget.controller.logout();
    } on Object {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Cần có mạng để đăng xuất. Thử lại khi có kết nối.')));
    } finally {
      if (mounted) setState(() => _signingOut = false);
    }
  }

  void _finish() {
    if (widget.forced) {
      widget.controller.acknowledgePasswordChanged();
    } else {
      Navigator.of(context).pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final headerAction = widget.forced
        ? TextButton.icon(
            onPressed: _busy || _signingOut || _done ? null : _signOut,
            style: TextButton.styleFrom(
              foregroundColor: Colors.white,
              disabledForegroundColor: Colors.white60,
              minimumSize: const Size(44, 44),
            ),
            icon: const Icon(Icons.logout, size: 18),
            label: const Text('Đăng xuất'),
          )
        : IconButton(
            onPressed: _busy ? null : () => Navigator.of(context).pop(),
            tooltip: 'Đóng',
            color: Colors.white,
            icon: const Icon(Icons.close),
          );

    return PopScope(
      canPop: !widget.forced && !_busy,
      child: Scaffold(
        backgroundColor: Colors.white,
        body: AnnotatedRegion<SystemUiOverlayStyle>(
          value: SystemUiOverlayStyle.light,
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                BrandHeader(action: _done ? null : headerAction),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 38, 22, 24),
                  child: Theme(data: brandFormTheme(Theme.of(context)), child: _done ? _success() : _form()),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _form() {
    final message = _message;
    return AutofillGroup(
      // Never offer to save: temporary passwords and shared scanners.
      onDisposeAction: AutofillContextAction.cancel,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          BrandTitle(
            title: widget.forced ? 'Đặt mật khẩu mới' : 'Đổi mật khẩu',
            subtitle: widget.forced
                ? 'Bạn đang dùng mật khẩu tạm do quản trị viên cấp. Đặt mật khẩu mới để tiếp tục.'
                : 'Sau khi đổi, tài khoản sẽ được đăng xuất trên các thiết bị khác.',
          ),
          const SizedBox(height: 30),
          LabeledField(
            label: _currentLabel,
            child: TextField(
              controller: _current,
              enabled: !_busy,
              obscureText: !_show,
              autocorrect: false,
              enableSuggestions: false,
              autofillHints: const [AutofillHints.password],
              textInputAction: TextInputAction.next,
              onChanged: (_) {
                if (_currentError != null) setState(() => _currentError = null);
              },
              decoration: InputDecoration(
                hintText: widget.forced ? 'Mật khẩu quản trị viên đưa cho bạn' : 'Nhập mật khẩu đang dùng',
                prefixIcon: const FieldIcon(Icons.lock_outline),
                errorText: _currentError,
              ),
            ),
          ),
          const SizedBox(height: 20),
          LabeledField(
            label: 'Mật khẩu mới',
            child: TextField(
              controller: _next,
              enabled: !_busy,
              obscureText: !_show,
              autocorrect: false,
              enableSuggestions: false,
              autofillHints: const [AutofillHints.newPassword],
              textInputAction: TextInputAction.next,
              decoration: const InputDecoration(hintText: 'Ít nhất 4 ký tự', prefixIcon: FieldIcon(Icons.key_outlined)),
            ),
          ),
          const SizedBox(height: 20),
          LabeledField(
            label: 'Nhập lại mật khẩu mới',
            child: TextField(
              controller: _again,
              enabled: !_busy,
              obscureText: !_show,
              autocorrect: false,
              enableSuggestions: false,
              autofillHints: const [AutofillHints.newPassword],
              textInputAction: TextInputAction.done,
              onSubmitted: (_) => _submit(),
              decoration: const InputDecoration(
                hintText: 'Nhập lại đúng mật khẩu mới',
                prefixIcon: FieldIcon(Icons.key_outlined),
              ),
            ),
          ),
          const SizedBox(height: 6),
          CheckboxListTile(
            value: _show,
            onChanged: _busy ? null : (v) => setState(() => _show = v ?? false),
            title: const Text('Hiện mật khẩu', style: TextStyle(fontSize: 15, color: AppColors.body)),
            controlAffinity: ListTileControlAffinity.leading,
            activeColor: AppColors.brandButton,
            contentPadding: EdgeInsets.zero,
            dense: true,
            visualDensity: VisualDensity.compact,
          ),
          const SizedBox(height: 6),
          InfoBox(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                _Rule(ok: _longEnough, text: 'Ít nhất 4 ký tự'),
                const SizedBox(height: 8),
                _Rule(ok: _differs, text: widget.forced ? 'Khác mật khẩu tạm' : 'Khác mật khẩu hiện tại'),
                const SizedBox(height: 8),
                _Rule(ok: _matches, text: 'Hai lần nhập giống nhau'),
              ],
            ),
          ),
          if (message != null) ...[
            const SizedBox(height: 22),
            Notice(kind: message.kind, title: message.title, text: message.text),
          ],
          const SizedBox(height: 30),
          PrimaryButton(
            label: 'Lưu mật khẩu mới',
            busyLabel: 'Đang lưu…',
            busy: _busy,
            onPressed: _valid ? _submit : null,
          ),
        ],
      ),
    );
  }

  Widget _success() {
    return Semantics(
      liveRegion: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Align(
            alignment: Alignment.centerLeft,
            child: Container(
              width: 64,
              height: 64,
              decoration: const BoxDecoration(color: Color(0xFFDDF3E4), shape: BoxShape.circle),
              child: const Icon(Icons.check, size: 36, color: AppColors.success),
            ),
          ),
          const SizedBox(height: 20),
          const BrandTitle(
            title: 'Đã đổi mật khẩu',
            subtitle: 'Từ nay dùng mật khẩu mới để đăng nhập. Tài khoản này đã được đăng xuất trên các thiết bị khác.',
          ),
          const SizedBox(height: 30),
          PrimaryButton(label: widget.forced ? 'Vào ứng dụng' : 'Xong', onPressed: _finish),
        ],
      ),
    );
  }
}

class _Rule extends StatelessWidget {
  const _Rule({required this.ok, required this.text});

  final bool ok;
  final String text;

  @override
  Widget build(BuildContext context) {
    final color = ok ? AppColors.success : AppColors.muted;
    return Semantics(
      label: '$text, ${ok ? 'đã đạt' : 'chưa đạt'}',
      excludeSemantics: true,
      child: Row(
        children: [
          Icon(ok ? Icons.check_circle : Icons.radio_button_unchecked, size: 18, color: color),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: TextStyle(fontSize: 14, height: 20 / 14, color: color),
            ),
          ),
        ],
      ),
    );
  }
}
