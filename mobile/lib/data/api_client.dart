import 'dart:async';
import 'dart:convert';
import 'dart:io';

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
  const ApiUser({required this.id, required this.email, required this.username});

  final int id;
  final String email;
  final String username;

  factory ApiUser.fromJson(Map<String, dynamic> json) => ApiUser(
        id: (json['id'] as num?)?.toInt() ?? 0,
        email: (json['email'] as String?) ?? '',
        username: (json['username'] as String?) ?? '',
      );

  Map<String, dynamic> toJson() => {'id': id, 'email': email, 'username': username};

  static ApiUser? fromStored(Map<String, dynamic>? json) =>
      json == null ? null : ApiUser.fromJson(json);
}

/// The native app talks to a server the user names: only a publicly trusted
/// `https://` address is accepted, mirroring the Capacitor build.
String? normalizeServerUrl(String input) {
  final trimmed = input.trim();
  if (trimmed.isEmpty) return null;
  final Uri parsed;
  try {
    parsed = Uri.parse(trimmed);
  } on FormatException {
    return null;
  }
  if (parsed.scheme != 'https') return null;
  if (parsed.host.isEmpty) return null;
  if (parsed.hasQuery || parsed.hasFragment) return null;
  final path = parsed.path.replaceAll(RegExp(r'/+$'), '');
  return 'https://${parsed.authority}$path';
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
      if (body != null) {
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
      throw ApiException('Could not reach that server. Check the address and that Tailscale is connected.');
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

  ({String token, ApiUser user}) _session(Map<String, dynamic> json) {
    final token = json['token'];
    final user = json['user'];
    if (token is! String || token.isEmpty || user is! Map) {
      throw ApiException('The server did not open a session.');
    }
    return (token: token, user: ApiUser.fromJson(user.cast<String, dynamic>()));
  }
}
