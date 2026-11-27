import 'dart:convert';
import 'dart:html' as html;

Future<String> getJson(String url) async {
  final response = await html.HttpRequest.request(url, method: 'GET');
  if (response.status != 200) {
    final text = response.responseText ?? '';
    throw Exception(text.isEmpty ? 'HTTP ${response.status}' : text);
  }
  return response.responseText ?? '';
}

Future<String> postJson(String url, Map<String, dynamic> data) async {
  final response = await html.HttpRequest.request(
    url,
    method: 'POST',
    requestHeaders: const {'Content-Type': 'application/json'},
    sendData: jsonEncode(data),
  );
  if (response.status != 200) {
    final text = response.responseText ?? '';
    throw Exception(text.isEmpty ? 'HTTP ${response.status}' : text);
  }
  return response.responseText ?? '';
}
