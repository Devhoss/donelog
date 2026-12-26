import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

/// A failed call to the DoneLog server. [status] is the HTTP code when the
/// server answered at all; `null` means the phone could not reach it.
class ApiException implements Exception {
  ApiException(this.message, {this.status});

  final String message;
  final int? status;

  bool get unauthorized => status == 401;

  @override
  String toString() => message;
}

class ApiUser {
  const ApiUser({
    required this.id,
    required this.email,
    required this.username,
    this.timezone = 'UTC',
    this.avatarHash = '',
  });

  final int id;
  final String email;
  final String username;
  final String timezone;

  /// Version of the account's profile picture; empty when there is none. The
  /// avatar cache is keyed by it, so a new upload always refetches.
  final String avatarHash;

  factory ApiUser.fromJson(Map<String, dynamic> json) => ApiUser(
        id: (json['id'] as num?)?.toInt() ?? 0,
        email: (json['email'] as String?) ?? '',
        username: (json['username'] as String?) ?? '',
        timezone: (json['timezone'] as String?)?.isNotEmpty == true
            ? json['timezone'] as String
            : 'UTC',
        avatarHash: (json['avatar_hash'] as String?) ?? '',
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'email': email,
        'username': username,
        'timezone': timezone,
        'avatar_hash': avatarHash,
      };

  static ApiUser? fromStored(Map<String, dynamic>? json) =>
      json == null ? null : ApiUser.fromJson(json);
}

/// The native app talks to a server the user names. `https://` is accepted
/// anywhere; plain `http://` only for a private network address, so the app
/// keeps working at home without a tunnel while never sending the token in
/// clear text over the internet.
String? normalizeServerUrl(String input) {
  final trimmed = input.trim();
  if (trimmed.isEmpty) return null;
  final Uri parsed;
  try {
    parsed = Uri.parse(trimmed);
  } on FormatException {
    return null;
  }
  final secure = parsed.scheme == 'https';
  final localPlain = parsed.scheme == 'http' && _isPrivateHost(parsed.host);
  if (!secure && !localPlain) return null;
  if (parsed.host.isEmpty) return null;
  if (parsed.hasQuery || parsed.hasFragment) return null;
  final path = parsed.path.replaceAll(RegExp(r'/+$'), '');
  return '${parsed.scheme}://${parsed.authority}$path';
}

/// Loopback, `.local` and the RFC 1918 ranges — an address on the same home or
/// office network, where plain http cannot leave the building.
bool _isPrivateHost(String host) {
  final name = host.toLowerCase();
  if (name == 'localhost' || name == '::1' || name.endsWith('.local')) return true;
  final parts = name.split('.');
  if (parts.length != 4) return false;
  final octets = [for (final part in parts) int.tryParse(part)];
  if (octets.any((o) => o == null || o < 0 || o > 255)) return false;
  final a = octets[0]!;
  final b = octets[1]!;
  return a == 127 ||
      a == 10 ||
      (a == 192 && b == 168) ||
      (a == 172 && b >= 16 && b <= 31);
}

/// Native sessions are bearer tokens: `native: true` on login/signup makes the
/// server return `{token, expires_at, user}` instead of a cookie.
class ApiClient {
  ApiClient({required this.baseUrl, this.token});

  final String baseUrl;
  String? token;

