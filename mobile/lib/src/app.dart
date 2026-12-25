import 'package:flutter/material.dart';

import 'auth/models.dart';
import 'auth/session_controller.dart';
import 'inventory/api.dart';
import 'inventory/controller.dart';
import 'inventory/store.dart';
import 'inventory/sync.dart';
import 'ui/change_password_screen.dart';
import 'ui/inventory/kk01_screen.dart';
import 'ui/inventory/scanner.dart';
import 'ui/login_screen.dart';
import 'ui/theme.dart';
import 'ui/update_screen.dart';
import 'ui/widgets.dart';
import 'update/update_checker.dart';

final _navigatorKey = GlobalKey<NavigatorState>();

class CaslaApp extends StatefulWidget {
  const CaslaApp({
    super.key,
    required this.controller,
    this._inventoryStore,
    this.deviceName,
    this.scanner,
    this.updates,
  });

  final SessionController controller;

  /// The device copy of the inventory data; in memory when not given (tests).
  final InventoryStore? _inventoryStore;
  final Future<String> Function()? deviceName;
  final ScannerLauncher? scanner;

  /// Looks for a newer release when the app opens or comes back; no check when not given (tests).
  final UpdateChecker? updates;

  @override
  State<CaslaApp> createState() => _CaslaAppState();
}

class _CaslaAppState extends State<CaslaApp> with WidgetsBindingObserver {
  AuthStatus? _lastStatus;
  late final InventoryStore _store = widget._inventoryStore ?? MemoryInventoryStore();
  InventoryController? _inventory;
  String? _inventoryUser;
  AppUpdate? _update;

  /// The build the optional prompt was last shown for: one prompt per release and launch.
  int? _promptedBuild;

  Future<void> _checkForUpdate({bool force = false}) async {
    final checker = widget.updates;
    if (checker == null) return;
    final update = await checker.check(force: force);
    if (!mounted) return;
    setState(() => _update = update);
    // A required update replaces the home screen, but a screen pushed on top of it (an open
    // document) would stay in front and usable. Close everything down to the home screen.
    if (update != null && update.required) _navigatorKey.currentState?.popUntil((route) => route.isFirst);
    if (update == null || update.required || _promptedBuild == update.build) return;
    _promptedBuild = update.build;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final context = _navigatorKey.currentContext;
      if (context != null && context.mounted) showUpdateDialog(context, update, checker);
    });
  }

  /// One controller per signed-in user: the queue it pushes is that user's (column S).
  InventoryController _inventoryFor(User user) {
    final current = _inventory;
    if (current != null && _inventoryUser == user.id) return current;
    current?.dispose();
    final session = widget.controller;
    final sync = SyncEngine(api: InventoryApi(session.api), store: _store, userId: () => session.user?.id ?? user.id);
    _inventoryUser = user.id;
    return _inventory = InventoryController(sync: sync)
      ..start(deviceName: widget.deviceName ?? () async => 'Điện thoại');
  }

  void _dropInventory() {
    _inventory?.dispose();
    _inventory = null;
    _inventoryUser = null;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.controller.addListener(_onSessionChanged);
    // Reported with each token renewal: rows of the signed-in user still on this device.
    widget.controller.api.pendingRows = () async {
      final user = widget.controller.user;
      if (user == null) throw StateError('no user');
      // Rows the server refused count too: they are the ones that will not arrive by themselves.
      return (await _store.queued(userId: user.id)).length;
    };
    _checkForUpdate();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    widget.controller.removeListener(_onSessionChanged);
    _dropInventory();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Back in the foreground: check the session was not revoked meanwhile. This renews the
    // access token only when it has expired.
    if (state == AppLifecycleState.resumed) {
      widget.controller.revalidate();
      // Rows confirmed while offline go as soon as the app is back.
      _inventory?.pushNow();
      _checkForUpdate();
    }
  }

  void _onSessionChanged() {
    final status = widget.controller.status;
    // A screen pushed on top (e.g. voluntary password change) must not outlive the session.
    if (status != _lastStatus) _navigatorKey.currentState?.popUntil((route) => route.isFirst);
    if (status != AuthStatus.signedIn) _dropInventory();
    _lastStatus = status;
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    final update = _update;
    final checker = widget.updates;
    final Widget home = update != null && update.required && checker != null
        // A build the server no longer accepts: nothing else is reachable until it is replaced.
        ? UpdateRequiredScreen(
            key: const ValueKey('update-required'),
            update: update,
            checker: checker,
            onRetry: () => _checkForUpdate(force: true),
          )
        : _homeFor(controller);
    return MaterialApp(
      title: 'CASLA Kiểm kê',
      navigatorKey: _navigatorKey,
      debugShowCheckedModeBanner: false,
      theme: buildTheme(),
      home: home,
    );
  }

  Widget _homeFor(SessionController controller) {
    return switch (controller.status) {
      AuthStatus.starting => const Scaffold(body: Center(child: CircularProgressIndicator())),
      AuthStatus.signedOut => LoginScreen(
        key: const ValueKey('login'),
        controller: controller,
        updateAction: _updateAction(pill: true),
      ),
      AuthStatus.mustChangePassword => ChangePasswordScreen(
        key: const ValueKey('forced-change'),
        controller: controller,
        forced: true,
      ),
      AuthStatus.signedIn when controller.passwordChangedNotice => ChangePasswordScreen(
        key: const ValueKey('forced-change'),
        controller: controller,
        forced: true,
      ),
      AuthStatus.signedIn => DocumentPickerScreen(
        key: ValueKey('kk01-${controller.user!.id}'),
        session: controller,
        inventory: _inventoryFor(controller.user!),
        scanner: widget.scanner,
        updateAction: _updateAction(),
      ),
    };
  }

  /// The header reminder of an update the user postponed: it stays until the update is installed.
  /// [pill] is the sign-in screen's corner, which draws its own navy pill around the button.
  Widget? _updateAction({bool pill = false}) {
    final update = _update;
    final checker = widget.updates;
    if (update == null || checker == null) return null;
    final tooltip = 'Có bản mới ${update.version}';
    void open() {
      final context = _navigatorKey.currentContext;
      if (context != null) showUpdateDialog(context, update, checker);
    }

    const badge = Text('!');
    if (pill) {
      return IconButton(
        onPressed: open,
        tooltip: tooltip,
        icon: const Badge(
          label: badge,
          backgroundColor: Color(0xFFF0A020),
          child: Icon(Icons.download, color: Colors.white),
        ),
      );
    }
    return HeaderIconButton(icon: Icons.download, tooltip: tooltip, badge: badge, onPressed: open);
  }
}
