import 'package:material_ui/material_ui.dart';

import '../data/session.dart';
import '../theme/app_theme.dart';
import '../theme/tokens.dart';
import '../widgets/app_icons.dart';

/// `#scr-login`: the mark, the tenet, then either the server address or the
/// credentials — whichever the session still needs.
class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  final TextEditingController _server = TextEditingController();
  final TextEditingController _identifier = TextEditingController();
  final TextEditingController _password = TextEditingController();
  bool _showPassword = false;
  bool _editingServer = false;

  @override
  void dispose() {
    _server.dispose();
    _identifier.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final session = SessionScope.of(context);
    FocusScope.of(context).unfocus();
    if (_showServer(session)) {
      await session.connectServer(_server.text);
    } else {
      await session.signIn(_identifier.text, _password.text);
    }
  }

  bool _showServer(SessionController session) =>
      session.status == SessionStatus.needsServer || _editingServer;

  @override
  Widget build(BuildContext context) {
    final session = SessionScope.of(context);
    final t = LogTokens.of(context);
    final serverStage = _showServer(session);
    final inset = MediaQuery.paddingOf(context);

    return Scaffold(
      backgroundColor: t.bg,
      body: SafeArea(
        child: SingleChildScrollView(
          padding: EdgeInsets.fromLTRB(26, inset.top > 0 ? 30 : 48, 26, 30),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 62,
                  height: 62,
                  decoration: BoxDecoration(
                    borderRadius: BorderRadius.circular(19),
                    border: Border.all(color: t.line2, width: 1.4),
                  ),
                  child: Center(
                    child: AppIcon(AppIconName.check, size: 28, color: t.text, strokeWidth: 1.7),
                  ),
                ),
              ),
              const SizedBox(height: 20),
              Text(
                'DoneLog',
                textAlign: TextAlign.center,
                style: logText(size: 30, weight: 700, letterSpacing: -.9, color: t.text),
              ),
              const SizedBox(height: 8),
              Text(
                'A done-list, not a to-do list. Nothing is deleted.',
                textAlign: TextAlign.center,
                style: logText(size: 13.5, color: t.dim, height: 1.55),
              ),
              const SizedBox(height: 32),
              if (serverStage) ..._serverFields(t, session) else ..._credentialFields(t, session),
              const SizedBox(height: 22),
              Center(
                child: Text(
                  'self-hosted · a personal changelog · v2.4',
                  style: logText(size: 11, mono: true, color: t.faint),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  List<Widget> _serverFields(LogTokens t, SessionController session) {
    return [
      _Label('Server address', t),
      const SizedBox(height: 7),
      TextField(
        controller: _server,
        keyboardType: TextInputType.url,
        autocorrect: false,
        enableSuggestions: false,
        textInputAction: TextInputAction.go,
        onSubmitted: (_) => _submit(),
        style: logText(size: 14, mono: true, color: t.text),
        decoration: _input(t, 'https://donelog.tailnet.ts.net'),
      ),
      const SizedBox(height: 10),
      Text(
        'Tested before it is saved. Use https:// anywhere, or http:// for a private LAN address. Change it later in Settings.',
        style: logText(size: 12, color: t.faint, height: 1.55),
      ),
      const SizedBox(height: 16),
      _PrimaryButton(
        label: session.busy ? 'Connecting…' : 'Connect',
        busy: session.busy,
        onTap: _submit,
        t: t,
      ),
      if (session.serverUrl != null) ...[
        const SizedBox(height: 10),
        _SecondaryButton(
          label: 'Back to sign in',
          onTap: () => setState(() => _editingServer = false),
          t: t,
        ),
      ],
    ];
  }

  List<Widget> _credentialFields(LogTokens t, SessionController session) {
    return [
      _Label('Email or username', t),
      const SizedBox(height: 7),
      TextField(
        controller: _identifier,
        autocorrect: false,
        enableSuggestions: false,
        textInputAction: TextInputAction.next,
        style: logText(size: 14, color: t.text),
        decoration: _input(t, 'you@example.com'),
      ),
      const SizedBox(height: 14),
      _Label('Password', t),
      const SizedBox(height: 7),
      TextField(
        controller: _password,
        obscureText: !_showPassword,
        autocorrect: false,
        enableSuggestions: false,
        textInputAction: TextInputAction.go,
        onSubmitted: (_) => _submit(),
        style: logText(size: 14, color: t.text),
        decoration: _input(t, '••••••••').copyWith(
          suffixIcon: GestureDetector(
            onTap: () => setState(() => _showPassword = !_showPassword),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Center(
                widthFactor: 1,
                child: Text(
                  _showPassword ? 'HIDE' : 'SHOW',
                  style: logText(size: 10.5, mono: true, letterSpacing: 1.1, color: t.faint),
                ),
              ),
            ),
          ),
          suffixIconConstraints: const BoxConstraints(minWidth: 0, minHeight: 0),
        ),
      ),
      const SizedBox(height: 18),
      _PrimaryButton(
        label: session.busy ? 'Signing in…' : 'Sign in',
        busy: session.busy,
        onTap: _submit,
        t: t,
      ),
      const SizedBox(height: 12),
      Center(
        child: GestureDetector(
          onTap: () => _toast('Password recovery is not on this phone yet'),
          child: Text('Forgot password?', style: logText(size: 12.5, weight: 500, color: t.dim)),
        ),
      ),
      const SizedBox(height: 12),
      // The server address lives on its own screen; this is the way back to it.
      _SecondaryButton(
        label: session.serverUrl == null ? 'Set server address' : 'Change server',
        onTap: () => setState(() {
          _server.text = session.serverUrl ?? '';
          _editingServer = true;
        }),
        t: t,
      ),
    ];
  }

  void _toast(String text) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(text, style: logText(size: 12, mono: true, color: LogTokens.of(context).text)),
        backgroundColor: LogTokens.of(context).bg3,
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  InputDecoration _input(LogTokens t, String hint) => InputDecoration(
        filled: true,
        fillColor: t.bg2,
        hintText: hint,
        hintStyle: logText(size: 14, color: t.faint),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(LogRadius.m),
          borderSide: BorderSide(color: t.line),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(LogRadius.m),
          borderSide: BorderSide(color: t.line),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(LogRadius.m),
          borderSide: BorderSide(color: t.accent),
        ),
      );
}

class _Label extends StatelessWidget {
  const _Label(this.text, this.t);

  final String text;
  final LogTokens t;

  @override
  Widget build(BuildContext context) => Text(
        text.toUpperCase(),
        style: logText(size: 10.5, mono: true, letterSpacing: 1.6, color: t.faint),
      );
}

/// The quiet second action: an outlined bar the same width as the primary one,
/// so "change the server" is found without hunting for a text link.
class _SecondaryButton extends StatelessWidget {
  const _SecondaryButton({required this.label, required this.onTap, required this.t});

  final String label;
  final VoidCallback onTap;
  final LogTokens t;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      child: Container(
        height: 46,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(LogRadius.m),
          border: Border.all(color: t.line2),
        ),
        child: Text(label, style: logText(size: 14, weight: 500, color: t.text)),
      ),
    );
  }
}

class _PrimaryButton extends StatelessWidget {
  const _PrimaryButton({required this.label, required this.onTap, required this.busy, required this.t});

  final String label;
  final VoidCallback onTap;
  final bool busy;
  final LogTokens t;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: busy ? null : onTap,
      child: AnimatedOpacity(
        duration: LogMotion.fast,
        opacity: busy ? .6 : 1,
        child: Container(
          height: 50,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: t.accent,
            borderRadius: BorderRadius.circular(LogRadius.m),
          ),
          child: Text(label, style: logText(size: 15, weight: 600, color: t.accentInk)),
        ),
      ),
    );
  }
}
