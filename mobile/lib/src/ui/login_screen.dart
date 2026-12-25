import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../auth/api_client.dart';
import '../auth/session_controller.dart';
import '../platform/browser.dart';
import 'brand.dart';
import 'theme.dart';
import 'widgets.dart';

final _identifierPattern = RegExp(r'^[A-Za-z0-9._@+-]{3,64}$');

typedef LoginMessage = ({NoticeKind kind, String title, String? text});

LoginMessage loginErrorMessage(Object error) {
  if (error is NetworkException) {
    return (
      kind: NoticeKind.warning,
      title: 'Không kết nối được máy chủ',
      text: 'Lần đăng nhập đầu cần có mạng. Kiểm tra Wi‑Fi hoặc dữ liệu di động rồi thử lại.',
    );
  }
  if (error is ApiException) {
    switch (error.code) {
      // The server gives one answer for a wrong identifier, a wrong password and a locked
      // or disabled account; so does the app.
      case 'invalid_credentials':
      case 'invalid_request':
        return (
          kind: NoticeKind.error,
          title: 'Mã đăng nhập hoặc mật khẩu không đúng',
          text: 'Kiểm tra lại rồi thử lại.',
        );
      case 'rate_limited':
        return (
          kind: NoticeKind.warning,
          title: 'Bạn đã thử quá nhiều lần',
          text: 'Vui lòng đợi vài phút rồi thử lại.',
        );
    }
  }
  return (kind: NoticeKind.error, title: 'Máy chủ đang gặp sự cố', text: 'Vui lòng thử lại sau ít phút.');
}

