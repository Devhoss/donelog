import 'dart:async';

import 'package:material_ui/material_ui.dart';

import 'data/app_store.dart';
import 'data/avatar_store.dart';
import 'data/remote_ledger.dart';
import 'data/session.dart';
import 'screens/auth_screen.dart';
import 'shell/app_shell.dart';
import 'theme/app_theme.dart';
import 'theme/tokens.dart';
import 'util/log_time.dart';
import 'widgets/common.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  initLogTimezones();
  runApp(const DoneLogApp());
}

class DoneLogApp extends StatefulWidget {
  const DoneLogApp({super.key, this.session, this.store});

  /// Tests hand in a restored preview session; the app reads the saved one.
  final SessionController? session;

  /// Tests pin the demo dataset to a fixed day; the app uses today.
  final AppStore? store;

  @override
  State<DoneLogApp> createState() => _DoneLogAppState();
}

class _DoneLogAppState extends State<DoneLogApp> with WidgetsBindingObserver {
  late final AppStore _store = widget.store ?? AppStore();
  late final SessionController _session = widget.session ?? SessionController();
  late final AvatarStore _avatar = AvatarStore(session: _session);
  bool _remoteBound = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _session.addListener(_onSession);
    _session.restore();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _store.refreshToday();
  }

  /// The signed-in session owns the ledger: bind the store to the server as
  /// soon as a token exists, and release it on sign-out.
  void _onSession() {
    // Tests hand in a fixed store; it keeps its pinned dataset.
    if (widget.store != null) return;
    final signedIn = _session.status == SessionStatus.signedIn && _session.token != null;
    if (signedIn && !_remoteBound) {
      _remoteBound = true;
      _store.attachRemote(RemoteLedger(_session.api));
    } else if (!signedIn && _remoteBound) {
      _remoteBound = false;
      _store.detachRemote();
    }
    if (signedIn) {
      // Paint the cached picture immediately, then pick up a newer version.
      unawaited(_avatar.load());
    } else if (_session.status == SessionStatus.signedOut || _session.status == SessionStatus.needsServer) {
      _avatar.reset();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _session.removeListener(_onSession);
    _avatar.dispose();
    _store.dispose();
    _session.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AppScope(
      store: _store,
      child: SessionScope(
        session: _session,
        child: AvatarScope(
          avatar: _avatar,
          child: AnimatedBuilder(
            animation: Listenable.merge([_store, _session]),
            builder: (context, _) {
              final tokens = LogTokens.forTheme(_store.theme, _store.accent);
              return MaterialApp(
                title: 'DoneLog',
                debugShowCheckedModeBanner: false,
                theme: buildLogTheme(tokens),
                home: _Gate(session: _session, holdSplash: widget.store == null),
              );
            },
          ),
        ),
      ),
    );
  }
}

/// First run asks for the server, then for credentials, then hands over to the
/// shell. A saved token skips straight to the app.
class _Gate extends StatefulWidget {
  const _Gate({required this.session, this.holdSplash = false});

  final SessionController session;

  /// The app holds the branded splash for a beat on a cold start so the launch
  /// screen reads as a splash instead of a flicker. Tests skip the wait.
  final bool holdSplash;

  @override
  State<_Gate> createState() => _GateState();
}

class _GateState extends State<_Gate> {
  bool _splashHeld = false;

  @override
  void initState() {
    super.initState();
    if (!widget.holdSplash) return;
    _splashHeld = true;
    // The OS splash is dismissed when this first frame paints, so the hold is
    // counted from that frame — otherwise the branded splash ticks away unseen
    // behind the system one and the app appears to jump straight from the icon.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      Future.delayed(const Duration(milliseconds: 700), () {
        if (mounted) setState(() => _splashHeld = false);
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_splashHeld) return const _Splash();
    return switch (widget.session.status) {
      SessionStatus.checking => const _Splash(),
      SessionStatus.needsServer => const AuthScreen(),
      SessionStatus.signedOut => const AuthScreen(),
      SessionStatus.signedIn => AppShell(session: widget.session),
    };
  }
}

class _Splash extends StatelessWidget {
  const _Splash();

  @override
  Widget build(BuildContext context) {
    final t = LogTokens.of(context);
    return Scaffold(
      backgroundColor: t.bg,
      body: TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: const Duration(milliseconds: 520),
        curve: Curves.easeOutCubic,
        builder: (context, v, child) => Opacity(
          opacity: v,
          child: Transform.translate(offset: Offset(0, (1 - v) * 10), child: child),
        ),
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: t.bg2,
                  borderRadius: BorderRadius.circular(22),
                  border: Border.all(color: t.line),
                ),
                child: LogMark(size: 52, ink: t.text, accent: t.accent),
              ),
              const SizedBox(height: 18),
              Text('DoneLog', style: logText(size: 26, weight: 700, color: t.text, letterSpacing: -.6)),
              const SizedBox(height: 6),
              Text('A done-list, not a to-do list.', style: logText(size: 12.5, color: t.faint)),
              const SizedBox(height: 30),
              SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(strokeWidth: 1.6, color: t.accent.withValues(alpha: .45)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