  static const Duration _timeout = Duration(seconds: 15);
  static const String _deviceLabel = 'Android app';

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Map<String, Object?>? body,
    bool auth = false,
    List<int>? rawBody,
    String? contentType,
  }) async {
    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final request = await client
          .openUrl(method, Uri.parse('$baseUrl$path'))
          .timeout(_timeout);
      request.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (auth && token != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      if (rawBody != null && contentType != null) {
        request.headers.set(HttpHeaders.contentTypeHeader, contentType);
        request.add(rawBody);
      } else if (body != null) {
        request.headers.contentType = ContentType.json;
        request.add(utf8.encode(jsonEncode(body)));
      }
      final response = await request.close().timeout(_timeout);
      final text = await response.transform(utf8.decoder).join().timeout(_timeout);
      Map<String, dynamic> json = const {};
      if (text.trim().isNotEmpty) {
        try {
          final decoded = jsonDecode(text);
          if (decoded is Map) json = decoded.cast<String, dynamic>();
        } on FormatException {
          throw ApiException('The server sent something unexpected.', status: response.statusCode);
        }
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApiException(
          (json['error'] as String?) ?? 'The server answered ${response.statusCode}.',
          status: response.statusCode,
        );
      }
      return json;
    } on ApiException {
      rethrow;
    } on SocketException {
      throw ApiException('Could not reach ${Uri.parse(baseUrl).host}. Is the server awake, and are you on the same network (or Tailscale)?');
    } on HandshakeException {
      throw ApiException('The certificate check failed. Use the https address of your server.');
    } on TimeoutException {
      throw ApiException('The server took too long to answer.');
    } on HttpException {
      throw ApiException('Could not reach that server.');
    } finally {
      client.close(force: true);
    }
  }

  /// Public liveness probe used before an address is saved.
  Future<void> health() async {
    final json = await _send('GET', '/api/healthz');
    if (json['ok'] != true) throw ApiException('That address is not a DoneLog server.');
  }

  Future<({String token, ApiUser user})> login(String identifier, String password) async {
    final json = await _send('POST', '/api/login', body: {
      'identifier': identifier,
      'password': password,
      'native': true,
      'device_label': _deviceLabel,
    });
    return _session(json);
  }

  Future<({String token, ApiUser user})> signup(String email, String username, String password) async {
    final json = await _send('POST', '/api/signup', body: {
      'email': email,
      'username': username,
      'password': password,
      'native': true,
      'device_label': _deviceLabel,
    });
    return _session(json);
  }

  Future<ApiUser> me() async {
    final json = await _send('GET', '/api/me', auth: true);
    return ApiUser.fromJson((json['user'] as Map).cast<String, dynamic>());
  }

  Future<void> logout() async {
    await _send('POST', '/api/logout', auth: true);
  }

  /// Password recovery, public: the server always answers `ok` for a request
  /// and sends the code through the account's paired Telegram chat.
  Future<void> requestPasswordReset(String identifier) async {
    await _send('POST', '/api/reset/request', body: {'identifier': identifier.trim()});
  }

  Future<void> confirmPasswordReset(String token, String password) async {
    await _send('POST', '/api/reset/confirm', body: {'token': token.trim(), 'password': password});
  }

  // ------------------------------------------------------------- the ledger

  /// Every task on the server — open, deferred and closed — newest `seq` last.
  Future<List<Map<String, dynamic>>> listTasks() async =>
      _rows(await _send('GET', '/api/tasks?view=all', auth: true), 'tasks');

  /// One Calendar range (`GET /api/calendar?from&to`): range tasks, series
  /// metadata and activity rows, already scoped to the account's timezone by
  /// the server. The caller validates the range (at most 731 days apart).
  Future<Map<String, dynamic>> calendar(String from, String to) async =>
      _send('GET', '/api/calendar?from=${Uri.encodeQueryComponent(from)}&to=${Uri.encodeQueryComponent(to)}', auth: true);

  /// The server's live feed (`/api/events`). One null event per
  /// `tasks_changed` frame, so a caller can re-read the ledger the moment
  /// another device writes. Bearer auth because EventSource cannot send
  /// headers; the stream closes on its own when the server or network drops.
  Stream<void> events() async* {
    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final request = await client.getUrl(Uri.parse('$baseUrl/api/events'));
      request.headers.set(HttpHeaders.acceptHeader, 'text/event-stream');
      request.headers.set(HttpHeaders.cacheControlHeader, 'no-cache');
      if (token != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      final response = await request.close();
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApiException('The live feed closed (${response.statusCode}).', status: response.statusCode);
      }
      var buffer = '';
      await for (final chunk in response.transform(utf8.decoder)) {
        buffer += chunk;
        while (true) {
          final split = buffer.indexOf('\n\n');
          if (split < 0) break;
          final frame = buffer.substring(0, split);
          buffer = buffer.substring(split + 2);
          if (frame.split('\n').any((line) => line.trim() == 'event: tasks_changed')) yield null;
        }
      }
    } finally {
      client.close(force: true);
    }
  }

  Future<Map<String, dynamic>> createTask(Map<String, Object?> body) async =>
      _one(await _send('POST', '/api/tasks', auth: true, body: body), 'task');

  Future<Map<String, dynamic>> patchTask(int id, Map<String, Object?> body) async =>
      _one(await _send('PATCH', '/api/tasks/$id', auth: true, body: body), 'task');

  Future<void> completeTask(int id) => _post('/api/tasks/$id/complete');

  Future<void> reopenTask(int id) => _post('/api/tasks/$id/reopen');

  Future<void> skipTask(int id) => _post('/api/tasks/$id/skip');

  Future<void> stopSeries(int id) => _post('/api/tasks/$id/stop-series');

  Future<void> resumeSeries(int id) => _post('/api/tasks/$id/resume-series');

  Future<void> deferTask(int id, String until) =>
      _post('/api/tasks/$id/defer', {'deferred_until': until});

  Future<void> abandonTask(int id, String reason) =>
      _post('/api/tasks/$id/abandon', {'reason': reason});

  Future<List<Map<String, dynamic>>> listCategories() async =>
      _rows(await _send('GET', '/api/categories', auth: true), 'categories');

  /// The month's Markdown export comes back as text, not JSON.
  Future<String> exportMarkdown(String month) async {
    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final request = await client
          .getUrl(Uri.parse('$baseUrl/api/export/markdown?month=$month'))
          .timeout(_timeout);
      request.headers.set(HttpHeaders.acceptHeader, 'text/markdown');
      if (token != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      final response = await request.close().timeout(_timeout);
      final text = await response.transform(utf8.decoder).join().timeout(_timeout);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApiException('Export failed (${response.statusCode}).', status: response.statusCode);
      }
      return text;
    } on ApiException {
      rethrow;
    } on SocketException {
      throw ApiException('Could not reach the server for the export.');
    } on TimeoutException {
      throw ApiException('The server took too long to answer.');
    } finally {
      client.close(force: true);
    }
  }

  Future<Map<String, dynamic>> patchCategory(int id, Map<String, Object?> body) async =>
      _one(await _send('PATCH', '/api/categories/$id', auth: true, body: body), 'category');

  Future<Map<String, dynamic>> settings() async {
    final json = await _send('GET', '/api/settings', auth: true);
    return _one(json, 'settings');
  }

  Future<void> saveSettings(Map<String, Object?> patch) async {
    await _send('PUT', '/api/settings', auth: true, body: patch);
  }

  Future<ApiUser> putTimezone(String timezone) async {
    final json = await _send('PUT', '/api/me/timezone', auth: true, body: {'timezone': timezone});
    return ApiUser.fromJson(_one(json, 'user'));
  }

  // ------------------------------------------------------- profile picture

  /// Uploads a square JPEG/PNG and returns the account with its new
  /// avatar_hash, so the cached copy can be filed under that version.
  Future<ApiUser> uploadAvatar(List<int> imageBytes) async {
    final boundary = '----donelog${DateTime.now().microsecondsSinceEpoch}';
    final head = utf8.encode('--$boundary\r\n'
        'Content-Disposition: form-data; name="file"; filename="avatar.png"\r\n'
        'Content-Type: image/png\r\n\r\n');
    final tail = utf8.encode('\r\n--$boundary--\r\n');
    final body = <int>[...head, ...imageBytes, ...tail];
    final json = await _send(
      'POST',
      '/api/me/avatar',
      auth: true,
      rawBody: body,
      contentType: 'multipart/form-data; boundary=$boundary',
    );
    return ApiUser.fromJson(_one(json, 'user'));
  }

  /// Downloads the signed-in account's picture. A 404 means there is none.
  Future<Uint8List> avatarBytes() async {
    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final request = await client
          .getUrl(Uri.parse('$baseUrl/api/me/avatar'))
          .timeout(_timeout);
      if (token != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      final response = await request.close().timeout(_timeout);
      if (response.statusCode == 404) {
        throw ApiException('No profile picture.', status: 404);
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApiException('Could not load the profile picture.', status: response.statusCode);
      }
      final builder = BytesBuilder(copy: false);
      await for (final chunk in response) {
        builder.add(chunk);
      }
      return builder.takeBytes();
    } on ApiException {
      rethrow;
    } on SocketException {
      throw ApiException('Could not reach the server for the profile picture.');
    } on TimeoutException {
      throw ApiException('The server took too long to answer.');
    } finally {
      client.close(force: true);
    }
  }

  Future<ApiUser> deleteAvatar() async {
    final json = await _send('DELETE', '/api/me/avatar', auth: true);
    return ApiUser.fromJson(_one(json, 'user'));
  }

  // ----------------------------------------------------------- attachments

  Future<List<Map<String, dynamic>>> listAttachments(int taskId) async =>
      _rows(await _send('GET', '/api/tasks/$taskId/attachments', auth: true), 'attachments');

  /// Sends the file and the task it belongs to as one multipart form, the way
  /// the browser does: no JSON content type, and the file keeps its own name.
  Future<Map<String, dynamic>> uploadAttachment({
    required int taskId,
    required String filename,
    required String mime,
    required List<int> bytes,
  }) async {
    final boundary = '----donelog${DateTime.now().microsecondsSinceEpoch}';
    final safeName = filename.replaceAll(RegExp(r'[\r\n"\\]'), '_');
    final head = utf8.encode('--$boundary\r\n'
        'Content-Disposition: form-data; name="task_id"\r\n\r\n'
        '$taskId\r\n'
        '--$boundary\r\n'
        'Content-Disposition: form-data; name="file"; filename="$safeName"\r\n'
        'Content-Type: $mime\r\n\r\n');
    final tail = utf8.encode('\r\n--$boundary--\r\n');
    final json = await _send(
      'POST',
      '/api/attachments',
      auth: true,
      rawBody: <int>[...head, ...bytes, ...tail],
      contentType: 'multipart/form-data; boundary=$boundary',
    );
    return _one(json, 'attachment');
  }

  Future<Uint8List> attachmentBytes(int id) async {
    final client = HttpClient()..connectionTimeout = _timeout;
    try {
      final request = await client
          .getUrl(Uri.parse('$baseUrl/api/attachments/$id/download'))
          .timeout(_timeout);
      if (token != null) {
        request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $token');
      }
      final response = await request.close().timeout(_timeout);
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw ApiException('Could not download that file.', status: response.statusCode);
      }
      final builder = BytesBuilder(copy: false);
      await for (final chunk in response) {
        builder.add(chunk);
      }
      return builder.takeBytes();
    } on ApiException {
      rethrow;
    } on SocketException {
      throw ApiException('Could not reach the server for that file.');
    } on TimeoutException {
      throw ApiException('The server took too long to answer.');
    } finally {
      client.close(force: true);
    }
  }

  /// Detaches a file from its task; the server keeps the row, the task loses it.
  Future<void> detachAttachment(int id) async {
    await _send('PATCH', '/api/attachments/$id', auth: true, body: {'task_id': null});
  }

  Future<void> telegramConnect(String token, String chatId) async {
    await _send('POST', '/api/settings/telegram/connect', auth: true, body: {
      'token': token.trim(),
      'chat_id': chatId.trim(),
    });
  }

  Future<void> telegramDisconnect() async {
    await _send('POST', '/api/settings/telegram/disconnect', auth: true, body: const {});
  }

  Future<Map<String, dynamic>> createCategory(String name, String color) async =>
      _one(await _send('POST', '/api/categories', auth: true, body: {'name': name, 'color': color}),
          'category');

  Future<void> archiveCategory(int id) => _post('/api/categories/$id/archive');

  Future<void> restoreCategory(int id) => _post('/api/categories/$id/restore');

  Future<void> _post(String path, [Map<String, Object?>? body]) async {
    await _send('POST', path, auth: true, body: body ?? const {});
  }

  Map<String, dynamic> _one(Map<String, dynamic> json, String key) {
    final raw = json[key];
    if (raw is! Map) throw ApiException('The server sent something unexpected.');
    return raw.cast<String, dynamic>();
  }

  List<Map<String, dynamic>> _rows(Map<String, dynamic> json, String key) {
    final raw = json[key];
    if (raw is! List) throw ApiException('The server sent something unexpected.');
    return [
      for (final row in raw)
        if (row is Map) row.cast<String, dynamic>(),
    ];
  }

  ({String token, ApiUser user}) _session(Map<String, dynamic> json) {
    final token = json['token'];
    final user = json['user'];
    if (token is! String || token.isEmpty || user is! Map) {
      throw ApiException('The server did not open a session.');
    }
    return (token: token, user: ApiUser.fromJson(user.cast<String, dynamic>()));
  }
}
