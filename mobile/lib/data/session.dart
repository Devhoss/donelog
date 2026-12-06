import 'dart:convert';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import 'api_client.dart';

class StoredSession {
  const StoredSession({this.serverUrl, this.token, this.user});

  final String? serverUrl;
  final String? token;
  final ApiUser? user;

  Map<String, dynamic> toJson() => {
        'server_url': serverUrl,
        'token': token,
        'user': user?.toJson(),
      };

  factory StoredSession.fromJson(Map<String, dynamic> json) => StoredSession(
        serverUrl: json['server_url'] as String?,
        token: json['token'] as String?,
        user: ApiUser.fromStored((json['user'] as Map?)?.cast<String, dynamic>()),
      );
}

abstract class SessionStorage {
  Future<StoredSession?> read();
  Future<void> write(StoredSession session);
}

/// The server address and bearer token live in app-private storage — the
/// Capacitor build's Capacitor Preferences, here a JSON file in the app's
/// support directory.
class FileSessionStorage implements SessionStorage {
  FileSessionStorage({this.fileName = 'session.json'});

  final String fileName;
  File? _file;

  Future<File> _resolve() async {
    final cached = _file;
    if (cached != null) return cached;
    final dir = await getApplicationSupportDirectory();
    return _file = File('${dir.path}${Platform.pathSeparator}$fileName');
  }

  @override
  Future<StoredSession?> read() async {
    try {
      final file = await _resolve();
      if (!await file.exists()) return null;
      final text = await file.readAsString();
      if (text.trim().isEmpty) return null;
      return StoredSession.fromJson((jsonDecode(text) as Map).cast<String, dynamic>());
    } catch (_) {
      return null;
    }
  }

  @override
  Future<void> write(StoredSession session) async {
    final file = await _resolve();
    await file.parent.create(recursive: true);
    await file.writeAsString(jsonEncode(session.toJson()));
  }
}

class MemorySessionStorage implements SessionStorage {
  MemorySessionStorage([this.value]);

  StoredSession? value;

  @override
  Future<StoredSession?> read() async => value;

  @override
  Future<void> write(StoredSession session) async => value = session;
}

enum SessionStatus { checking, needsServer, signedOut, signedIn }

/// One place for the server address, the bearer token and the signed-in user.
/// The first launch asks for the server, then for credentials.
class SessionController extends ChangeNotifier {
  SessionController({SessionStorage? storage}) : _storage = storage ?? FileSessionStorage();

  /// A signed-in session over an in-memory store, for tests and previews.
  factory SessionController.preview({ApiUser? user, String serverUrl = 'https://donelog.tailnet.ts.net'}) {
    final account = user ?? const ApiUser(id: 1, email: 'hossa@donelog.app', username: 'Hossa');
    return SessionController(
      storage: MemorySessionStorage(
        StoredSession(serverUrl: serverUrl, token: 'preview-token', user: account),
      ),
    );
  }

  final SessionStorage _storage;

  SessionStatus status = SessionStatus.checking;
  String? serverUrl;
  String? token;
  ApiUser? user;
  String? error;
  bool busy = false;

  ApiClient get api => ApiClient(baseUrl: serverUrl ?? '', token: token);

  String get serverLabel {
    final raw = serverUrl;
    if (raw == null) return 'not set';
    return Uri.parse(raw).host;
  }

  Future<void> restore() async {
    StoredSession? saved;
    try {
      saved = await _storage.read();
    } catch (_) {
      saved = null;
    }
    serverUrl = saved?.serverUrl;
    token = saved?.token;
    user = saved?.user;
    status = serverUrl == null
        ? SessionStatus.needsServer
        : (token == null ? SessionStatus.signedOut : SessionStatus.signedIn);
    notifyListeners();
  }

