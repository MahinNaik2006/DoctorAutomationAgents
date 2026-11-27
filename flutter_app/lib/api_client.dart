import 'dart:convert';
import 'dart:io';

Future<String> getJson(String url) async {
  final request = await HttpClient().getUrl(Uri.parse(url));
  final response = await request.close();
  final body = await response.transform(utf8.decoder).join();
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw Exception(body.isEmpty ? 'HTTP ${response.statusCode}' : body);
  }
  return body;
}

Future<String> postJson(String url, Map<String, dynamic> data) async {
  final request = await HttpClient().postUrl(Uri.parse(url));
  request.headers.set('Content-Type', 'application/json');
  request.write(jsonEncode(data));
  final response = await request.close();
  final body = await response.transform(utf8.decoder).join();
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw Exception(body.isEmpty ? 'HTTP ${response.statusCode}' : body);
  }
  return body;
}
