import 'package:material_ui/material_ui.dart';

import 'data/app_store.dart';
import 'data/session.dart';
import 'screens/auth_screen.dart';
import 'shell/app_shell.dart';
import 'theme/app_theme.dart';
import 'theme/tokens.dart';

void main() {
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

class _DoneLogAppState extends State<DoneLogApp> {
  late final AppStore _store = widget.store ?? AppStore();
  late final SessionController _session = widget.session ?? SessionController();

  @override
  void initState() {
    super.initState();
    _session.restore();
  }

  @override
  void dispose() {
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
        child: AnimatedBuilder(
          animation: Listenable.merge([_store, _session]),
          builder: (context, _) {
            final tokens = LogTokens.forTheme(_store.theme, _store.accent);
            return MaterialApp(
              title: 'DoneLog',
              debugShowCheckedModeBanner: false,
              theme: buildLogTheme(tokens),
              home: _Gate(session: _session),
            );
          },
        ),
      ),
    );
  }
}

/// First run asks for the server, then for credentials, then hands over to the
/// shell. A saved token skips straight to the app.
class _Gate extends StatelessWidget {
  const _Gate({required this.session});

  final SessionController session;

  @override
  Widget build(BuildContext context) {
    return switch (session.status) {
      SessionStatus.checking => const _Splash(),
      SessionStatus.needsServer => const AuthScreen(),
      SessionStatus.signedOut => const AuthScreen(),
      SessionStatus.signedIn => AppShell(session: session),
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
      body: Center(
        child: Text('DoneLog', style: logText(size: 22, weight: 700, color: t.dim, letterSpacing: -.4)),
      ),
    );
  }
}
