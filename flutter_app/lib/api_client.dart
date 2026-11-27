import 'dart:convert';
import 'dart:io';

class ApiResponse {
  ApiResponse(this.body, this.headers);

  final String body;
  final Map<String, String> headers;
}

Future<String> getJson(String url, {Map<String, String> headers = const {}}) async {
  final request = await HttpClient().getUrl(Uri.parse(url));
  headers.forEach((key, value) => request.headers.set(key, value));
  final response = await request.close();
  final body = await response.transform(utf8.decoder).join();
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw Exception(body.isEmpty ? 'HTTP ${response.statusCode}' : body);
  }
  return body;
}

Future<String> postJson(String url, Map<String, dynamic> data, {Map<String, String> headers = const {}}) async {
  final response = await postJsonWithHeaders(url, data, headers: headers);
  return response.body;
}

Future<ApiResponse> postJsonWithHeaders(String url, Map<String, dynamic> data, {Map<String, String> headers = const {}}) async {
  final request = await HttpClient().postUrl(Uri.parse(url));
  request.headers.set('Content-Type', 'application/json');
  headers.forEach((key, value) => request.headers.set(key, value));
  request.write(jsonEncode(data));
  final response = await request.close();
  final body = await response.transform(utf8.decoder).join();
  final responseHeaders = <String, String>{};
  for (final cookie in response.cookies) {
    responseHeaders['set-cookie'] = cookie.toString();
  }
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw Exception(body.isEmpty ? 'HTTP ${response.statusCode}' : body);
  }
  return ApiResponse(body, responseHeaders);
}