  Future<bool> connectServer(String raw) async {
    final normalized = normalizeServerUrl(raw);
    if (normalized == null) {
      error = 'Enter the https:// address of your server, or its http:// LAN address.';
      notifyListeners();
      return false;
    }
    busy = true;
    error = null;
    notifyListeners();
    try {
      await ApiClient(baseUrl: normalized).health();
      // The same self-hosted server answers under several addresses (Tailscale,
      // LAN); keep the session when its token is still valid there.
      final current = token;
      if (current != null) {
        try {
          final account = await ApiClient(baseUrl: normalized, token: current).me();
          serverUrl = normalized;
          user = account;
          status = SessionStatus.signedIn;
          await _storage.write(StoredSession(serverUrl: normalized, token: current, user: account));
          return true;
        } catch (_) {
          // A different server: fall through and ask for credentials.
        }
      }
      await _storage.write(StoredSession(serverUrl: normalized));
      serverUrl = normalized;
      token = null;
      user = null;
      status = SessionStatus.signedOut;
      return true;
    } on ApiException catch (e) {
      error = e.message;
      return false;
    } catch (_) {
      error = 'Could not activate that server. Try again.';
      return false;
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  Future<bool> signIn(String identifier, String password) async {
    return _open(() => api.login(identifier.trim(), password));
  }

  Future<bool> signUp(String email, String username, String password) async {
    return _open(() => api.signup(email.trim(), username.trim(), password));
  }

  Future<bool> _open(
    Future<({String token, ApiUser user})> Function() call,
  ) async {
    if (serverUrl == null) {
      status = SessionStatus.needsServer;
      notifyListeners();
      return false;
    }
    busy = true;
    error = null;
    notifyListeners();
    try {
      final session = await call();
      token = session.token;
      user = session.user;
      status = SessionStatus.signedIn;
      await _storage.write(StoredSession(serverUrl: serverUrl, token: token, user: user));
      return true;
    } on ApiException catch (e) {
      error = switch (e.status) {
        401 => 'Wrong credentials.',
        409 => 'That email or username is already taken.',
        400 => 'Check the fields and try again.',
        _ => e.message,
      };
      return false;
    } catch (_) {
      error = 'Could not sign in. Try again.';
      return false;
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  /// Replaces the cached account (a new avatar version, a timezone change).
  Future<void> updateUser(ApiUser updated) async {
    user = updated;
    notifyListeners();
    try {
      await _storage.write(StoredSession(serverUrl: serverUrl, token: token, user: updated));
    } catch (_) {
      // The picture is still usable this session; the file is the cache.
    }
  }

  /// Asks the server who this token belongs to, so another device's avatar
  /// change is noticed on the next launch. Offline keeps the saved account.
  Future<void> refreshUser() async {
    if (token == null || serverUrl == null) return;
    try {
      await updateUser(await api.me());
    } catch (_) {}
  }

  Future<void> signOut() async {
    busy = true;
    notifyListeners();
    try {
      await api.logout();
    } catch (_) {
      // Leaving the phone is what matters; a dead server keeps its session.
    }
    token = null;
    user = null;
    error = null;
    status = SessionStatus.signedOut;
    busy = false;
    try {
      await _storage.write(StoredSession(serverUrl: serverUrl));
    } catch (_) {}
    notifyListeners();
  }

  /// Forget the address too, returning to the first-run screen.
  Future<void> forgetServer() async {
    token = null;
    user = null;
    serverUrl = null;
    error = null;
    status = SessionStatus.needsServer;
    busy = false;
    try {
      await _storage.write(const StoredSession());
    } catch (_) {}
    notifyListeners();
  }
}

/// `SessionScope.of(context)` — the session plus automatic rebuilds.
class SessionScope extends InheritedNotifier<SessionController> {
  const SessionScope({super.key, required SessionController session, required super.child})
      : super(notifier: session);

  static SessionController of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<SessionScope>();
    assert(scope != null, 'SessionScope is missing above this widget');
    return scope!.notifier!;
  }

  static SessionController? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<SessionScope>()?.notifier;
}