/// DN01 on the design canvas.
class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.controller, this.updateAction});

  final SessionController controller;

  /// The corner button announcing a newer release, while one is waiting.
  final Widget? updateAction;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  final _identifierFocus = FocusNode();
  final _passwordFocus = FocusNode();
  final _identifierField = GlobalKey();
  final _passwordField = GlobalKey();
  double _keyboardHeight = 0;
  bool _showPassword = false;
  bool _remember = false;
  bool _busy = false;
  String? _identifierError;
  String? _passwordError;
  LoginMessage? _message;

  @override
  void initState() {
    super.initState();
    _identifierFocus.addListener(_revealFields);
    _passwordFocus.addListener(_revealFields);
    if (widget.controller.sessionExpired) {
      _message = (
        kind: NoticeKind.info,
        title: 'Phiên đăng nhập đã kết thúc',
        text: 'Máy này đã bị đăng xuất (hết hạn hoặc bị quản trị viên thu hồi). Vui lòng đăng nhập lại.',
      );
    }
    _fillSavedLogin();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final height = MediaQuery.viewInsetsOf(context).bottom;
    if (height > _keyboardHeight) _revealFields();
    _keyboardHeight = height;
  }

  void _revealFields() {
    // Wait for Scaffold to resize before measuring the two labels and inputs.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || (!_identifierFocus.hasFocus && !_passwordFocus.hasFocus)) return;
      final first = _identifierField.currentContext!;
      final account = first.findRenderObject()! as RenderBox;
      final password = _passwordField.currentContext!.findRenderObject()! as RenderBox;
      final top = account.localToGlobal(Offset.zero).dy;
      final bottom = password.localToGlobal(Offset.zero).dy + password.size.height;
      final safeTop = MediaQuery.paddingOf(context).top;
      final position = Scrollable.of(first).position;
      final available = position.viewportDimension - safeTop;
      final spare = available - (bottom - top);
      // On very short screens let Flutter keep the active input in view.
      if (spare < 0) return;
      final margin = (spare / 2).clamp(0.0, 20.0);
      final offset = top - safeTop;
      final delta = offset - offset.clamp(margin, spare - margin);
      if (delta.abs() < 0.5) return;
      position.animateTo(
        (position.pixels + delta).clamp(position.minScrollExtent, position.maxScrollExtent),
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOut,
      );
    });
  }

  /// Fills in what the user asked this device to remember, unless they already started typing.
  Future<void> _fillSavedLogin() async {
    final saved = await widget.controller.savedLogin();
    if (saved == null || !mounted || _identifier.text.isNotEmpty || _password.text.isNotEmpty) return;
    setState(() {
      _identifier.text = saved.identifier;
      _password.text = saved.password;
      _remember = true;
    });
  }

  @override
  void dispose() {
    _identifier.dispose();
    _password.dispose();
    _identifierFocus.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy) return;
    final identifier = _identifier.text.trim();
    final password = _password.text;
    setState(() {
      _identifierError = identifier.isEmpty
          ? 'Nhập tài khoản'
          : _identifierPattern.hasMatch(identifier)
          ? null
          : 'Tài khoản chỉ gồm chữ không dấu, số và . _ @ + -';
      _passwordError = password.isEmpty ? 'Nhập mật khẩu' : null;
      _message = null;
    });
    if (_identifierError != null || _passwordError != null) return;

    setState(() => _busy = true);
    try {
      await widget.controller.login(identifier, password, remember: _remember);
      // The app root switches screens from here.
    } on Object catch (e) {
      if (!mounted) return;
      final message = loginErrorMessage(e);
      setState(() {
        _message = message;
        if (e is ApiException && e.code == 'invalid_credentials') _password.clear();
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _clearMessageOnEdit() {
    if (_message != null && _message!.kind != NoticeKind.info) setState(() => _message = null);
  }

  @override
  Widget build(BuildContext context) {
    final message = _message;
    final keyboardOpen = _keyboardHeight > 0;
    final button = PrimaryButton(label: 'Đăng nhập', busyLabel: 'Đang xác thực…', busy: _busy, onPressed: _submit);
    final theme = brandFormTheme(Theme.of(context));
    final form = SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          BrandHeader(action: widget.updateAction),
          Padding(
            padding: const EdgeInsets.fromLTRB(22, 38, 22, 24),
            child: Theme(
              data: theme,
              child: AutofillGroup(
                // Never offer to save: temporary passwords and shared scanners.
                onDisposeAction: AutofillContextAction.cancel,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const BrandTitle(title: 'Đăng nhập'),
                    const SizedBox(height: 30),
                    LabeledField(
                      key: _identifierField,
                      label: 'Tài khoản',
                      child: TextField(
                        controller: _identifier,
                        focusNode: _identifierFocus,
                        enabled: !_busy,
                        autocorrect: false,
                        enableSuggestions: false,
                        textCapitalization: TextCapitalization.none,
                        keyboardType: TextInputType.visiblePassword,
                        textInputAction: TextInputAction.next,
                        autofillHints: const [AutofillHints.username],
                        onChanged: (_) {
                          if (_identifierError != null) setState(() => _identifierError = null);
                          _clearMessageOnEdit();
                        },
                        onSubmitted: (_) => _passwordFocus.requestFocus(),
                        decoration: InputDecoration(
                          prefixIcon: const FieldIcon(Icons.person_outline),
                          errorText: _identifierError,
                        ),
                      ),
                    ),
                    const SizedBox(height: 20),
                    LabeledField(
                      key: _passwordField,
                      label: 'Mật khẩu',
                      child: TextField(
                        controller: _password,
                        focusNode: _passwordFocus,
                        enabled: !_busy,
                        obscureText: !_showPassword,
                        autocorrect: false,
                        enableSuggestions: false,
                        textInputAction: TextInputAction.done,
                        autofillHints: const [AutofillHints.password],
                        onChanged: (_) {
                          if (_passwordError != null) setState(() => _passwordError = null);
                          _clearMessageOnEdit();
                        },
                        onSubmitted: (_) => _submit(),
                        decoration: InputDecoration(
                          prefixIcon: const FieldIcon(Icons.lock_outline),
                          errorText: _passwordError,
                          suffixIcon: PasswordToggle(
                            visible: _showPassword,
                            onPressed: _busy ? null : () => setState(() => _showPassword = !_showPassword),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    // A browser has nowhere safe to keep a password, so it is not offered there.
                    if (!kIsWeb)
                      CheckboxListTile(
                        value: _remember,
                        onChanged: _busy ? null : (value) => setState(() => _remember = value ?? false),
                        controlAffinity: ListTileControlAffinity.leading,
                        contentPadding: EdgeInsets.zero,
                        dense: true,
                        visualDensity: VisualDensity.compact,
                        activeColor: AppColors.heading,
                        title: const Text(
                          'Nhớ mật khẩu trên máy này',
                          style: TextStyle(color: AppColors.heading, fontSize: 16, height: 22 / 16),
                        ),
                      ),
                    if (kIsWeb && !runsFromHomeScreen()) ...[
                      const SizedBox(height: 14),
                      const Notice(
                        kind: NoticeKind.info,
                        title: 'Thêm vào Màn hình chính',
                        text:
                            'Trên iPhone: bấm Chia sẻ rồi chọn "Thêm vào MH chính" và mở app từ đó. '
                            'Nếu không, Safari có thể xoá các dòng đang chờ đồng bộ khi lâu không mở trang.',
                      ),
                    ],
                    if (message != null) ...[
                      const SizedBox(height: 22),
                      Notice(kind: message.kind, title: message.title, text: message.text),
                    ],
                    if (!keyboardOpen) ...[const SizedBox(height: 30), button],
                    const SizedBox(height: 26),
                    const InfoBox(
                      icon: Icons.cloud_off_outlined,
                      child: Text(
                        'Thiết bị sẽ giữ phiên đăng nhập để bạn có thể làm việc khi mất mạng.',
                        style: TextStyle(fontSize: 15, height: 21 / 15, color: AppColors.body),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
    return Scaffold(
      backgroundColor: Colors.white,
      body: AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.light,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(child: form),
            if (keyboardOpen)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 8),
                child: Theme(data: theme, child: button),
              ),
          ],
        ),
      ),
    );
  }
}
