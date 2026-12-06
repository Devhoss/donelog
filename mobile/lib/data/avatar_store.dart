import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import 'api_client.dart';
import 'session.dart';

/// The account's profile picture, cached on disk under its version hash so a
/// cold launch paints the real photo before the network answers, and keeps it
/// when the server is unreachable.
///
/// The bytes are held in memory after the first read: the drawer never waits
/// on I/O when it opens, which is what stops the avatar flickering.
class AvatarStore extends ChangeNotifier {
  AvatarStore({required this.session});

  final SessionController session;

  Uint8List? image;
  String version = '';
  int? userId;
  bool busy = false;

  Directory? _dir;
  bool _loaded = false;

  bool get hasImage => image != null;

  /// Forgets the picture in memory (sign-out, or a different account signing
  /// in) without deleting the cache file of the account that owns it.
  void reset() {
    if (image == null && version.isEmpty) return;
    image = null;
    version = '';
    userId = null;
    _loaded = false;
    notifyListeners();
  }

  /// Reads the cached copy, then refreshes it when the server reports a newer
  /// version. Safe to call more than once; only the first call reads the disk.
  Future<void> load() async {
    final first = !_loaded;
    _loaded = true;
    final user = session.user;
    if (user == null) return;
    if (first) {
      await _readCache(user.id);
    }
    await refresh(forceUserCheck: first);
  }

  /// Pulls the picture when the account's version differs from the cached one.
  Future<void> refresh({bool forceUserCheck = false}) async {
    if (session.token == null || session.serverUrl == null) return;
    final user = session.user;
    if (user == null) return;
    if (forceUserCheck) {
      // The account may have changed elsewhere (photo set from the web app).
      await session.refreshUser();
    }
    final current = session.user;
    if (current == null) return;
    userId = current.id;
    if (current.avatarHash.isEmpty) {
      if (image != null || version.isNotEmpty) {
        await _clearFiles(current.id);
        image = null;
        version = '';
        notifyListeners();
      }
      return;
    }
    if (current.avatarHash == version && image != null) return;
    try {
      final bytes = await session.api.avatarBytes();
      await _save(current.id, current.avatarHash, bytes);
    } on ApiException catch (e) {
      if (e.status == 404) {
        await _clearFiles(current.id);
        image = null;
        version = '';
        notifyListeners();
      }
      // Offline or a server hiccup: the cached picture stays on screen.
    } catch (_) {
      // Same: never blank an existing avatar because a fetch failed.
    }
  }

  /// Sends a square PNG/JPEG picked and cropped on the phone.
  Future<void> upload(Uint8List bytes) async {
    busy = true;
    notifyListeners();
    try {
      final updated = await session.api.uploadAvatar(bytes);
      await session.updateUser(updated);
      if (updated.avatarHash.isNotEmpty) {
        await _save(updated.id, updated.avatarHash, bytes);
        // Show exactly what was sent until the server's own copy arrives.
        image = bytes;
        version = updated.avatarHash;
        userId = updated.id;
      }
      await refresh();
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  /// Removes the picture on the server and the cached copy on this phone.
  Future<void> remove() async {
    busy = true;
    notifyListeners();
    try {
      final updated = await session.api.deleteAvatar();
      await session.updateUser(updated);
      await _clearFiles(updated.id);
      image = null;
      version = '';
      userId = updated.id;
    } finally {
      busy = false;
      notifyListeners();
    }
  }

  Future<Directory?> _supportDir() async {
    final cached = _dir;
    if (cached != null) return cached;
    try {
      return _dir = await getApplicationSupportDirectory();
    } catch (_) {
      return null;
    }
  }

  File _indexFile(Directory dir) => File('${dir.path}${Platform.pathSeparator}avatar.json');

  File _imageFile(Directory dir, int id, String hash) =>
      File('${dir.path}${Platform.pathSeparator}avatar-$id-$hash.jpg');

  Future<void> _readCache(int id) async {
    try {
      final dir = await _supportDir();
      if (dir == null) return;
      final index = _indexFile(dir);
      if (!await index.exists()) return;
      final raw = jsonDecode(await index.readAsString());
      if (raw is! Map) return;
      if ((raw['user_id'] as num?)?.toInt() != id) return;
      final hash = raw['version'] as String? ?? '';
      if (hash.isEmpty) return;
      final file = _imageFile(dir, id, hash);
      if (!await file.exists()) return;
      final bytes = await file.readAsBytes();
      if (bytes.isEmpty) return;
      image = bytes;
      version = hash;
      userId = id;
      notifyListeners();
    } catch (_) {
      // A private or read-only storage area just means no cache this launch.
    }
  }

  Future<void> _save(int id, String hash, Uint8List bytes) async {
    image = bytes;
    version = hash;
    userId = id;
    notifyListeners();
    try {
      final dir = await _supportDir();
      if (dir == null) return;
      await dir.create(recursive: true);
      // The version is part of the name, so a replacement can never be served
      // from an old file and stale copies are easy to sweep.
      await _imageFile(dir, id, hash).writeAsBytes(bytes, flush: true);
      await _indexFile(dir).writeAsString(jsonEncode({'user_id': id, 'version': hash}), flush: true);
      await _sweep(dir, id, hash);
    } catch (_) {
      // Caching is best effort; the in-memory copy still renders.
    }
  }

  Future<void> _sweep(Directory dir, int id, String keep) async {
    final prefix = 'avatar-$id-';
    await for (final entry in dir.list()) {
      if (entry is! File) continue;
      final name = entry.uri.pathSegments.last;
      if (name.startsWith(prefix) && !name.startsWith('$prefix$keep')) {
        try {
          await entry.delete();
        } catch (_) {}
      }
    }
  }

  Future<void> _clearFiles(int id) async {
    try {
      final dir = await _supportDir();
      if (dir == null) return;
      await _sweep(dir, id, '');
      final index = _indexFile(dir);
      if (await index.exists()) {
        final raw = jsonDecode(await index.readAsString());
        if (raw is Map && (raw['user_id'] as num?)?.toInt() == id) await index.delete();
      }
    } catch (_) {}
  }
}

/// `AvatarScope.of(context)` — the picture plus rebuilds when it changes.
class AvatarScope extends InheritedNotifier<AvatarStore> {
  const AvatarScope({super.key, required AvatarStore avatar, required super.child})
      : super(notifier: avatar);

  static AvatarStore? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<AvatarScope>()?.notifier;

  static AvatarStore of(BuildContext context) {
    final scope = maybeOf(context);
    assert(scope != null, 'AvatarScope is missing above this widget');
    return scope!;
  }
}
