import 'package:donelog/data/api_client.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('https is accepted anywhere', () {
    expect(normalizeServerUrl('https://hoss.tail4612bd.ts.net:8447'), 'https://hoss.tail4612bd.ts.net:8447');
    expect(normalizeServerUrl(' https://donelog.example.com/ '), 'https://donelog.example.com');
  });

  test('http is accepted on a private network address', () {
    expect(normalizeServerUrl('http://192.168.100.36:2022'), 'http://192.168.100.36:2022');
    expect(normalizeServerUrl('http://10.0.0.5:8080/'), 'http://10.0.0.5:8080');
    expect(normalizeServerUrl('http://172.20.1.2'), 'http://172.20.1.2');
    expect(normalizeServerUrl('http://donelog.local:2022'), 'http://donelog.local:2022');
  });

  test('http on a public host is refused so the token never travels in clear text', () {
    expect(normalizeServerUrl('http://donelog.example.com'), isNull);
    expect(normalizeServerUrl('http://8.8.8.8'), isNull);
    expect(normalizeServerUrl('ftp://192.168.100.36'), isNull);
    expect(normalizeServerUrl('192.168.100.36:2022'), isNull);
    expect(normalizeServerUrl('  '), isNull);
  });
}
